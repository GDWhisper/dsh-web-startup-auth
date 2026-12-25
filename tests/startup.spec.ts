import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import {
  apply,
  WEB_STARTUP_SERVICE,
  runAuthReset,
  type WebStartupValues,
} from '../src/startup.ts'
import { __setWebServerCandidatesForTests } from '../src/ipv6-shim.ts'
import {
  registerCredentials,
  validateCredentials,
  signSession,
  verifySession,
  getSessionSecret,
  getUsername,
} from '../src/credential-store.ts'

import {
  RESPAWN_ACTIVE_LOG_ENV,
  resolveMetaFile,
  resolvePidFile,
  writeRuntimeState,
} from '../src/runtime-state.ts'

const stopRuntimeProcessMock = vi.hoisted(() => ({
  fn: vi.fn<typeof import('../src/runtime-state.ts').stopRuntimeProcess>(),
}))
vi.mock('../src/runtime-state.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/runtime-state.ts')>()
  stopRuntimeProcessMock.fn.mockImplementation(actual.stopRuntimeProcess)
  return {
    ...actual,
    stopRuntimeProcess: (...args: Parameters<typeof actual.stopRuntimeProcess>) =>
      stopRuntimeProcessMock.fn(...args),
  }
})

// Deterministic interface enumeration for the trustedHosts derivation (the
// LAN authorities appended to --trusted-host values); tmpdir stays real.
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  networkInterfaces: vi.fn(() => ({
    eth0: [
      { address: 'fd00::1', family: 'IPv6', internal: false },
      { address: 'fe80::1234%eth0', family: 'IPv6', internal: false },
      { address: '10.0.0.5', family: 'IPv4', internal: false },
    ],
    lo: [{ address: '::1', family: 'IPv6', internal: true }],
  })),
}))

let authFile: string
let authDir: string
let savedPidFile: string | undefined
let savedMetaFile: string | undefined
let savedLogFile: string | undefined
let savedActiveLogFile: string | undefined
const bootRoots: string[] = []
const fakeDshChildren: ChildProcess[] = []

beforeEach(() => {
  authDir = mkdtempSync(join(tmpdir(), 'dsh-web-startup-'))
  authFile = join(authDir, 'web-auth.json')
  process.env.DSH_WEB_AUTH_FILE = authFile
  savedPidFile = process.env.DSH_WEB_PID_FILE
  savedMetaFile = process.env.DSH_WEB_META_FILE
  savedLogFile = process.env.DSH_WEB_LOG_FILE
  savedActiveLogFile = process.env[RESPAWN_ACTIVE_LOG_ENV]
  process.env.DSH_WEB_PID_FILE = join(authDir, 'web-server.pid')
  process.env.DSH_WEB_META_FILE = join(authDir, 'web-server.json')
  process.env.DSH_WEB_LOG_FILE = join(authDir, 'web-server.log')
  delete process.env[RESPAWN_ACTIVE_LOG_ENV]
  stopRuntimeProcessMock.fn.mockClear()
})

afterEach(() => {
  delete process.env.DSH_WEB_AUTH_FILE
  if (savedPidFile === undefined) delete process.env.DSH_WEB_PID_FILE
  else process.env.DSH_WEB_PID_FILE = savedPidFile
  if (savedMetaFile === undefined) delete process.env.DSH_WEB_META_FILE
  else process.env.DSH_WEB_META_FILE = savedMetaFile
  if (savedLogFile === undefined) delete process.env.DSH_WEB_LOG_FILE
  else process.env.DSH_WEB_LOG_FILE = savedLogFile
  if (savedActiveLogFile === undefined) delete process.env[RESPAWN_ACTIVE_LOG_ENV]
  else process.env[RESPAWN_ACTIVE_LOG_ENV] = savedActiveLogFile
  rmSync(authDir, { recursive: true, force: true })
  for (const root of bootRoots.splice(0)) rmSync(root, { recursive: true, force: true })
  for (const child of fakeDshChildren.splice(0)) {
    try { child.kill('SIGKILL') } catch {}
  }
})

/** Spawn a live process whose cmdline looks like a dsh process. */
function spawnFakeDshProcess(): number {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'dsh'], { stdio: 'ignore' })
  fakeDshChildren.push(child)
  const pid = child.pid
  if (pid === undefined) throw new Error('failed to spawn fake dsh process')
  if (process.platform !== 'linux') return pid
  const deadline = Date.now() + 2000
  while (Date.now() < deadline) {
    try {
      if (readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('dsh')) return pid
    } catch {
      // /proc entry not ready yet
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
  }
  throw new Error('fake dsh process did not expose its cmdline')
}

/**
 * A profile-root-shaped fixture whose boot-path webserver declares the
 * 0.2.1-line `tls` member, so the capability probe reports true.
 */
function tlsCapableBootRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-web-startup-boot-'))
  bootRoots.push(root)
  const pkg = join(root, 'node_modules', '@deepseek-ai', 'dsh-host-webserver')
  mkdirSync(pkg, { recursive: true })
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-host-webserver', version: '0.0.0', main: 'index.js' }))
  writeFileSync(join(pkg, 'index.js'), 'module.exports = { WebServer: { Config: { dict: { host: {}, tls: {} } } } }\n')
  return pathToFileURL(`${root}/`).href
}

/**
 * The pre-0.2.1 shape: a webserver whose Config declares no `tls` member, so
 * the capability probe reports false. Needed because the installed package is
 * itself the 0.2.1 line — an incapable harness can no longer be expressed by
 * omitting the base URL.
 */
function tlsIncapableBootRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-web-startup-boot-'))
  bootRoots.push(root)
  const pkg = join(root, 'node_modules', '@deepseek-ai', 'dsh-host-webserver')
  mkdirSync(pkg, { recursive: true })
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-host-webserver', version: '0.0.0', main: 'index.js' }))
  writeFileSync(join(pkg, 'index.js'), 'module.exports = { WebServer: { Config: { dict: { host: {} } } } }\n')
  return pathToFileURL(`${root}/`).href
}

function makeFakeContext(baseUrl?: string) {
  const provided = new Map<string, unknown>()
  const exitCodes: number[] = []
  const ctx = {
    provide: (key: string, value: unknown) => { provided.set(key, value) },
    get: (key: string) => provided.get(key),
    provided,
    exitCodes,
    ...baseUrl !== undefined && { baseUrl },
  } as unknown as Context & { provided: Map<string, unknown>; exitCodes: number[] }
  return ctx
}

function runStartup(ctx: ReturnType<typeof makeFakeContext>, args: string[], stderrLines?: string[]) {
  const originalGet = ctx.get.bind(ctx)
  ;(ctx as unknown as { get: (key: string) => unknown }).get = (key: string) => {
    if (key === 'cmdlineArgs') return { get: () => args }
    if (key === 'appExit') return (code: number) => { ctx.exitCodes.push(code) }
    return originalGet(key)
  }
  // program.error prints through the cmdline output before routing the
  // CommanderError to appExit; keep the expected usage-error chatter out of
  // the test log unless a test asks to capture it.
  const stderr = process.stderr.write.bind(process.stderr)
  process.stderr.write = ((chunk: string | Uint8Array) => {
    if (stderrLines !== undefined) {
      stderrLines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))
    }
    return true
  }) as typeof process.stderr.write
  try {
    apply(ctx)
  } catch (error) {
    return { error }
  } finally {
    process.stderr.write = stderr
  }
  return {}
}

/** Run the full `auth-reset` subcommand through commander and wait for its action. */
async function runAuthResetCli(args: string[]): Promise<ReturnType<typeof makeFakeContext>> {
  const ctx = makeFakeContext()
  const originalGet = ctx.get.bind(ctx)
  ;(ctx as unknown as { get: (key: string) => unknown }).get = (key: string) => {
    if (key === 'cmdlineArgs') return { get: () => args }
    if (key === 'appExit') return (code: number) => { ctx.exitCodes.push(code) }
    return originalGet(key)
  }
  const stdout = process.stdout.write.bind(process.stdout)
  const stderr = process.stderr.write.bind(process.stderr)
  process.stdout.write = () => true
  process.stderr.write = () => true
  try {
    apply(ctx)
    await new Promise((resolve) => setImmediate(resolve))
  } finally {
    process.stdout.write = stdout
    process.stderr.write = stderr
  }
  return ctx
}

/** Build a signed session cookie issued under the current secret. */
function sessionCookie(username: string, ttlSec = 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec
  const payload = JSON.stringify({ u: username, e: exp })
  const sig = signSession(payload)
  if (sig === undefined) throw new Error('session signing unavailable')
  return `${Buffer.from(payload, 'utf8').toString('base64url')}.${sig}`
}

describe('remote web-startup', () => {
  it('accepts --host 0.0.0.0 and provides webStartup with the LAN trust list', () => {
    const ctx = makeFakeContext()
    const result = runStartup(ctx, ['--host', '0.0.0.0', '--port', '8080'])
    expect(result.error).toBeUndefined()
    const values = ctx.get(WEB_STARTUP_SERVICE) as WebStartupValues | undefined
    // The 0.0.0.0 bind serves every IPv4 interface address, so those are
    // trusted — mirroring the stock resolveLanTrust of the 0.2.0 line.
    expect(values).toEqual({ host: '0.0.0.0', port: 8080, trustedHosts: ['10.0.0.5'], openBrowser: true })
  })

  it('keeps trusted-host parsing', () => {
    const ctx = makeFakeContext()
    runStartup(ctx, ['--host', '127.0.0.1', '--trusted-host', 'lab.internal', '10.0.0.8'])
    const values = ctx.get(WEB_STARTUP_SERVICE) as WebStartupValues | undefined
    expect(values).toEqual({
      host: '127.0.0.1',
      trustedHosts: ['lab.internal', '10.0.0.8'],
      openBrowser: true,
    })
  })

  it('accepts --no-open and flips openBrowser to false', () => {
    const ctx = makeFakeContext()
    const result = runStartup(ctx, ['--host', '0.0.0.0', '--no-open'])
    expect(result.error).toBeUndefined()
    const values = ctx.get(WEB_STARTUP_SERVICE) as WebStartupValues | undefined
    expect(values).toEqual({ host: '0.0.0.0', trustedHosts: ['10.0.0.5'], openBrowser: false })
  })

  it('does not provide webStartup when the auth-reset subcommand is invoked', async () => {
    const ctx = await runAuthResetCli(['auth-reset', '--password', 'supersecret2'])
    expect(ctx.get(WEB_STARTUP_SERVICE)).toBeUndefined()
  })

  it('accepts --host :: and normalizes the bracketed form', () => {
    const ctx = makeFakeContext()
    expect(runStartup(ctx, ['--host', '::', '--port', '8080']).error).toBeUndefined()
    const values = ctx.get(WEB_STARTUP_SERVICE) as WebStartupValues | undefined
    expect(values?.host).toBe('::')

    const bracketed = makeFakeContext()
    expect(runStartup(bracketed, ['--host', '[::1]']).error).toBeUndefined()
    expect((bracketed.get(WEB_STARTUP_SERVICE) as WebStartupValues | undefined)?.host).toBe('::1')

    // non-canonical spellings reach the webserver config canonically
    const expanded = makeFakeContext()
    expect(runStartup(expanded, ['--host', 'fd00:0:0:0:0:0:0:1']).error).toBeUndefined()
    expect((expanded.get(WEB_STARTUP_SERVICE) as WebStartupValues | undefined)?.host).toBe('fd00::1')
  })

  it('enriches trustedHosts with the bind-derived LAN authorities', () => {
    const ctx = makeFakeContext()
    runStartup(ctx, ['--host', '::', '--trusted-host', 'lab.internal'])
    const values = ctx.get(WEB_STARTUP_SERVICE) as WebStartupValues | undefined
    // Explicit --trusted-host values in argument order, then the dual-stack
    // surface of `::`: both interface families, IPv6 bracketed canonically
    // (the form the fence's load-time authority assert demands).
    expect(values?.trustedHosts).toEqual(['lab.internal', '[fd00::1]', '[fe80::1234]', '10.0.0.5'])
  })

  it('trusts exactly the bound address for a concrete IPv4 host', () => {
    const ctx = makeFakeContext()
    expect(runStartup(ctx, ['--host', '192.168.1.5']).error).toBeUndefined()
    const values = ctx.get(WEB_STARTUP_SERVICE) as WebStartupValues | undefined
    // The 0.2.0-line fence has no bind-address auto-trust, so the entry is
    // load-bearing there; on the 0.2.1 fence it is a harmless duplicate.
    expect(values).toEqual({ host: '192.168.1.5', trustedHosts: ['192.168.1.5'], openBrowser: true })
  })

  it('passes --public-url and --tls-cert/--tls-key through on a TLS-capable harness', () => {
    const urlCtx = makeFakeContext(tlsCapableBootRoot())
    expect(runStartup(urlCtx, ['--host', '127.0.0.1', '--public-url', 'https://app.example/ui/']).error).toBeUndefined()
    expect(urlCtx.exitCodes).toEqual([])
    expect((urlCtx.get(WEB_STARTUP_SERVICE) as WebStartupValues | undefined)?.publicUrl).toBe('https://app.example/ui/')

    const tlsCtx = makeFakeContext(tlsCapableBootRoot())
    expect(runStartup(tlsCtx, ['--host', '127.0.0.1', '--tls-cert', '/tmp/chain.pem', '--tls-key', '/tmp/key.pem']).error).toBeUndefined()
    expect(tlsCtx.exitCodes).toEqual([])
    expect((tlsCtx.get(WEB_STARTUP_SERVICE) as WebStartupValues | undefined)?.tls).toEqual({
      certFile: '/tmp/chain.pem',
      keyFile: '/tmp/key.pem',
    })
  })

  it('rejects a lone --tls-cert/--tls-key with the pairing error', () => {
    const ctx = makeFakeContext(tlsCapableBootRoot())
    const result = runStartup(ctx, ['--host', '127.0.0.1', '--tls-cert', '/tmp/chain.pem'])
    expect(result.error).toBeUndefined()
    expect(ctx.exitCodes).toEqual([1])
    expect(ctx.get(WEB_STARTUP_SERVICE)).toBeUndefined()
  })

  it('rejects TLS / --public-url on a harness without those capabilities', () => {
    // A harness whose webserver Config has no `tls` member: the probe must
    // fail the flags loudly instead of letting the rows ignore them. dsh 0.2.3
    // splits the module tree, so the probe now inspects every reachable
    // instance and the installed package (the 0.2.1 line) would answer true —
    // the incapable shape is therefore injected, not inferred from the
    // installed version.
    __setWebServerCandidatesForTests([{ Config: { dict: { host: {} } } }])
    try {
      const tlsCtx = makeFakeContext()
      runStartup(tlsCtx, ['--host', '127.0.0.1', '--tls-cert', '/tmp/chain.pem', '--tls-key', '/tmp/key.pem'])
      expect(tlsCtx.exitCodes).toEqual([1])
      expect(tlsCtx.get(WEB_STARTUP_SERVICE)).toBeUndefined()

      const urlCtx = makeFakeContext()
      runStartup(urlCtx, ['--host', '127.0.0.1', '--public-url', 'https://app.example/'])
      expect(urlCtx.exitCodes).toEqual([1])
      expect(urlCtx.get(WEB_STARTUP_SERVICE)).toBeUndefined()
    } finally {
      __setWebServerCandidatesForTests(undefined)
    }
  })

  it('rejects a malformed --public-url before the capability gate', () => {
    // TLS-capable harness, so exit 1 can only come from the URL validator.
    const ctx = makeFakeContext(tlsCapableBootRoot())
    runStartup(ctx, ['--host', '127.0.0.1', '--public-url', 'app.example'])
    expect(ctx.exitCodes).toEqual([1])
    expect(ctx.get(WEB_STARTUP_SERVICE)).toBeUndefined()
  })

  it('reports a live instance on the same bind instead of the raw EADDRINUSE error', () => {
    const alivePid = spawnFakeDshProcess()
    const startedAt = new Date().toISOString()
    writeRuntimeState({
      pid: alivePid,
      host: '0.0.0.0',
      port: 3080,
      protocol: 'http:',
      startedAt,
    })
    const ctx = makeFakeContext()
    const stderr: string[] = []
    const result = runStartup(ctx, ['--host', '0.0.0.0'], stderr)
    expect(result.error).toBeUndefined()
    expect(ctx.exitCodes).toEqual([1])
    expect(ctx.get(WEB_STARTUP_SERVICE)).toBeUndefined()
    const text = stderr.join('')
    expect(text).toContain(`PID ${alivePid}`)
    expect(text).toContain('http://0.0.0.0:3080')
    expect(text).toContain(`启动于 ${startedAt}`)
    expect(text).toContain('dsh web stop')
    expect(text).toContain('dsh web status')
  })

  it('formats a bracketed legacy IPv6 host once in the hint', () => {
    const alivePid = spawnFakeDshProcess()
    writeRuntimeState({
      pid: alivePid,
      host: '[::1]',
      port: 3080,
      startedAt: new Date().toISOString(),
    })
    const ctx = makeFakeContext()
    const stderr: string[] = []
    runStartup(ctx, ['--host', '::1'], stderr)
    expect(ctx.exitCodes).toEqual([1])
    const text = stderr.join('')
    expect(text).toContain('http://[::1]:3080')
    expect(text).not.toContain('[[::1]]')
  })

  it('treats the default 127.0.0.1:3080 bind as conflicting with a wildcard instance', () => {
    writeRuntimeState({
      pid: spawnFakeDshProcess(),
      host: '0.0.0.0',
      port: 3080,
      startedAt: new Date().toISOString(),
    })
    const ctx = makeFakeContext()
    const result = runStartup(ctx, [])
    expect(result.error).toBeUndefined()
    expect(ctx.exitCodes).toEqual([1])
    expect(ctx.get(WEB_STARTUP_SERVICE)).toBeUndefined()
  })

  it('allows startup on another port, another concrete host, or an OS-assigned port', () => {
    writeRuntimeState({
      pid: spawnFakeDshProcess(),
      host: '127.0.0.1',
      port: 3080,
      startedAt: new Date().toISOString(),
    })

    const otherPort = makeFakeContext()
    expect(runStartup(otherPort, ['--host', '127.0.0.1', '--port', '8080']).error).toBeUndefined()
    expect(otherPort.exitCodes).toEqual([])
    expect(otherPort.get(WEB_STARTUP_SERVICE)).toBeDefined()

    const otherHost = makeFakeContext()
    expect(runStartup(otherHost, ['--host', '192.168.1.5']).error).toBeUndefined()
    expect(otherHost.exitCodes).toEqual([])
    expect(otherHost.get(WEB_STARTUP_SERVICE)).toBeDefined()

    const randomPort = makeFakeContext()
    expect(runStartup(randomPort, ['--host', '127.0.0.1', '--port', '0']).error).toBeUndefined()
    expect(randomPort.exitCodes).toEqual([])
    expect(randomPort.get(WEB_STARTUP_SERVICE)).toBeDefined()
  })

  it('ignores a stale runtime record whose process is gone', () => {
    const deadPid = spawnSync(process.execPath, ['-e', '']).pid
    expect(deadPid).toBeTypeOf('number')
    writeRuntimeState({
      pid: deadPid!,
      host: '127.0.0.1',
      port: 3080,
      startedAt: '2026-12-25T07:00:00.000Z',
    })
    const ctx = makeFakeContext()
    expect(runStartup(ctx, ['--host', '127.0.0.1']).error).toBeUndefined()
    expect(ctx.exitCodes).toEqual([])
    expect(ctx.get(WEB_STARTUP_SERVICE)).toBeDefined()
  })

  it('ignores a live dsh-like PID whose process started after the recorded startedAt (PID reuse)', () => {
    if (process.platform !== 'linux') return
    writeRuntimeState({
      pid: spawnFakeDshProcess(),
      host: '127.0.0.1',
      port: 3080,
      startedAt: new Date(Date.now() - 3_600_000).toISOString(),
    })
    const ctx = makeFakeContext()
    expect(runStartup(ctx, ['--host', '127.0.0.1']).error).toBeUndefined()
    expect(ctx.exitCodes).toEqual([])
    expect(ctx.get(WEB_STARTUP_SERVICE)).toBeDefined()
  })

  it('ignores a live PID that does not belong to a dsh process (PID reuse)', () => {
    if (process.platform !== 'linux') return
    // The test runner's parent is alive but its cmdline is not dsh.
    writeRuntimeState({
      pid: process.ppid,
      host: '127.0.0.1',
      port: 3080,
      startedAt: '2026-12-25T07:00:00.000Z',
    })
    const ctx = makeFakeContext()
    expect(runStartup(ctx, ['--host', '127.0.0.1']).error).toBeUndefined()
    expect(ctx.exitCodes).toEqual([])
    expect(ctx.get(WEB_STARTUP_SERVICE)).toBeDefined()
  })
})

describe('runAuthReset', () => {
  it('replaces the password and keeps the username', async () => {
    registerCredentials('admin', 'supersecret1')
    expect(validateCredentials('admin', 'supersecret1')).toBe(true)

    await runAuthReset({ password: 'supersecret2' })

    expect(validateCredentials('admin', 'supersecret2')).toBe(true)
    expect(validateCredentials('admin', 'supersecret1')).toBe(false)
  })

  it('rotates the session secret, invalidating previously issued cookies', async () => {
    registerCredentials('admin', 'supersecret1')
    const oldCookie = sessionCookie('admin')
    const oldPayload = oldCookie.slice(0, oldCookie.indexOf('.'))
    const oldSig = oldCookie.slice(oldCookie.indexOf('.') + 1)

    await runAuthReset({ password: 'supersecret2' })

    expect(verifySession(oldPayload, oldSig)).toBe(false)
  })

  it('throws when no credentials exist yet', async () => {
    await expect(runAuthReset({ password: 'supersecret2' })).rejects.toThrow('尚未注册管理员账号')
  })

  it('rejects a password below the minimum length', async () => {
    registerCredentials('admin', 'supersecret1')
    await expect(runAuthReset({ password: 'short' })).rejects.toThrow('密码至少')
  })

  it('replaces only the username when --username is given without --password', async () => {
    registerCredentials('admin', 'supersecret1')
    const oldCookie = sessionCookie('admin')
    const oldPayload = oldCookie.slice(0, oldCookie.indexOf('.'))
    const oldSig = oldCookie.slice(oldCookie.indexOf('.') + 1)

    await runAuthReset({ username: 'alice' })

    expect(getUsername()).toBe('alice')
    // The password is untouched
    expect(validateCredentials('alice', 'supersecret1')).toBe(true)
    // The secret rotated, so previously issued cookies are invalid
    expect(verifySession(oldPayload, oldSig)).toBe(false)
  })

  it('replaces both username and password together', async () => {
    registerCredentials('admin', 'supersecret1')
    await runAuthReset({ username: 'alice', password: 'supersecret2' })
    expect(getUsername()).toBe('alice')
    expect(validateCredentials('alice', 'supersecret2')).toBe(true)
    expect(validateCredentials('alice', 'supersecret1')).toBe(false)
  })

  it('normalizes control characters out of --username', async () => {
    registerCredentials('admin', 'supersecret1')
    await runAuthReset({ username: 'draguide\u007F' })
    expect(getUsername()).toBe('draguide')
  })

  it('rejects a username that strips to empty', async () => {
    registerCredentials('admin', 'supersecret1')
    await expect(runAuthReset({ username: '\u0001\u007F' })).rejects.toThrow('用户名不能为空')
    expect(getUsername()).toBe('admin')
  })
})

describe('dsh --profile web auth-reset (commander integration)', () => {
  it('resets the password and exits 0', async () => {
    registerCredentials('admin', 'supersecret1')
    const ctx = await runAuthResetCli(['auth-reset', '--password', 'supersecret2'])
    expect(ctx.exitCodes).toEqual([0])
    expect(validateCredentials('admin', 'supersecret2')).toBe(true)
    expect(validateCredentials('admin', 'supersecret1')).toBe(false)
  })

  it('exits 1 with an error message on failure', async () => {
    const ctx = await runAuthResetCli(['auth-reset', '--password', 'supersecret2'])
    expect(ctx.exitCodes).toEqual([1])
  })

  it('changes the username and exits 0', async () => {
    registerCredentials('admin', 'supersecret1')
    const ctx = await runAuthResetCli(['auth-reset', '--username', 'alice'])
    expect(ctx.exitCodes).toEqual([0])
    expect(getUsername()).toBe('alice')
    expect(validateCredentials('alice', 'supersecret1')).toBe(true)
  })
})

describe('dsh --profile web status / stop (commander integration)', () => {
  async function runSubcommandCli(args: string[]) {
    const ctx = makeFakeContext()
    const originalGet = ctx.get.bind(ctx)
    ;(ctx as unknown as { get: (key: string) => unknown }).get = (key: string) => {
      if (key === 'cmdlineArgs') return { get: () => args }
      if (key === 'appExit') return (code: number) => { ctx.exitCodes.push(code) }
      return originalGet(key)
    }
    const logs: string[] = []
    const errors: string[] = []
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
      logs.push(parts.map(String).join(' '))
    })
    const errSpy = vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errors.push(parts.map(String).join(' '))
    })
    try {
      apply(ctx)
      await new Promise((resolve) => setImmediate(resolve))
    } finally {
      logSpy.mockRestore()
      errSpy.mockRestore()
    }
    return { ctx, logs, errors }
  }

  it('status exits 1 when not running and does not provide webStartup', async () => {
    const { ctx, logs } = await runSubcommandCli(['status'])
    expect(ctx.exitCodes).toEqual([1])
    expect(ctx.get(WEB_STARTUP_SERVICE)).toBeUndefined()
    expect(logs.join('\n')).toContain('未在运行')
  })

  it('status exits 0 when running and outputs valid JSON with --json', async () => {
    writeRuntimeState({
      pid: process.pid,
      host: '127.0.0.1',
      port: 3080,
      protocol: 'http:',
      startedAt: '2026-12-25T07:00:00.000Z',
    })

    const textRun = await runSubcommandCli(['status'])
    expect(textRun.ctx.exitCodes).toEqual([0])
    expect(textRun.ctx.get(WEB_STARTUP_SERVICE)).toBeUndefined()
    expect(textRun.logs.join('\n')).toContain(String(process.pid))
    expect(textRun.logs.join('\n')).toContain('http://127.0.0.1:3080')

    const jsonRun = await runSubcommandCli(['status', '--json'])
    expect(jsonRun.ctx.exitCodes).toEqual([0])
    expect(jsonRun.ctx.get(WEB_STARTUP_SERVICE)).toBeUndefined()
    const parsed = JSON.parse(jsonRun.logs.join('\n')) as Record<string, unknown>
    expect(parsed).toMatchObject({
      running: true,
      stale: false,
      pid: process.pid,
      host: '127.0.0.1',
      port: 3080,
      protocol: 'http:',
    })
  })

  it('stop exits 0 when not running and does not provide webStartup', async () => {
    const { ctx, logs } = await runSubcommandCli(['stop'])
    expect(ctx.exitCodes).toEqual([0])
    expect(ctx.get(WEB_STARTUP_SERVICE)).toBeUndefined()
    expect(logs.join('\n')).toContain('未在运行')
    expect(stopRuntimeProcessMock.fn).toHaveBeenCalledWith({ force: false })
  })

  it('stop cleans stale PID files, exits 0, and forwards --force', async () => {
    writeRuntimeState({
      pid: 999_999_998,
      host: '127.0.0.1',
      port: 3080,
      startedAt: '2026-12-25T07:00:00.000Z',
    })

    const { ctx, logs } = await runSubcommandCli(['stop', '--force'])
    expect(ctx.exitCodes).toEqual([0])
    expect(ctx.get(WEB_STARTUP_SERVICE)).toBeUndefined()
    expect(stopRuntimeProcessMock.fn).toHaveBeenCalledWith({ force: true })
    expect(logs.join('\n')).toContain('已清理残留 PID 文件')

    expect(existsSync(resolvePidFile(process.env))).toBe(false)
    expect(existsSync(resolveMetaFile(process.env))).toBe(false)
  })

  it('stop exits 1 and prints error message when stopRuntimeProcess fails', async () => {
    stopRuntimeProcessMock.fn.mockResolvedValueOnce({
      ok: false,
      stopped: false,
      cleanedStale: false,
      pid: 22222,
      reason: 'pid_mismatch',
      message: '拒绝停止进程 22222：它看起来不是 dsh 进程。',
    })

    const mismatchRun = await runSubcommandCli(['stop'])
    expect(mismatchRun.ctx.exitCodes).toEqual([1])
    expect(mismatchRun.ctx.get(WEB_STARTUP_SERVICE)).toBeUndefined()
    expect(stopRuntimeProcessMock.fn).toHaveBeenCalledWith({ force: false })
    expect(mismatchRun.errors.join('\n')).toContain('拒绝停止进程 22222')

    stopRuntimeProcessMock.fn.mockResolvedValueOnce({
      ok: false,
      stopped: false,
      cleanedStale: false,
      pid: 33333,
      reason: 'timeout',
      message: '已发送 SIGTERM，但进程 33333 在 8 秒内未退出。',
    })

    const timeoutRun = await runSubcommandCli(['stop'])
    expect(timeoutRun.ctx.exitCodes).toEqual([1])
    expect(timeoutRun.errors.join('\n')).toContain('在 8 秒内未退出')
  })
})
