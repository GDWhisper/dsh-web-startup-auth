/**
 * Profile installer for the built-in update channel.
 *
 * Runs `pnpm add <package>@<version>` inside the active profile directory.
 * Deliberately NOT the host's `updateBundle`: under HMR that removes the live
 * bundle first, and since this plugin owns the wildcard `--host` startup entry
 * the stock startup then rejects `0.0.0.0`/`::` and terminates the process
 * mid-upgrade. `pnpm add` only changes the profile's dependency on disk; the
 * running process keeps serving the old code until `dsh web` restarts.
 */
import { execFile } from 'node:child_process';
import { UPDATE_PACKAGE, safeRegistryBase } from "./update.js";
const INSTALL_TIMEOUT_MS = 120_000;
const MAX_DIAGNOSTIC_CHARS = 500;
function profileContextOf(ctx) {
    const profile = ctx.get('profileContext');
    return typeof profile === 'object' && profile !== null ? profile : undefined;
}
function invocationOf(ctx) {
    const profile = profileContextOf(ctx);
    const dir = typeof profile?.dir === 'string' && profile.dir.trim() !== '' ? profile.dir : undefined;
    const pm = profile?.packageManager;
    const command = typeof pm?.command === 'string' && pm.command.trim() !== '' ? pm.command : undefined;
    const args = Array.isArray(pm?.args) ? pm.args.filter((arg) => typeof arg === 'string') : [];
    const env = typeof pm?.env === 'object' && pm.env !== null && !Array.isArray(pm.env)
        ? Object.fromEntries(Object.entries(pm.env).filter((entry) => typeof entry[1] === 'string'))
        : undefined;
    return { dir, command, args, env };
}
function diagnosticOf(error, stdout, stderr) {
    const text = (stderr.trim() || stdout.trim() || error.message)
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line !== '')
        .slice(-4)
        .join(' | ');
    const message = text === '' ? error.message : text;
    return message.length > MAX_DIAGNOSTIC_CHARS
        ? `${message.slice(0, MAX_DIAGNOSTIC_CHARS - 1)}…`
        : message;
}
/** Build the exact-version installer bound to this process's active profile. */
export function createProfileInstaller(ctx, options = {}) {
    const run = options.execFileImpl ?? execFile;
    const invocation = invocationOf(ctx);
    const command = options.pnpmCommand ?? invocation.command ?? 'pnpm';
    return async (version, registry) => {
        const dir = options.profileDir ?? invocation.dir;
        if (dir === undefined) {
            return { error: 'host does not expose the profile directory' };
        }
        const args = [...invocation.args, 'add', `${UPDATE_PACKAGE}@${version}`];
        if (registry !== undefined && registry !== '') {
            const safe = safeRegistryBase(registry);
            if (safe === undefined)
                return { error: 'invalid registry URL' };
            args.push(`--registry=${safe}`);
        }
        const execOptions = {
            cwd: dir,
            timeout: INSTALL_TIMEOUT_MS,
            maxBuffer: 2 * 1024 * 1024,
            ...(invocation.env === undefined ? {} : { env: { ...process.env, ...invocation.env } }),
        };
        return new Promise((resolve) => {
            run(command, args, execOptions, (error, stdout, stderr) => {
                if (error !== null) {
                    resolve({ error: diagnosticOf(error, stdout, stderr) });
                    return;
                }
                resolve({ version });
            });
        });
    };
}
