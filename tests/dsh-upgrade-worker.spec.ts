import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { DshUpgradePayload } from '../src/dsh-upgrade-engine.ts'
import { internals as worker } from '../src/dsh-upgrade-worker.ts'

const FROM = '0.3.0-rc.5'
const TO = '0.4.0-rc.1'

let dir: string
let logFile: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-upgrade-worker-'))
  logFile = join(dir, 'web-dsh-upgrade.log')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function payload(overrides: Partial<DshUpgradePayload> = {}): DshUpgradePayload {
  return {
    journalFile: join(dir, 'journal.json'),
    parentPid: 999999,
    id: 'u1',
    from: FROM,
    to: TO,
    startedAt: '2026-12-29T00:00:00.000Z',
    installTarget: { command: process.execPath, args: ['-e', 'process.exit(0)'] },
    installRollback: { command: process.execPath, args: ['-e', 'process.exit(0)'] },
    packageJsonPath: join(dir, 'pkg', 'package.json'),
    launch: { execPath: process.execPath, execArgv: [], args: ['-e', 'process.exit(0)'], cwd: dir },
    logFile,
    waitParentTimeoutMs: 100,
    health: { protocol: 'http', hosts: ['127.0.0.1'], port: 1, path: '/api/auth/about', timeoutMs: 100, intervalMs: 10 },
    ...overrides,
  }
}

describe('worker install runner', () => {
  it('captures output, logs it, and reports a successful command', async () => {
    const result = await worker.runInstaller(
      { command: process.execPath, args: ['-e', 'console.log("hello from npm")'], timeoutMs: 5000 },
      'target',
      payload(),
    )
    expect(result).toEqual({ ok: true })
    expect(readFileSync(logFile, 'utf8')).toContain('hello from npm')
    expect(readFileSync(logFile, 'utf8')).toContain('[install target] completed')
  })

  it('prepends the recovered pnpm global bin directory to the installer PATH', async () => {
    const base = { PATH: '/usr/bin' }
    expect(worker.installerEnv({ command: 'x', args: [] }, base)).toBe(base)
    expect(worker.installerEnv({ command: 'x', args: [], pathPrepend: '/opt/pnpm/bin' }, base))
      .toMatchObject({ PATH: `/opt/pnpm/bin${delimiter}/usr/bin` })

    const result = await worker.runInstaller(
      {
        command: process.execPath,
        args: ['-e', 'console.log(`INSTALL_PATH=${process.env.PATH ?? process.env.Path ?? ""}`)'],
        timeoutMs: 5000,
        pathPrepend: '/opt/pnpm/bin',
      },
      'target',
      payload(),
    )
    expect(result).toEqual({ ok: true })
    expect(readFileSync(logFile, 'utf8')).toContain('INSTALL_PATH=/opt/pnpm/bin')
  })

  it('reports the last stderr lines on a non-zero exit', async () => {
    const result = await worker.runInstaller(
      { command: process.execPath, args: ['-e', 'console.error("boom-1"); console.error("boom-2"); process.exit(3)'], timeoutMs: 5000 },
      'rollback',
      payload(),
    )
    expect(result.ok).toBe(false)
    expect(result.diagnostic).toContain('boom-2')
  })

  it('times out a hanging installer without leaving it running', async () => {
    const started = Date.now()
    const result = await worker.runInstaller(
      { command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], timeoutMs: 100 },
      'target',
      payload(),
    )
    expect(result.ok).toBe(false)
    expect(result.diagnostic).toContain('timed out after 100 ms')
    expect(Date.now() - started).toBeLessThan(5000)
  })

  it('reports a missing executable', async () => {
    const result = await worker.runInstaller(
      { command: join(dir, 'no-such-command'), args: [], timeoutMs: 1000 },
      'target',
      payload(),
    )
    expect(result.ok).toBe(false)
    expect(result.diagnostic).toBeTruthy()
  })
})

describe('worker version and parent helpers', () => {
  it('reads only a valid DSH manifest', () => {
    const valid = join(dir, 'valid.json')
    writeFileSync(valid, JSON.stringify({ name: '@deepseek-ai/dsh', version: FROM }))
    expect(worker.readInstalledVersion(valid)).toBe(FROM)
    const wrongName = join(dir, 'wrong.json')
    writeFileSync(wrongName, JSON.stringify({ name: 'other', version: FROM }))
    expect(worker.readInstalledVersion(wrongName)).toBeUndefined()
    const wrongVersion = join(dir, 'wrong-version.json')
    writeFileSync(wrongVersion, JSON.stringify({ name: '@deepseek-ai/dsh', version: 'latest' }))
    expect(worker.readInstalledVersion(wrongVersion)).toBeUndefined()
    expect(worker.readInstalledVersion(join(dir, 'missing.json'))).toBeUndefined()
  })

  it('waits for a dead parent and times out on a live one', async () => {
    expect(await worker.waitForParentExit(2_147_483_647, 1000)).toBe(true)
    expect(await worker.waitForParentExit(process.pid, 30)).toBe(false)
  })
})

describe('worker health probe', () => {
  it('requires two consecutive answers with matching hostVersion and reports other paths as false', async () => {
    let omitHostVersion = false
    const server = createServer((req, res) => {
      if (req.url === '/api/auth/about') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ version: '0.2.2', ...(omitHostVersion ? {} : { hostVersion: TO }) }))
        return
      }
      res.writeHead(404)
      res.end('not found')
    })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    try {
      const port = (server.address() as AddressInfo).port
      const base = { protocol: 'http' as const, hosts: ['127.0.0.1'], port, intervalMs: 20 }
      expect(await worker.probeHealth(
        { ...base, path: '/api/auth/about', timeoutMs: 2000 },
        TO,
        () => true,
      )).toBe(true)
      // A healthy endpoint answering for the wrong host version must never pass.
      expect(await worker.probeHealth(
        { ...base, path: '/api/auth/about', timeoutMs: 120 },
        FROM,
        () => true,
      )).toBe(false)
      omitHostVersion = true
      expect(await worker.probeHealth(
        { ...base, path: '/api/auth/about', timeoutMs: 120 },
        TO,
        () => true,
      )).toBe(false)
      omitHostVersion = false
      expect(await worker.probeHealth(
        { ...base, path: '/not-here', timeoutMs: 150 },
        TO,
        () => true,
      )).toBe(false)
      expect(await worker.probeHealth(
        { ...base, path: '/api/auth/about', timeoutMs: 150 },
        TO,
        () => false,
      )).toBe(false)
    } finally {
      await new Promise<void>((resolve) => { server.close(() => resolve()) })
    }
  })
})

describe('worker storage backup and restore', () => {
  it('backs up and restores tracked storage files byte-exactly, quarantining non-manifest files without deleting bytes', () => {
    const storageDir = join(dir, 'storages')
    const backupDir = join(dir, 'journal.json.storage-backup')
    mkdirSync(join(storageDir, 'session_projcache'), { recursive: true })
    writeFileSync(join(storageDir, 'workspace.json'), JSON.stringify({ version: 2, items: [1] }))
    writeFileSync(join(storageDir, 'schedule.json'), JSON.stringify({ version: 2 }))
    writeFileSync(join(storageDir, 'session_projcache', 'a.json'), '{"cache":1}')
    writeFileSync(join(storageDir, 'notes.txt'), 'keep me')
    writeFileSync(join(storageDir, '.wsa-restore-old.tmp'), 'temp')
    symlinkSync(join(storageDir, 'notes.txt'), join(storageDir, 'linked.json'))

    const backed = worker.backupStorageFiles(storageDir, backupDir)
    expect(backed).toEqual({ ok: true, files: 2 })
    expect(statSync(backupDir).mode & 0o777).toBe(0o700)
    expect(statSync(join(backupDir, 'files', 'workspace.json')).mode & 0o777).toBe(0o600)

    // Simulate 0.4 migrating workspace.json to v3, adding schedule.json format / extra file, deleting schedule.
    writeFileSync(join(storageDir, 'workspace.json'), JSON.stringify({ version: 3 }))
    rmSync(join(storageDir, 'schedule.json'))
    writeFileSync(join(storageDir, 'brand-new.json'), JSON.stringify({ version: 3 }))

    const restored = worker.restoreStorageFiles(storageDir, backupDir)
    expect(restored).toEqual({ ok: true, files: 2 })
    expect(JSON.parse(readFileSync(join(storageDir, 'workspace.json'), 'utf8'))).toEqual({ version: 2, items: [1] })
    expect(JSON.parse(readFileSync(join(storageDir, 'schedule.json'), 'utf8'))).toEqual({ version: 2 })
    expect(existsSync(join(storageDir, 'brand-new.json'))).toBe(false)
    expect(readFileSync(join(backupDir, 'deferred', 'brand-new.json'), 'utf8')).toBe(JSON.stringify({ version: 3 }))
    expect(readFileSync(join(storageDir, 'notes.txt'), 'utf8')).toBe('keep me')
    expect(readFileSync(join(storageDir, 'session_projcache', 'a.json'), 'utf8')).toBe('{"cache":1}')
    expect(existsSync(join(storageDir, '.wsa-restore-old.tmp'))).toBe(true)
    expect(existsSync(join(storageDir, 'linked.json'))).toBe(true)
  })

  it('handles a storage dir that did not exist yet by backing up an empty set and quarantining files created later', () => {
    const storageDir = join(dir, 'missing-storages')
    const backupDir = join(dir, 'empty-backup')
    expect(worker.backupStorageFiles(storageDir, backupDir)).toEqual({ ok: true, files: 0 })
    mkdirSync(storageDir, { recursive: true })
    writeFileSync(join(storageDir, 'workspace.json'), '{"version":3}')
    expect(worker.restoreStorageFiles(storageDir, backupDir)).toEqual({ ok: true, files: 0 })
    expect(existsSync(join(storageDir, 'workspace.json'))).toBe(false)
    expect(readFileSync(join(backupDir, 'deferred', 'workspace.json'), 'utf8')).toBe('{"version":3}')
  })

  it('keeps the previous good backup when a new backup fails and fails closed on bad manifests', () => {
    const storageDir = join(dir, 'storages')
    const backupDir = join(dir, 'backup')
    mkdirSync(storageDir, { recursive: true })
    writeFileSync(join(storageDir, 'workspace.json'), '{"version":2}')
    expect(worker.backupStorageFiles(storageDir, backupDir).ok).toBe(true)

    // Now storageDir becomes an unreadable/non-directory path: previous backup must survive.
    const fileInsteadOfDir = join(dir, 'not-a-dir')
    writeFileSync(fileInsteadOfDir, 'plain file')
    const failed = worker.backupStorageFiles(fileInsteadOfDir, backupDir)
    expect(failed.ok).toBe(false)
    expect(worker.restoreStorageFiles(join(dir, 'out'), backupDir).ok).toBe(true)

    // Corrupt manifest must not touch live files.
    writeFileSync(join(backupDir, 'manifest.json'), '{"version":1,"files":["../escape.json"]}')
    const targetDir = join(dir, 'live')
    mkdirSync(targetDir, { recursive: true })
    writeFileSync(join(targetDir, 'workspace.json'), '{"version":3}')
    const rejected = worker.restoreStorageFiles(targetDir, backupDir)
    expect(rejected.ok).toBe(false)
    expect(readFileSync(join(targetDir, 'workspace.json'), 'utf8')).toBe('{"version":3}')
    // No leftover temp files in live dir.
    expect(readdirSync(targetDir)).toEqual(['workspace.json'])
  })
  it('follows a symlinked storage root and leaves unchanged files untouched (same inode)', () => {
    const realDir = join(dir, 'real-storages')
    const linkDir = join(dir, 'link-storages')
    const backupDir = join(dir, 'backup-symlink')
    mkdirSync(realDir, { recursive: true })
    writeFileSync(join(realDir, 'workspace.json'), '{"version":2}')
    writeFileSync(join(realDir, 'other.json'), '{"keep":true}')
    symlinkSync(realDir, linkDir, 'dir')
    expect(worker.backupStorageFiles(linkDir, backupDir)).toEqual({ ok: true, files: 2 })
    const otherIno = statSync(join(realDir, 'other.json')).ino
    writeFileSync(join(realDir, 'workspace.json'), '{"version":3}')
    expect(worker.restoreStorageFiles(linkDir, backupDir)).toEqual({ ok: true, files: 2 })
    expect(readFileSync(join(realDir, 'workspace.json'), 'utf8')).toBe('{"version":2}')
    expect(statSync(join(realDir, 'other.json')).ino).toBe(otherIno)
  })

  it('reports partial overwrite with explicit copy-back steps and cleans leftover tmp files when rename fails midway', () => {
    const storageDir = join(dir, 'storages-partial')
    const backupDir = join(dir, 'backup-partial')
    mkdirSync(storageDir, { recursive: true })
    writeFileSync(join(storageDir, 'a.json'), '{"v":1}')
    writeFileSync(join(storageDir, 'z.json'), '{"v":1}')
    expect(worker.backupStorageFiles(storageDir, backupDir).ok).toBe(true)
    writeFileSync(join(storageDir, 'a.json'), '{"v":3}')
    rmSync(join(storageDir, 'z.json'))
    mkdirSync(join(storageDir, 'z.json'))
    writeFileSync(join(storageDir, 'z.json', 'inner.txt'), 'block rename')
    const restored = worker.restoreStorageFiles(storageDir, backupDir)
    expect(restored.ok).toBe(false)
    expect(restored.diagnostic).toContain('partial storage restore: replaced 1/2')
    expect(restored.diagnostic).toContain(join(backupDir, 'files'))
    expect(readFileSync(join(storageDir, 'a.json'), 'utf8')).toBe('{"v":1}')
    expect(statSync(join(storageDir, 'z.json')).isDirectory()).toBe(true)
    expect(readdirSync(storageDir).filter(name => name.startsWith('.wsa-restore-'))).toEqual([])
  })

  it('cleans stale orphaned .tmp-* backup dirs older than 1h while keeping fresh ones', () => {
    const storageDir = join(dir, 'storages-orphan')
    const backupDir = join(dir, 'backup-orphan')
    mkdirSync(storageDir, { recursive: true })
    writeFileSync(join(storageDir, 'workspace.json'), '{"version":2}')
    const staleTmp = backupDir + '.tmp-99999-aabbcc'
    const freshTmp = backupDir + '.tmp-88888-ddeeff'
    mkdirSync(staleTmp)
    mkdirSync(freshTmp)
    const past = new Date(Date.now() - 2 * 60 * 60 * 1000)
    utimesSync(staleTmp, past, past)
    expect(worker.backupStorageFiles(storageDir, backupDir).ok).toBe(true)
    expect(existsSync(staleTmp)).toBe(false)
    expect(existsSync(freshTmp)).toBe(true)
  })
})

describe('worker child launch', () => {
  it('launches a detached child, redirects its log, and stops it', async () => {
    const childLogFile = join(dir, 'web-server.log')
    const handle = await worker.launchChildProcess(
      { execPath: process.execPath, execArgv: [], args: ['-e', 'console.log("child-up"); setInterval(() => {}, 1000)'], cwd: dir },
      payload({ childLogFile, activeLogEnvName: 'DSH_WEB_ACTIVE_LOG_FILE', maxChildLogBytes: 1024 * 1024, maxChildLogBackups: 1 }),
    )
    expect(handle.pid).toBeGreaterThan(0)
    expect(handle.alive()).toBe(true)
    expect(existsSync(childLogFile)).toBe(true)
    expect(readFileSync(childLogFile, 'utf8')).toContain('dsh upgrade launch')
    const stopped = await handle.stop()
    expect(stopped).toBe(true)
    expect(handle.alive()).toBe(false)
  })

  it('rotates an oversized child log before opening it', async () => {
    const childLogFile = join(dir, 'big.log')
    writeFileSync(childLogFile, Array.from({ length: 200 }, (_, index) => `line-${String(index)} -${'x'.repeat(20)}\n`).join(''))
    worker.rotateBeforeOpen(childLogFile, 200, 2)
    expect(existsSync(childLogFile)).toBe(false)
    expect(existsSync(`${childLogFile}.1`)).toBe(true)
    expect(readFileSync(`${childLogFile}.1`, 'utf8').length).toBeLessThanOrEqual(200)
  })

  it('copies only the bounded tail of a log larger than one read chunk', () => {
    const childLogFile = join(dir, 'huge.log')
    const body = Array.from({ length: 5000 }, (_, index) => `${String(index).padStart(4, '0')} ${'z'.repeat(90)}\n`).join('')
    writeFileSync(childLogFile, body)
    worker.rotateBeforeOpen(childLogFile, 300, 2)
    expect(existsSync(childLogFile)).toBe(false)
    const backup = readFileSync(`${childLogFile}.1`, 'utf8')
    expect(backup.length).toBeLessThanOrEqual(300)
    expect(backup.endsWith(body.slice(-100))).toBe(true)
    expect(backup.startsWith('\n')).toBe(false)
  })
})

describe('worker payload validation', () => {
  it('accepts the full payload and rejects malformed values', () => {
    expect(worker.validatePayload(payload())).toBe(true)
    expect(worker.validatePayload(null)).toBe(false)
    expect(worker.validatePayload({ ...payload(), parentPid: 'x' })).toBe(false)
    expect(worker.validatePayload({ ...payload(), health: null })).toBe(false)
    expect(worker.validatePayload({ ...payload(), storageDir: 123 })).toBe(false)
    expect(worker.validatePayload({ ...payload(), storageDir: '  ' })).toBe(false)
    expect(worker.validatePayload({ ...payload(), storageDir: '/tmp/storages' })).toBe(true)
  })
})
