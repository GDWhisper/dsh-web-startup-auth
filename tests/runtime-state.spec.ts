import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  clearRuntimeStateIfOwner,
  findRunningInstanceConflict,
  formatRuntimeStatus,
  getRuntimeStatus,
  isLikelyDshProcess,
  isProcessAlive,
  matchesDshCmdline,
  readActiveLogFile,
  readRuntimeState,
  resolveRuntimeStartedAt,
  RESPAWN_ACTIVE_LOG_ENV,
  resolveLogFile,
  resolveMetaFile,
  resolvePidFile,
  resolveRuntimeDir,
  stopRuntimeProcess,
  writeRuntimeState,
  type WebRuntimeMeta,
} from '../src/runtime-state.ts'

function makeEnv(dir: string, overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    DSH_HOME: dir,
    ...overrides,
  }
}

function makeMeta(overrides: Partial<WebRuntimeMeta> = {}): WebRuntimeMeta {
  return {
    pid: 4242,
    host: '127.0.0.1',
    port: 3080,
    protocol: 'http:',
    startedAt: '2026-12-25T07:00:00.000Z',
    ...overrides,
  }
}

function esrchError(): NodeJS.ErrnoException {
  const err: NodeJS.ErrnoException = new Error('No such process')
  err.code = 'ESRCH'
  return err
}

describe('runtime-state', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dsh-runtime-state-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  // ── path resolution ────────────────────────────────────────────────────────

  describe('path resolution', () => {
    it('falls back to ~/.dsh when DSH_HOME is unset, empty, or whitespace', () => {
      const defaultDir = join(homedir(), '.dsh')
      for (const env of [{}, { DSH_HOME: '' }, { DSH_HOME: '   \t\n ' }]) {
        expect(resolveRuntimeDir(env)).toBe(defaultDir)
        expect(resolvePidFile(env)).toBe(join(defaultDir, 'web-server.pid'))
        expect(resolveMetaFile(env)).toBe(join(defaultDir, 'web-server.json'))
        expect(resolveLogFile(env)).toBe(join(defaultDir, 'web-server.log'))
      }
    })

    it('uses trimmed DSH_HOME when provided', () => {
      const env = { DSH_HOME: `  ${dir}  ` }
      expect(resolveRuntimeDir(env)).toBe(dir)
      expect(resolvePidFile(env)).toBe(join(dir, 'web-server.pid'))
      expect(resolveMetaFile(env)).toBe(join(dir, 'web-server.json'))
      expect(resolveLogFile(env)).toBe(join(dir, 'web-server.log'))
    })

    it('honors explicit PID, meta, and log file overrides and ignores blank values', () => {
      const customPid = join(dir, 'custom.pid')
      const customMeta = join(dir, 'custom.json')
      const customLog = join(dir, 'custom.log')
      const env = makeEnv(dir, {
        DSH_WEB_PID_FILE: customPid,
        DSH_WEB_META_FILE: customMeta,
        DSH_WEB_LOG_FILE: customLog,
      })
      expect(resolvePidFile(env)).toBe(customPid)
      expect(resolveMetaFile(env)).toBe(customMeta)
      expect(resolveLogFile(env)).toBe(customLog)

      const blankOverrides = makeEnv(dir, {
        DSH_WEB_PID_FILE: '   ',
        DSH_WEB_META_FILE: '',
        DSH_WEB_LOG_FILE: '\n',
      })
      expect(resolvePidFile(blankOverrides)).toBe(join(dir, 'web-server.pid'))
      expect(resolveMetaFile(blankOverrides)).toBe(join(dir, 'web-server.json'))
      expect(resolveLogFile(blankOverrides)).toBe(join(dir, 'web-server.log'))
    })

    it('reads DSH_WEB_ACTIVE_LOG_FILE and ignores empty or whitespace values', () => {
      expect(readActiveLogFile({})).toBeUndefined()
      expect(readActiveLogFile({ [RESPAWN_ACTIVE_LOG_ENV]: '' })).toBeUndefined()
      expect(readActiveLogFile({ [RESPAWN_ACTIVE_LOG_ENV]: '   ' })).toBeUndefined()
      expect(readActiveLogFile({ [RESPAWN_ACTIVE_LOG_ENV]: ' /tmp/respawn.log ' })).toBe('/tmp/respawn.log')
    })
  })

  // ── atomic write & conditional cleanup ─────────────────────────────────────

  describe('writeRuntimeState and clearRuntimeStateIfOwner', () => {
    it('writes numeric pid\\n and valid JSON metadata atomically without leftover .tmp files', () => {
      const nestedDir = join(dir, 'nested', 'state')
      const env = makeEnv(nestedDir)
      const meta = makeMeta({ logFile: join(nestedDir, 'web-server.log') })

      writeRuntimeState(meta, env)

      const pidFile = resolvePidFile(env)
      const metaFile = resolveMetaFile(env)
      expect(readFileSync(pidFile, 'utf8')).toBe('4242\n')
      expect(JSON.parse(readFileSync(metaFile, 'utf8'))).toEqual(meta)
      expect(readdirSync(nestedDir).filter((name) => name.endsWith('.tmp'))).toEqual([])
      if (process.platform !== 'win32') {
        expect(statSync(pidFile).mode & 0o777).toBe(0o600)
        expect(statSync(metaFile).mode & 0o777).toBe(0o600)
      }
    })

    it('removes PID and meta files only when owner PID matches', () => {
      const env = makeEnv(dir)
      const pidFile = resolvePidFile(env)
      const metaFile = resolveMetaFile(env)
      writeRuntimeState(makeMeta({ pid: 5555 }), env)

      clearRuntimeStateIfOwner(9999, env)
      expect(existsSync(pidFile)).toBe(true)
      expect(existsSync(metaFile)).toBe(true)

      clearRuntimeStateIfOwner(5555, env)
      expect(existsSync(pidFile)).toBe(false)
      expect(existsSync(metaFile)).toBe(false)
    })

    it('deletes only the matching file when PID and meta disagree and ignores missing files', () => {
      const env = makeEnv(dir)
      const pidFile = resolvePidFile(env)
      const metaFile = resolveMetaFile(env)

      // Missing files must not throw.
      expect(() => clearRuntimeStateIfOwner(1234, env)).not.toThrow()

      writeFileSync(pidFile, '1111\n', 'utf8')
      writeFileSync(metaFile, JSON.stringify(makeMeta({ pid: 2222 })), 'utf8')

      clearRuntimeStateIfOwner(1111, env)
      expect(existsSync(pidFile)).toBe(false)
      expect(existsSync(metaFile)).toBe(true)

      clearRuntimeStateIfOwner(2222, env)
      expect(existsSync(metaFile)).toBe(false)
    })
  })

  // ── readRuntimeState ───────────────────────────────────────────────────────

  describe('readRuntimeState', () => {
    it('returns inactive snapshot when neither PID nor meta exists', () => {
      const env = makeEnv(dir)
      expect(readRuntimeState(env, () => true)).toEqual({
        alive: false,
        stale: false,
        pidFile: resolvePidFile(env),
        metaFile: resolveMetaFile(env),
        logFile: resolveLogFile(env),
      })
    })

    it('prefers pidFile over meta.pid and omits mismatched meta', () => {
      const env = makeEnv(dir)
      writeFileSync(resolvePidFile(env), '1001\n', 'utf8')
      writeFileSync(resolveMetaFile(env), JSON.stringify(makeMeta({ pid: 2002 })), 'utf8')

      const snapshot = readRuntimeState(env, (pid) => pid === 1001)
      expect(snapshot.pid).toBe(1001)
      expect(snapshot.alive).toBe(true)
      expect(snapshot.stale).toBe(false)
      expect(snapshot.meta).toBeUndefined()
    })

    it('falls back to meta.pid when pidFile is missing or corrupt', () => {
      const env = makeEnv(dir)
      const meta = makeMeta({ pid: 3003 })
      writeFileSync(resolveMetaFile(env), JSON.stringify(meta), 'utf8')

      expect(readRuntimeState(env, () => true)).toMatchObject({
        pid: 3003,
        alive: true,
        stale: false,
        meta,
      })

      writeFileSync(resolvePidFile(env), 'not-a-pid\n', 'utf8')
      expect(readRuntimeState(env, () => false)).toMatchObject({
        pid: 3003,
        alive: false,
        stale: true,
        meta,
      })
    })

    it('ignores corrupt or invalid meta JSON when pidFile is absent', () => {
      const env = makeEnv(dir)
      writeFileSync(resolveMetaFile(env), '{broken json', 'utf8')
      expect(readRuntimeState(env, () => true)).toMatchObject({
        alive: false,
        stale: false,
      })

      writeFileSync(resolveMetaFile(env), JSON.stringify({ pid: -5, startedAt: '2026-01-01T00:00:00Z' }), 'utf8')
      expect(readRuntimeState(env, () => true)).toMatchObject({
        alive: false,
        stale: false,
      })
    })
  })

  const freshMeta = (overrides: Partial<WebRuntimeMeta> = {}): WebRuntimeMeta =>
    makeMeta({ startedAt: new Date().toISOString(), ...overrides })

  describe('findRunningInstanceConflict', () => {
    it('reports a live instance on the same host and port', () => {
      const env = makeEnv(dir)
      const meta = freshMeta({ pid: 4242, host: '0.0.0.0', port: 3080, protocol: 'http:' })
      writeRuntimeState(meta, env)

      expect(findRunningInstanceConflict({ host: '0.0.0.0', port: 3080 }, env, () => true, () => true)).toEqual({
        pid: 4242,
        host: '0.0.0.0',
        port: 3080,
        protocol: 'http:',
        startedAt: meta.startedAt,
      })
    })

    it('treats wildcard binds as conflicting with any host on the same port', () => {
      const env = makeEnv(dir)
      writeRuntimeState(freshMeta({ pid: 4242, host: '0.0.0.0', port: 3080 }), env)
      expect(findRunningInstanceConflict({ host: '127.0.0.1', port: 3080 }, env, () => true, () => true)?.pid).toBe(4242)

      writeRuntimeState(freshMeta({ pid: 4242, host: '127.0.0.1', port: 3080 }), env)
      expect(findRunningInstanceConflict({ host: '0.0.0.0', port: 3080 }, env, () => true, () => true)?.pid).toBe(4242)

      writeRuntimeState(freshMeta({ pid: 4242, host: '::', port: 3080 }), env)
      expect(findRunningInstanceConflict({ host: '0.0.0.0', port: 3080 }, env, () => true, () => true)?.pid).toBe(4242)
    })

    it('normalizes bracketed and non-canonical IPv6 hosts before comparing and reporting', () => {
      const env = makeEnv(dir)
      writeRuntimeState(freshMeta({ pid: 4242, host: '[::1]', port: 3080 }), env)
      const conflict = findRunningInstanceConflict({ host: '::1', port: 3080 }, env, () => true, () => true)
      expect(conflict?.pid).toBe(4242)
      expect(conflict?.host).toBe('::1')

      writeRuntimeState(freshMeta({ pid: 4242, host: '0:0:0:0:0:0:0:1', port: 3080 }), env)
      expect(findRunningInstanceConflict({ host: '::1', port: 3080 }, env, () => true, () => true)?.host).toBe('::1')
    })

    it('keeps IPv4-only wildcard separate from concrete IPv6 hosts', () => {
      const env = makeEnv(dir)
      writeRuntimeState(freshMeta({ pid: 4242, host: '0.0.0.0', port: 3080 }), env)
      expect(findRunningInstanceConflict({ host: '::1', port: 3080 }, env, () => true, () => true)).toBeUndefined()
      expect(findRunningInstanceConflict({ host: '::', port: 3080 }, env, () => true, () => true)?.pid).toBe(4242)

      writeRuntimeState(freshMeta({ pid: 4242, host: '::1', port: 3080 }), env)
      expect(findRunningInstanceConflict({ host: '0.0.0.0', port: 3080 }, env, () => true, () => true)).toBeUndefined()
    })

    it('ignores a live PID that is not a dsh process (PID reuse)', () => {
      const env = makeEnv(dir)
      writeRuntimeState(freshMeta({ pid: 4242, host: '127.0.0.1', port: 3080 }), env)
      expect(
        findRunningInstanceConflict({ host: '127.0.0.1', port: 3080 }, env, () => true, () => false),
      ).toBeUndefined()
    })

    it('ignores different ports, different concrete hosts, port 0, and stale or incomplete records', () => {
      const env = makeEnv(dir)
      writeRuntimeState(freshMeta({ pid: 4242, host: '127.0.0.1', port: 3080 }), env)
      expect(findRunningInstanceConflict({ host: '127.0.0.1', port: 3081 }, env, () => true, () => true)).toBeUndefined()
      expect(findRunningInstanceConflict({ host: '192.168.1.5', port: 3080 }, env, () => true, () => true)).toBeUndefined()
      expect(findRunningInstanceConflict({ host: '127.0.0.1', port: 0 }, env, () => true, () => true)).toBeUndefined()
      expect(findRunningInstanceConflict({ host: '127.0.0.1', port: 3080 }, env, () => false)).toBeUndefined()

      writeFileSync(resolveMetaFile(env), JSON.stringify({ pid: 4242, startedAt: '2026-12-25T07:00:00.000Z' }), 'utf8')
      expect(findRunningInstanceConflict({ host: '127.0.0.1', port: 3080 }, env, () => true, () => true)).toBeUndefined()
    })

    it("ignores this process's own runtime record", () => {
      const env = makeEnv(dir)
      writeRuntimeState(freshMeta({ pid: process.pid, host: '127.0.0.1', port: 3080 }), env)
      expect(findRunningInstanceConflict({ host: '127.0.0.1', port: 3080 }, env, () => true, () => true)).toBeUndefined()
    })
  })

  // ── getRuntimeStatus & formatRuntimeStatus ─────────────────────────────────

  describe('resolveRuntimeStartedAt', () => {
    it('preserves the timestamp across a dispose that cleared the runtime files', () => {
      const env = makeEnv(dir)
      const first = resolveRuntimeStartedAt(process.pid, env)
      expect(Date.parse(first)).not.toBeNaN()
      writeRuntimeState(makeMeta({ pid: process.pid, startedAt: first }), env)
      clearRuntimeStateIfOwner(process.pid, env)
      expect(readRuntimeState(env).meta).toBeUndefined()
      expect(resolveRuntimeStartedAt(process.pid, env)).toBe(first)
    })

    it('does not trust a stale file merely because its PID matches (recycled PID)', () => {
      const env = makeEnv(dir)
      const fixed = '2026-01-01T00:00:00.000Z'
      writeRuntimeState(makeMeta({ pid: process.pid, startedAt: fixed }), env)

      const resolved = resolveRuntimeStartedAt(process.pid, env)
      expect(resolved).not.toBe(fixed)
      expect(Date.parse(resolved)).not.toBeNaN()
    })

    it('uses a fresh timestamp for a new PID with no in-process memo', () => {
      const env = makeEnv(dir)
      const fixed = '2026-01-01T00:00:00.000Z'
      writeRuntimeState(makeMeta({ pid: 4242, startedAt: fixed }), env)

      const resolved = resolveRuntimeStartedAt(process.pid, env)
      expect(resolved).not.toBe(fixed)
      expect(Date.parse(resolved)).not.toBeNaN()
    })
  })

  // ── getRuntimeStatus & formatRuntimeStatus ─────────────────────────────────

  describe('getRuntimeStatus and formatRuntimeStatus', () => {
    it('reports and formats running state with address, PID, start time, and log file', () => {
      const env = makeEnv(dir)
      const logFile = resolveLogFile(env)
      const meta = makeMeta({
        pid: 7777,
        host: '::',
        port: 8443,
        protocol: 'https:',
        startedAt: '2026-12-25T07:05:00.000Z',
        logFile,
      })
      writeRuntimeState(meta, env)

      const status = getRuntimeStatus({ env, isAlive: () => true })
      expect(status).toEqual({
        running: true,
        stale: false,
        pid: 7777,
        host: '::',
        port: 8443,
        protocol: 'https:',
        startedAt: '2026-12-25T07:05:00.000Z',
        logFile,
        pidFile: resolvePidFile(env),
        metaFile: resolveMetaFile(env),
      })

      const text = formatRuntimeStatus(status)
      expect(text).toContain('正在运行')
      expect(text).toContain('7777')
      expect(text).toContain('https://[::]:8443')
      expect(text).toContain('2026-12-25T07:05:00.000Z')
      expect(text).toContain(logFile)
      expect(text).toContain(resolvePidFile(env))
    })

    it('reports and formats stale PID state', () => {
      const env = makeEnv(dir)
      writeRuntimeState(makeMeta({ pid: 8888 }), env)

      const status = getRuntimeStatus({ env, isAlive: () => false })
      expect(status).toEqual({
        running: false,
        stale: true,
        pid: 8888,
        pidFile: resolvePidFile(env),
        metaFile: resolveMetaFile(env),
      })

      const text = formatRuntimeStatus(status)
      expect(text).toContain('未在运行')
      expect(text).toContain('残留 PID')
      expect(text).toContain('8888')
      expect(text).toContain('dsh web stop')
    })

    it('reports and formats not-running state', () => {
      const env = makeEnv(dir)
      const status = getRuntimeStatus({ env, isAlive: () => true })
      expect(status).toEqual({
        running: false,
        stale: false,
        pidFile: resolvePidFile(env),
        metaFile: resolveMetaFile(env),
      })
      expect(formatRuntimeStatus(status)).toBe('dsh web 未在运行。')
    })
  })

  // ── stopRuntimeProcess ─────────────────────────────────────────────────────

  describe('stopRuntimeProcess', () => {
    it('returns not_running when no state files exist', async () => {
      const killFn = vi.fn()
      const result = await stopRuntimeProcess({ env: makeEnv(dir), killFn })
      expect(result).toMatchObject({
        ok: true,
        stopped: false,
        cleanedStale: false,
        reason: 'not_running',
      })
      expect(killFn).not.toHaveBeenCalled()
    })

    it('cleans stale PID files without signaling', async () => {
      const env = makeEnv(dir)
      writeRuntimeState(makeMeta({ pid: 12345 }), env)
      const killFn = vi.fn()

      const result = await stopRuntimeProcess({
        env,
        isAlive: () => false,
        killFn,
      })
      expect(result).toMatchObject({
        ok: true,
        stopped: false,
        cleanedStale: true,
        pid: 12345,
        reason: 'stale_pid',
      })
      expect(killFn).not.toHaveBeenCalled()
      expect(existsSync(resolvePidFile(env))).toBe(false)
      expect(existsSync(resolveMetaFile(env))).toBe(false)
    })

    it('refuses to signal and preserves state files when verifyPid returns false', async () => {
      const env = makeEnv(dir)
      writeRuntimeState(makeMeta({ pid: 22222 }), env)
      const killFn = vi.fn()

      const result = await stopRuntimeProcess({
        env,
        isAlive: () => true,
        verifyPid: () => false,
        killFn,
      })
      expect(result).toMatchObject({
        ok: false,
        stopped: false,
        cleanedStale: false,
        pid: 22222,
        reason: 'pid_mismatch',
      })
      expect(killFn).not.toHaveBeenCalled()
      expect(existsSync(resolvePidFile(env))).toBe(true)
      expect(existsSync(resolveMetaFile(env))).toBe(true)
    })

    it('sends SIGTERM, waits for exit, and cleans owned state files', async () => {
      const env = makeEnv(dir)
      writeRuntimeState(makeMeta({ pid: 33333 }), env)
      let alive = true
      const signals: Array<{ pid: number; signal: NodeJS.Signals | number }> = []

      const result = await stopRuntimeProcess({
        env,
        timeoutMs: 500,
        pollIntervalMs: 10,
        isAlive: () => alive,
        verifyPid: () => true,
        killFn: (pid, signal) => {
          signals.push({ pid, signal })
          alive = false
        },
        sleep: async () => {},
      })
      expect(result).toMatchObject({
        ok: true,
        stopped: true,
        cleanedStale: true,
        pid: 33333,
        forced: false,
      })
      expect(signals).toEqual([{ pid: 33333, signal: 'SIGTERM' }])
      expect(existsSync(resolvePidFile(env))).toBe(false)
      expect(existsSync(resolveMetaFile(env))).toBe(false)
    })

    it('treats ESRCH on SIGTERM as stopped and cleans owned files', async () => {
      const env = makeEnv(dir)
      writeRuntimeState(makeMeta({ pid: 33334 }), env)

      const result = await stopRuntimeProcess({
        env,
        isAlive: () => true,
        verifyPid: () => true,
        killFn: () => { throw esrchError() },
      })
      expect(result).toMatchObject({
        ok: true,
        stopped: true,
        cleanedStale: true,
        pid: 33334,
        forced: false,
      })
      expect(existsSync(resolvePidFile(env))).toBe(false)
      expect(existsSync(resolveMetaFile(env))).toBe(false)
    })

    it('returns timeout without sending SIGKILL and preserves PID file when force is false', async () => {
      const env = makeEnv(dir)
      writeRuntimeState(makeMeta({ pid: 44444 }), env)
      const signals: Array<NodeJS.Signals | number> = []

      const result = await stopRuntimeProcess({
        env,
        force: false,
        timeoutMs: 30,
        pollIntervalMs: 10,
        isAlive: () => true,
        verifyPid: () => true,
        killFn: (_pid, signal) => { signals.push(signal) },
        sleep: async () => {},
      })
      expect(result).toMatchObject({
        ok: false,
        stopped: false,
        cleanedStale: false,
        pid: 44444,
        reason: 'timeout',
      })
      expect(signals).toEqual(['SIGTERM'])
      expect(existsSync(resolvePidFile(env))).toBe(true)
      expect(existsSync(resolveMetaFile(env))).toBe(true)
    })

    it('escalates to SIGKILL when force is true and SIGTERM times out', async () => {
      const env = makeEnv(dir)
      writeRuntimeState(makeMeta({ pid: 55555 }), env)
      let alive = true
      const signals: Array<NodeJS.Signals | number> = []

      const result = await stopRuntimeProcess({
        env,
        force: true,
        timeoutMs: 30,
        killTimeoutMs: 30,
        pollIntervalMs: 10,
        isAlive: () => alive,
        verifyPid: () => true,
        killFn: (_pid, signal) => {
          signals.push(signal)
          if (signal === 'SIGKILL') alive = false
        },
        sleep: async () => {},
      })
      expect(result).toMatchObject({
        ok: true,
        stopped: true,
        cleanedStale: true,
        pid: 55555,
        forced: true,
      })
      expect(signals).toEqual(['SIGTERM', 'SIGKILL'])
      expect(existsSync(resolvePidFile(env))).toBe(false)
      expect(existsSync(resolveMetaFile(env))).toBe(false)
    })
  })

  // ── real process helpers ───────────────────────────────────────────────────

  describe('matchesDshCmdline', () => {
    it('accepts direct dsh executables and node invocations running dsh entries', () => {
      const positives = [
        'dsh\0web\0--host\00.0.0.0\0',
        '/home/user/.nvm/.../bin/dsh\0web\0',
        'node\0/home/user/.nvm/.../@deepseek-ai/dsh/lib/bin.js\0web\0',
        '/usr/bin/node\0--no-warnings\0/repo/deepseek-harness/packages/cli/lib/bin.js\0web\0',
        'C:\\tools\\dsh.cmd\0web\0',
      ]
      for (const cmdline of positives) {
        expect(matchesDshCmdline(cmdline), cmdline).toBe(true)
      }
    })

    it('rejects unrelated processes and empty cmdlines', () => {
      const negatives = [
        'node\0server.js\0--reason\0handshake\0',
        'vim\0/home/user/coding/dsh-web-startup-auth/README.md\0',
        'cat\0/home/user/.nvm/.../@deepseek-ai/dsh/package.json\0',
        'cloudshell\0--mode\0fast\0',
        '',
        '\0\0',
      ]
      for (const cmdline of negatives) {
        expect(matchesDshCmdline(cmdline), JSON.stringify(cmdline)).toBe(false)
      }
    })
  })

  describe('real process helpers', () => {
    it('validates PID inputs for isProcessAlive and isLikelyDshProcess', () => {
      expect(isProcessAlive(0)).toBe(false)
      expect(isProcessAlive(-1)).toBe(false)
      expect(isProcessAlive(1.5)).toBe(false)
      expect(isProcessAlive(process.pid)).toBe(true)

      expect(isLikelyDshProcess(0)).toBe(false)
      expect(isLikelyDshProcess(-1)).toBe(false)
      expect(isLikelyDshProcess(1.5)).toBe(false)

      const currentCheck = isLikelyDshProcess(process.pid)
      if (process.platform === 'linux') {
        const cmdline = readFileSync(`/proc/${process.pid}/cmdline`, 'utf8')
        expect(currentCheck).toBe(matchesDshCmdline(cmdline))
      } else {
        expect(currentCheck).toBe(true)
      }
      // Unreadable / nonexistent PIDs fail open to avoid blocking legitimate stops.
      expect(isLikelyDshProcess(999_999_999)).toBe(true)
    })
  })
})
