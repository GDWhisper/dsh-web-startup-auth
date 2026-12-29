/**
 * Detached DSH host-upgrade worker.
 *
 * Spawned by the running `dsh web` process before that process exits. It owns
 * the global package-manager install, the replacement server process, the
 * health probe and the automatic rollback, and it is the only writer of the
 * upgrade journal while the service is down. Run with:
 *
 *   node lib/dsh-upgrade-worker.js <json payload>
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, chmodSync, closeSync, constants as fsConstants, copyFileSync, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync, } from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import { basename, delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runDshUpgrade, } from "./dsh-upgrade-engine.js";
import { dshUpgradeStorageBackupDir, writeDshUpgradeRecord } from "./dsh-upgrade-journal.js";
import { DSH_PACKAGE, isDshVersion } from "./dsh-upgrade-policy.js";
import { isProcessAlive, resolveRuntimeDir } from "./runtime-state.js";
const LOG_ROTATE_BYTES = 2 * 1024 * 1024;
const PROBE_REQUEST_TIMEOUT_MS = 2000;
const PROBE_MAX_BODY_BYTES = 64 * 1024;
const MAX_DIAGNOSTIC_CHARS = 500;
const PARENT_POLL_MS = 100;
const CHILD_STOP_GRACE_MS = 10_000;
const CHILD_KILL_GRACE_MS = 2_000;
const MAX_BACKUP_FILE_BYTES = 64 * 1024 * 1024;
const MAX_BACKUP_TOTAL_BYTES = 256 * 1024 * 1024;
const STALE_TMP_BACKUP_AGE_MS = 60 * 60 * 1000;
/**
 * Top-level storage domain documents (JSON single-units and any SQLite
 * equivalents). Per-record unit directories (e.g. rebuildable projection
 * caches) and dot-prefixed temp files are intentionally not matched.
 */
function isStorageDataFileName(name) {
    return name.length > 0 && name.length <= 255
        && !name.startsWith('.') && !name.includes('/') && !name.includes('\\')
        && basename(name) === name
        && /\.(?:json|sqlite|sqlite3|db)(?:-(?:wal|shm|journal))?$/i.test(name);
}
/** Read a regular non-symlink file with bounded size and exact-length check. */
function readRegularFileBounded(path, maxBytes) {
    const fd = openSync(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    try {
        const stat = fstatSync(fd);
        if (!stat.isFile())
            throw new Error(`not a regular file: ${path}`);
        if (stat.size > maxBytes)
            throw new Error(`file exceeds ${String(maxBytes)} bytes: ${path}`);
        const buf = readFileSync(fd);
        if (buf.length !== stat.size || buf.length > maxBytes) {
            throw new Error(`file changed while reading: ${path}`);
        }
        return buf;
    }
    finally {
        closeSync(fd);
    }
}
function listStorageDataFiles(storageDir) {
    try {
        // Follow a symlinked storage root; individual files inside remain lstat/O_NOFOLLOW-guarded.
        const stat = statSync(storageDir);
        if (!stat.isDirectory())
            throw new Error(`storage path is not a directory: ${storageDir}`);
    }
    catch (error) {
        if (error?.code === 'ENOENT')
            return [];
        throw error;
    }
    const names = [];
    for (const name of readdirSync(storageDir)) {
        if (!isStorageDataFileName(name))
            continue;
        const stat = lstatSync(join(storageDir, name));
        if (stat.isFile())
            names.push(name);
    }
    return names.sort();
}
/** Best-effort removal of orphaned .tmp-<pid>-<rand> dirs left by killed workers (older than 1h). */
function cleanStaleStorageBackupTemps(backupDir) {
    const parent = dirname(backupDir);
    const prefix = basename(backupDir) + '.tmp-';
    let entries;
    try {
        entries = readdirSync(parent);
    }
    catch {
        return;
    }
    for (const name of entries) {
        if (!name.startsWith(prefix))
            continue;
        const full = join(parent, name);
        try {
            const stat = lstatSync(full);
            if (!stat.isDirectory())
                continue;
            if (Date.now() - stat.mtimeMs > STALE_TMP_BACKUP_AGE_MS) {
                rmSync(full, { recursive: true, force: true });
            }
        }
        catch { /* best effort: another process may be touching it */ }
    }
}
/**
 * Copy the pre-upgrade storage domain files into a fresh directory and swap it
 * into place. The previous backup (if any) is only removed once the new copy
 * and manifest are completely written.
 */
export function backupStorageFiles(storageDir, backupDir) {
    cleanStaleStorageBackupTemps(backupDir);
    const tmpDir = `${backupDir}.tmp-${String(process.pid)}-${randomBytes(6).toString('hex')}`;
    try {
        const names = listStorageDataFiles(storageDir);
        let totalBytes = 0;
        const contents = [];
        for (const name of names) {
            const data = readRegularFileBounded(join(storageDir, name), MAX_BACKUP_FILE_BYTES);
            totalBytes += data.length;
            if (totalBytes > MAX_BACKUP_TOTAL_BYTES) {
                throw new Error(`storage backup exceeds ${String(MAX_BACKUP_TOTAL_BYTES)} bytes total`);
            }
            contents.push({ name, data });
        }
        mkdirSync(join(tmpDir, 'files'), { recursive: true, mode: 0o700 });
        chmodSync(tmpDir, 0o700);
        for (const entry of contents) {
            writeFileSync(join(tmpDir, 'files', entry.name), entry.data, { mode: 0o600, flag: 'wx' });
        }
        writeFileSync(join(tmpDir, 'manifest.json'), JSON.stringify({ version: 1, files: names }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        rmSync(backupDir, { recursive: true, force: true });
        renameSync(tmpDir, backupDir);
        return { ok: true, files: names.length };
    }
    catch (error) {
        try {
            rmSync(tmpDir, { recursive: true, force: true });
        }
        catch { /* best effort */ }
        return { ok: false, diagnostic: bound(messageOf(error), MAX_DIAGNOSTIC_CHARS) };
    }
}
/**
 * Restore pre-upgrade storage domain files before relaunching the old DSH
 * version. All backup copies are validated and read into memory before any
 * live file is touched; only manifest-listed files whose bytes differ are
 * replaced. Storage files present now but absent from the manifest are NOT
 * deleted (they may carry writes from another process sharing DSH_HOME): they
 * are moved intact into backupDir/deferred/ so an old version never opens a
 * target-created domain file of an unknown format, and no bytes are lost.
 */
export function restoreStorageFiles(storageDir, backupDir) {
    const pendingTemps = new Set();
    let replacedCount = 0;
    let plannedCount = 0;
    let deferredCount = 0;
    try {
        const manifestPath = join(backupDir, 'manifest.json');
        const manifest = JSON.parse(readRegularFileBounded(manifestPath, 1024 * 1024).toString('utf8'));
        if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
            throw new Error('storage backup manifest is not an object');
        }
        const row = manifest;
        if (row.version !== 1 || !Array.isArray(row.files)) {
            throw new Error('storage backup manifest has an unsupported format');
        }
        const names = [];
        for (const item of row.files) {
            if (typeof item !== 'string' || !isStorageDataFileName(item)) {
                throw new Error('storage backup manifest contains an invalid file name');
            }
            names.push(item);
        }
        const contents = [];
        let totalBytes = 0;
        for (const name of names) {
            const data = readRegularFileBounded(join(backupDir, 'files', name), MAX_BACKUP_FILE_BYTES);
            totalBytes += data.length;
            if (totalBytes > MAX_BACKUP_TOTAL_BYTES)
                throw new Error('storage backup exceeds total size limit');
            contents.push({ name, data });
        }
        // All source copies are verified readable before touching any live file.
        mkdirSync(storageDir, { recursive: true, mode: 0o700 });
        const planned = [];
        for (const entry of contents) {
            const dest = join(storageDir, entry.name);
            try {
                const existing = lstatSync(dest);
                if (existing.isFile() && readRegularFileBounded(dest, MAX_BACKUP_FILE_BYTES).equals(entry.data))
                    continue;
            }
            catch (err) {
                if (err?.code !== 'ENOENT')
                    throw err;
            }
            const tmp = join(storageDir, `.wsa-restore-${String(process.pid)}-${randomBytes(6).toString('hex')}.tmp`);
            writeFileSync(tmp, entry.data, { mode: 0o600, flag: 'wx' });
            pendingTemps.add(tmp);
            planned.push({ tmp, dest });
        }
        plannedCount = planned.length;
        for (const item of planned) {
            renameSync(item.tmp, item.dest);
            pendingTemps.delete(item.tmp);
            replacedCount += 1;
        }
        const wanted = new Set(names);
        for (const current of listStorageDataFiles(storageDir)) {
            if (wanted.has(current))
                continue;
            const deferredDir = join(backupDir, 'deferred');
            mkdirSync(deferredDir, { recursive: true, mode: 0o700 });
            const src = join(storageDir, current);
            const dest = join(deferredDir, current);
            try {
                renameSync(src, dest);
            }
            catch {
                // Cross-device rename (e.g. symlinked storages mount): copy then unlink.
                copyFileSync(src, dest);
                unlinkSync(src);
            }
            deferredCount += 1;
        }
        return { ok: true, files: names.length };
    }
    catch (error) {
        for (const tmp of pendingTemps) {
            try {
                unlinkSync(tmp);
            }
            catch { /* best effort */ }
        }
        const filesDir = join(backupDir, 'files');
        const movedNote = deferredCount > 0 ? ` (also moved ${String(deferredCount)} non-manifest files to ${join(backupDir, 'deferred')})` : '';
        const prefix = replacedCount > 0
            ? `partial storage restore: replaced ${String(replacedCount)}/${String(plannedCount)} changed files${movedNote} (live storage may be mixed); with dsh stopped copy ${filesDir}/* into ${storageDir} before restart; cause: `
            : `no live storage files replaced; backup intact at ${filesDir}; cause: `;
        // Keep instructions + paths ahead of the error cause so bounding never cuts them off.
        return { ok: false, diagnostic: bound(prefix + messageOf(error), MAX_DIAGNOSTIC_CHARS) };
    }
}
function messageOf(error) {
    return error instanceof Error ? error.message : String(error);
}
function sleep(ms) {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}
function bound(text, max) {
    const trimmed = text.trim();
    return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}
function appendLog(logFile, line) {
    if (logFile === undefined)
        return;
    try {
        appendFileSync(logFile, `${line}\n`, { encoding: 'utf8', mode: 0o600 });
    }
    catch {
        // Logging must never break the upgrade.
    }
}
function prepareUpgradeLog(logFile) {
    if (logFile === undefined)
        return;
    try {
        mkdirSync(dirname(logFile), { recursive: true, mode: 0o700 });
        const stat = statSync(logFile);
        if (stat.isFile() && stat.size >= LOG_ROTATE_BYTES) {
            try {
                unlinkSync(`${logFile}.1`);
            }
            catch (error) {
                if (error?.code !== 'ENOENT')
                    throw error;
            }
            renameSync(logFile, `${logFile}.1`);
        }
    }
    catch {
        // Missing log file is normal; unreadable/rotating failure must not abort.
    }
}
function shiftBackups(logFile, maxBackups) {
    if (maxBackups <= 0)
        return;
    try {
        unlinkSync(`${logFile}.${String(maxBackups)}`);
    }
    catch (error) {
        if (error?.code !== 'ENOENT')
            throw error;
    }
    for (let i = maxBackups; i >= 2; i -= 1) {
        try {
            renameSync(`${logFile}.${String(i - 1)}`, `${logFile}.${String(i)}`);
        }
        catch (error) {
            if (error?.code !== 'ENOENT')
                throw error;
        }
    }
}
function rotateBeforeOpen(logFile, maxBytes, maxBackups) {
    try {
        const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : 5 * 1024 * 1024;
        const backups = Number.isInteger(maxBackups) && maxBackups >= 0 ? maxBackups : 2;
        const stat = lstatSync(logFile);
        if (!stat.isFile() || stat.size < limit)
            return;
        if (backups === 0) {
            unlinkSync(logFile);
            return;
        }
        const backupPath = `${logFile}.1`;
        const chunkSize = 64 * 1024;
        const buf = Buffer.allocUnsafe(chunkSize);
        const tmpPath = `${backupPath}.tmp-${String(process.pid)}-${randomBytes(6).toString('hex')}`;
        let srcFd;
        let tmpFd;
        try {
            srcFd = openSync(logFile, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
            const srcStat = fstatSync(srcFd);
            if (!srcStat.isFile() || srcStat.size < limit)
                return;
            const sourceSize = srcStat.size;
            let startOffset = Math.max(0, sourceSize - limit);
            if (startOffset > 0) {
                const scanLen = Math.min(chunkSize, sourceSize - startOffset);
                const scanned = readSync(srcFd, buf, 0, scanLen, startOffset);
                if (scanned > 0) {
                    const nl = buf.subarray(0, scanned).indexOf(0x0a);
                    if (nl !== -1 && startOffset + nl + 1 < sourceSize)
                        startOffset += nl + 1;
                }
            }
            tmpFd = openSync(tmpPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0), 0o600);
            let offset = startOffset;
            while (offset < sourceSize) {
                const toRead = Math.min(chunkSize, sourceSize - offset);
                const readBytes = readSync(srcFd, buf, 0, toRead, offset);
                if (readBytes === 0)
                    break;
                let written = 0;
                while (written < readBytes)
                    written += writeSync(tmpFd, buf, written, readBytes - written);
                offset += readBytes;
            }
            if (process.platform !== 'win32') {
                try {
                    fchmodSync(tmpFd, 0o600);
                }
                catch { /* ignore permission failures */ }
            }
            closeSync(tmpFd);
            tmpFd = undefined;
            shiftBackups(logFile, maxBackups);
            renameSync(tmpPath, backupPath);
            closeSync(srcFd);
            srcFd = undefined;
            unlinkSync(logFile);
        }
        catch {
            if (tmpFd !== undefined) {
                try {
                    closeSync(tmpFd);
                }
                catch { /* ignore */ }
            }
            try {
                unlinkSync(tmpPath);
            }
            catch { /* ignore */ }
        }
        finally {
            if (srcFd !== undefined) {
                try {
                    closeSync(srcFd);
                }
                catch { /* ignore */ }
            }
        }
    }
    catch {
        // Rotation is best-effort; append mode still works.
    }
}
function signalProcessTree(child, signal) {
    if (child.pid !== undefined && process.platform !== 'win32') {
        try {
            process.kill(-child.pid, signal);
            return;
        }
        catch {
            // Fall through to the direct child kill.
        }
    }
    try {
        child.kill(signal);
    }
    catch {
        // Already gone.
    }
}
function diagnosticText(error, stdout, stderr) {
    const text = (stderr.trim() || stdout.trim() || (error === null ? '' : messageOf(error)))
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line !== '')
        .slice(-4)
        .join(' | ');
    return text === '' ? 'package manager exited with an error' : bound(text, MAX_DIAGNOSTIC_CHARS);
}
/** Merge the recovery prefix carried by the payload into the installer env. */
function installerEnv(invocation, base = process.env) {
    const prefix = invocation.pathPrepend;
    if (prefix === undefined || prefix === '')
        return base;
    const pathKey = process.platform === 'win32' && base.PATH === undefined && base.Path !== undefined ? 'Path' : 'PATH';
    const current = base[pathKey] ?? '';
    return { ...base, [pathKey]: current === '' ? prefix : `${prefix}${delimiter}${current}` };
}
function runInstaller(invocation, label, payload) {
    return new Promise((resolve) => {
        appendLog(payload.logFile, `[install ${label}] ${invocation.command} ${invocation.args.join(' ')}`);
        let child;
        try {
            child = spawn(invocation.command, invocation.args, {
                cwd: payload.launch.cwd,
                env: installerEnv(invocation),
                stdio: ['ignore', 'pipe', 'pipe'],
                windowsHide: true,
                detached: process.platform !== 'win32',
            });
        }
        catch (error) {
            resolve({ ok: false, diagnostic: bound(messageOf(error), MAX_DIAGNOSTIC_CHARS) });
            return;
        }
        let settled = false;
        let stdout = '';
        let stderr = '';
        let timedOut = false;
        let timeoutTimer;
        let killTimer;
        let abandonTimer;
        const settle = (result) => {
            if (settled)
                return;
            settled = true;
            if (timeoutTimer !== undefined)
                clearTimeout(timeoutTimer);
            if (killTimer !== undefined)
                clearTimeout(killTimer);
            if (abandonTimer !== undefined)
                clearTimeout(abandonTimer);
            resolve(result);
        };
        const timeoutMs = invocation.timeoutMs ?? 5 * 60 * 1000;
        timeoutTimer = setTimeout(() => {
            timedOut = true;
            appendLog(payload.logFile, `[install ${label}] timed out after ${String(timeoutMs)} ms`);
            signalProcessTree(child, 'SIGTERM');
            killTimer = setTimeout(() => {
                signalProcessTree(child, 'SIGKILL');
                abandonTimer = setTimeout(() => {
                    child.stdout?.destroy();
                    child.stderr?.destroy();
                    settle({ ok: false, diagnostic: `package manager timed out after ${String(timeoutMs)} ms` });
                }, 2000);
                abandonTimer.unref?.();
            }, 5000);
            killTimer.unref?.();
        }, timeoutMs);
        child.stdout?.setEncoding('utf8');
        child.stderr?.setEncoding('utf8');
        child.stdout?.on('data', (chunk) => {
            stdout = (stdout + chunk).slice(-16 * 1024);
            appendLog(payload.logFile, chunk.replace(/\s+$/, ''));
        });
        child.stderr?.on('data', (chunk) => {
            stderr = (stderr + chunk).slice(-16 * 1024);
            appendLog(payload.logFile, chunk.replace(/\s+$/, ''));
        });
        child.on('error', (error) => {
            appendLog(payload.logFile, `[install ${label}] spawn error: ${messageOf(error)}`);
            settle({ ok: false, diagnostic: bound(messageOf(error), MAX_DIAGNOSTIC_CHARS) });
        });
        child.on('close', (code, signal) => {
            if (timedOut) {
                settle({ ok: false, diagnostic: `package manager timed out after ${String(timeoutMs)} ms` });
                return;
            }
            if (code === 0) {
                appendLog(payload.logFile, `[install ${label}] completed`);
                settle({ ok: true });
                return;
            }
            const diagnostic = signal !== null
                ? `package manager was terminated by ${signal}`
                : diagnosticText(null, stdout, stderr);
            appendLog(payload.logFile, `[install ${label}] failed (exit ${String(code)}): ${diagnostic}`);
            settle({ ok: false, diagnostic });
        });
    });
}
function readInstalledVersion(packageJsonPath) {
    try {
        const raw = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
            return undefined;
        const row = raw;
        return row.name === DSH_PACKAGE && isDshVersion(row.version) ? row.version : undefined;
    }
    catch {
        return undefined;
    }
}
function waitForParentExit(parentPid, timeoutMs) {
    return new Promise((resolve) => {
        const deadline = Date.now() + timeoutMs;
        const poll = () => {
            if (!isProcessAlive(parentPid)) {
                resolve(true);
                return;
            }
            if (Date.now() >= deadline) {
                resolve(false);
                return;
            }
            setTimeout(poll, PARENT_POLL_MS);
        };
        poll();
    });
}
function launchChildProcess(spec, payload) {
    return new Promise((resolve, reject) => {
        let logFd;
        const env = { ...process.env };
        if (payload.childLogFile !== undefined) {
            try {
                mkdirSync(dirname(payload.childLogFile), { recursive: true, mode: 0o700 });
                rotateBeforeOpen(payload.childLogFile, payload.maxChildLogBytes ?? 5 * 1024 * 1024, payload.maxChildLogBackups ?? 2);
                logFd = openSync(payload.childLogFile, 'a', 0o600);
                const marker = `\n[dsh-web-startup-auth] dsh upgrade launch at ${new Date().toISOString()} (from pid ${String(payload.parentPid)})\n`;
                writeSync(logFd, marker);
                if (payload.activeLogEnvName !== undefined)
                    env[payload.activeLogEnvName] = payload.childLogFile;
            }
            catch {
                if (logFd !== undefined) {
                    try {
                        closeSync(logFd);
                    }
                    catch { /* ignore */ }
                }
                logFd = undefined;
                if (payload.activeLogEnvName !== undefined)
                    delete env[payload.activeLogEnvName];
            }
        }
        else if (payload.activeLogEnvName !== undefined) {
            delete env[payload.activeLogEnvName];
        }
        let child;
        try {
            child = spawn(spec.execPath, [...spec.execArgv, ...spec.args], {
                cwd: spec.cwd,
                env,
                detached: true,
                stdio: ['ignore', logFd ?? 'ignore', logFd ?? 'ignore'],
                windowsHide: true,
            });
        }
        catch (error) {
            if (logFd !== undefined) {
                try {
                    closeSync(logFd);
                }
                catch { /* ignore */ }
            }
            reject(error instanceof Error ? error : new Error(String(error)));
            return;
        }
        if (logFd !== undefined) {
            try {
                closeSync(logFd);
            }
            catch { /* ignore */ }
        }
        let spawned = false;
        child.once('spawn', () => {
            spawned = true;
            child.unref();
            const pid = child.pid;
            const alive = () => child.exitCode === null && child.signalCode === null
                && (pid === undefined || isProcessAlive(pid));
            const waitExit = (ms) => new Promise((resolveExit) => {
                if (!alive()) {
                    resolveExit(true);
                    return;
                }
                let done = false;
                const timer = setTimeout(() => {
                    if (done)
                        return;
                    done = true;
                    resolveExit(!alive());
                }, ms);
                child.once('exit', () => {
                    if (done)
                        return;
                    done = true;
                    clearTimeout(timer);
                    resolveExit(true);
                });
            });
            resolve({
                ...(pid === undefined ? {} : { pid }),
                alive,
                stop: async () => {
                    if (!alive())
                        return true;
                    signalProcessTree(child, 'SIGTERM');
                    if (await waitExit(CHILD_STOP_GRACE_MS))
                        return true;
                    signalProcessTree(child, 'SIGKILL');
                    return waitExit(CHILD_KILL_GRACE_MS);
                },
            });
        });
        child.once('error', (error) => {
            if (spawned)
                return;
            reject(error instanceof Error ? error : new Error(String(error)));
        });
    });
}
function probeHost(target, host, expectedHostVersion) {
    return new Promise((resolve) => {
        const transport = target.protocol === 'https' ? https : http;
        let settled = false;
        const done = (ok) => {
            if (settled)
                return;
            settled = true;
            resolve(ok);
        };
        let request;
        try {
            request = transport.request({
                hostname: host,
                port: target.port,
                path: target.path,
                method: 'GET',
                timeout: PROBE_REQUEST_TIMEOUT_MS,
                headers: { accept: 'application/json', connection: 'close' },
                ...(target.protocol === 'https' ? { rejectUnauthorized: false } : {}),
            }, (response) => {
                let body = '';
                let size = 0;
                response.setEncoding('utf8');
                response.on('data', (chunk) => {
                    size += chunk.length;
                    if (size > PROBE_MAX_BODY_BYTES) {
                        request.destroy();
                        done(false);
                        return;
                    }
                    body += chunk;
                });
                response.on('end', () => {
                    if (response.statusCode !== 200) {
                        done(false);
                        return;
                    }
                    try {
                        const parsed = JSON.parse(body);
                        const record = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
                            ? parsed
                            : undefined;
                        done(typeof record?.version === 'string' && record.version.trim() !== ''
                            && expectedHostVersion !== '' && record.hostVersion === expectedHostVersion);
                    }
                    catch {
                        done(false);
                    }
                });
                response.on('error', () => { done(false); });
            });
        }
        catch {
            done(false);
            return;
        }
        request.on('timeout', () => {
            request.destroy();
            done(false);
        });
        request.on('error', () => { done(false); });
        request.end();
    });
}
async function probeHealth(target, expectedHostVersion, isChildAlive) {
    const deadline = Date.now() + target.timeoutMs;
    let streak = 0;
    while (Date.now() < deadline) {
        if (!isChildAlive())
            return false;
        let healthy = false;
        for (const host of target.hosts) {
            if (await probeHost(target, host, expectedHostVersion)) {
                healthy = true;
                break;
            }
        }
        if (healthy) {
            streak += 1;
            if (streak >= 2)
                return true;
        }
        else {
            streak = 0;
        }
        await sleep(target.intervalMs);
    }
    return false;
}
function createDeps(payload) {
    return {
        writeRecord(record) {
            writeDshUpgradeRecord(payload.journalFile, record);
        },
        log(line) {
            appendLog(payload.logFile, line);
        },
        waitForParentExit,
        backupStorage() {
            const storageDir = payload.storageDir ?? join(resolveRuntimeDir(process.env), 'storages');
            const result = backupStorageFiles(storageDir, dshUpgradeStorageBackupDir(payload.journalFile));
            appendLog(payload.logFile, `[backup] ${result.ok ? 'saved' : 'FAILED'} ${String(result.files ?? 0)} storage files from ${storageDir}${result.diagnostic === undefined ? '' : ` (${result.diagnostic})`}`);
            return Promise.resolve(result);
        },
        restoreStorage() {
            const storageDir = payload.storageDir ?? join(resolveRuntimeDir(process.env), 'storages');
            const result = restoreStorageFiles(storageDir, dshUpgradeStorageBackupDir(payload.journalFile));
            appendLog(payload.logFile, `[restore] ${result.ok ? 'restored' : 'FAILED'} ${String(result.files ?? 0)} storage files into ${storageDir}${result.diagnostic === undefined ? '' : ` (${result.diagnostic})`}`);
            return Promise.resolve(result);
        },
        install(invocation, label) {
            return runInstaller(invocation, label, payload);
        },
        readInstalledVersion,
        launchChild: launchChildProcess,
        probeHealth,
        sleep,
        now: () => Date.now(),
    };
}
function validatePayload(raw) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
        return false;
    const row = raw;
    return typeof row.journalFile === 'string'
        && Number.isInteger(row.parentPid)
        && typeof row.id === 'string'
        && typeof row.from === 'string'
        && typeof row.to === 'string'
        && typeof row.startedAt === 'string'
        && typeof row.packageJsonPath === 'string'
        && typeof row.waitParentTimeoutMs === 'number'
        && (row.storageDir === undefined || (typeof row.storageDir === 'string' && row.storageDir.trim() !== ''))
        && typeof row.installTarget === 'object' && row.installTarget !== null
        && typeof row.installRollback === 'object' && row.installRollback !== null
        && typeof row.launch === 'object' && row.launch !== null
        && typeof row.health === 'object' && row.health !== null;
}
async function main() {
    const raw = process.argv[2];
    if (raw === undefined) {
        process.stderr.write('dsh-upgrade-worker: missing payload\n');
        return 2;
    }
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch {
        process.stderr.write('dsh-upgrade-worker: invalid payload JSON\n');
        return 2;
    }
    if (!validatePayload(parsed)) {
        process.stderr.write('dsh-upgrade-worker: malformed payload\n');
        return 2;
    }
    const payload = parsed;
    payload.workerPid = process.pid;
    prepareUpgradeLog(payload.logFile);
    appendLog(payload.logFile, `[worker] started pid ${String(process.pid)} for ${payload.from} -> ${payload.to}`);
    try {
        await runDshUpgrade(payload, createDeps(payload));
        return 0;
    }
    catch (error) {
        appendLog(payload.logFile, `[worker] fatal: ${messageOf(error)}`);
        return 1;
    }
}
/** Test-only access to the worker's side-effect-free building blocks. */
export const internals = {
    runInstaller,
    installerEnv,
    launchChildProcess,
    probeHealth,
    probeHost,
    readInstalledVersion,
    waitForParentExit,
    rotateBeforeOpen,
    validatePayload,
    backupStorageFiles,
    restoreStorageFiles,
};
function isEntryPoint() {
    const unrefEntry = process.argv[1];
    if (unrefEntry === undefined)
        return false;
    try {
        return import.meta.url === pathToFileURL(unrefEntry).href;
    }
    catch {
        return false;
    }
}
if (isEntryPoint()) {
    const exitCode = await main();
    process.exit(exitCode);
}
