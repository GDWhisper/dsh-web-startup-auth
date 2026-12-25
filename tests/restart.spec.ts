import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { spawn, type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { apply, internals as authInternals } from '../src/auth.ts'
import {
  registerCredentials,
  setRequireLoopbackLogin,
  signSession,
} from '../src/credential-store.ts'
import {
  buildRestartArgs,
  createRestartController,
  DEFAULT_RESTART_EXIT_CODE,
  isSameOriginRequest,
  resolveRestartConfig,
  RESPAWN_HELPER_SCRIPT,
  RESTART_STATUS_PATH,
  RESTART_TRIGGER_PATH,
  type RespawnHelperHandle,
  type RespawnHelperOptions,
} from '../src/restart.ts'
import {
  isConfirmedWebAuthUnauthorized,
  shouldReloadAfterPoll,
  type RestartStatusBody,
} from '../src/client/restart-card.tsx'
import type { WebStartupValues } from '../src/startup.ts'

// ── helpers ──────────────────────────────────────────────────────────────────

interface CapturedResponse {
  statusCode: number
  headers: Record<string, string | string[]>
  body: string
}

function createMockResponse(): { res: ServerResponse; captured: CapturedResponse; emitter: EventEmitter } {
  const emitter = new EventEmitter()
  const captured: CapturedResponse = { statusCode: 0, headers: {}, body: '' }
  const res = Object.assign(emitter, {
    writeHead(code: number, headers?: Record<string, string | string[]>) {
      captured.statusCode = code
      if (headers !== undefined) {
        for (const [key, value] of Object.entries(headers)) {
          captured.headers[key.toLowerCase()] = value
        }
      }
      return res
    },
    end(body?: string | Buffer) {
      if (body !== undefined) captured.body = typeof body === 'string' ? body : body.toString('utf8')
      emitter.emit('finish')
      emitter.emit('close')
      return res
    },
    getHeader(name: string) {
      return captured.headers[name.toLowerCase()]
    },
    setHeader(name: string, value: string | string[]) {
      captured.headers[name.toLowerCase()] = value
    },
  })
  return { res: res as unknown as ServerResponse, captured, emitter }
}

/** Response double that never emits `finish` or `close`, to exercise the fallback timer. */
function createSilentMockResponse(): { res: ServerResponse; captured: CapturedResponse } {
  const captured: CapturedResponse = { statusCode: 0, headers: {}, body: '' }
  const res = {
    writeHead(code: number, headers?: Record<string, string | string[]>) {
      captured.statusCode = code
      if (headers !== undefined) {
        for (const [key, value] of Object.entries(headers)) {
          captured.headers[key.toLowerCase()] = value
        }
      }
      return res
    },
    end(body?: string | Buffer) {
      if (body !== undefined) captured.body = typeof body === 'string' ? body : body.toString('utf8')
      return res
    },
  }
  return { res: res as unknown as ServerResponse, captured }
}

function mockRequest(opts: {
  method?: string
  url?: string
  headers?: Record<string, string | string[] | undefined>
  ip?: string
} = {}): IncomingMessage {
  const headers: Record<string, string | string[] | undefined> = {}
  if (opts.headers !== undefined) {
    for (const [key, value] of Object.entries(opts.headers)) {
      if (value !== undefined) headers[key.toLowerCase()] = value
    }
  }
  return {
    method: opts.method ?? 'GET',
    url: opts.url ?? '/',
    headers,
    socket: { remoteAddress: opts.ip ?? '127.0.0.1' },
  } as unknown as IncomingMessage
}

function parseJson(body: string): Record<string, unknown> {
  return JSON.parse(body) as Record<string, unknown>
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function waitForExit(child: ChildProcess): Promise<number | null> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(child.exitCode)
  }
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => resolve(code))
  })
}

async function waitForFile(path: string, timeoutMs = 4_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (existsSync(path)) return
    await sleep(25)
  }
  throw new Error(`Timed out waiting for marker file: ${path}`)
}

function createMockHelper(overrides: Partial<RespawnHelperHandle> = {}): RespawnHelperHandle {
  return {
    exitedEarly: () => false,
    cancel: vi.fn(),
    detach: vi.fn(),
    ...overrides,
  }
}

function webStartupValues(overrides: Partial<WebStartupValues> = {}): WebStartupValues {
  return {
    port: 3080,
    trustedHosts: [],
    ...overrides,
  } as WebStartupValues
}

function sessionCookie(username: string, ttlSec = 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec
  const payload = JSON.stringify({ u: username, e: exp })
  const sig = signSession(payload)
  if (sig === undefined) throw new Error('session signing unavailable')
  return `dsh_sid=${Buffer.from(payload, 'utf8').toString('base64url')}.${sig}`
}

function fakeAuthContext(opts: {
  bindHost: string
  appExit?: (code: number) => void
  webStartup?: WebStartupValues
}) {
  const routes: WebRoute[] = []
  const webServer = {
    host: opts.bindHost,
    port: opts.webStartup?.port ?? 3080,
    exact: new Map<string, WebRoute>(),
    prefixes: new Map<string, WebRoute>(),
    upgrades: new Map(),
    fallback: undefined,
    register: (route: WebRoute) => {
      routes.push(route)
      const table = route.kind === 'exact' ? webServer.exact : webServer.prefixes
      table.set(route.path, route)
      return () => {}
    },
    registerUpgrade: () => () => {},
    registerFallback: () => () => {},
    tapIndex: () => {},
  }
  const ctx = {
    get: (key: string) => {
      if (key === 'webStartup') return opts.webStartup ?? webStartupValues()
      if (key === 'appExit') return opts.appExit
      return undefined
    },
    provide: () => {},
    effect: (fn: () => void) => { fn() },
    on: () => () => {},
    webServer,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  } as unknown as Context
  apply(ctx, {})
  return { routes, webServer }
}

function findRoute(routes: WebRoute[], path: string): WebRoute {
  const route = routes.find((r) => r.path === path)
  if (route === undefined) throw new Error(`route not found: ${path}`)
  return route
}

// ── resolveRestartConfig ─────────────────────────────────────────────────────

describe('resolveRestartConfig', () => {
  it('defaults to self-respawn with no exitCode when env is empty', () => {
    const config = resolveRestartConfig({})
    expect(config).toEqual({
      mode: 'self-respawn',
      invalidExitCode: false,
    })
    expect(config.exitCode).toBeUndefined()
  })

  it('resolves exit mode with default exit code 75', () => {
    expect(resolveRestartConfig({ DSH_WEB_RESTART_MODE: 'exit' })).toEqual({
      mode: 'exit',
      exitCode: DEFAULT_RESTART_EXIT_CODE,
      invalidExitCode: false,
    })
    expect(resolveRestartConfig({ DSH_WEB_RESTART_MODE: 'supervisor' })).toEqual({
      mode: 'exit',
      exitCode: 75,
      invalidExitCode: false,
    })
  })

  it('normalizes self-respawn aliases case-insensitively and trims whitespace', () => {
    for (const value of ['self', 'respawn', 'self-respawn', '  SELF  ', 'Respawn']) {
      expect(resolveRestartConfig({ DSH_WEB_RESTART_MODE: value })).toEqual({
        mode: 'self-respawn',
        invalidExitCode: false,
      })
    }
  })

  it('infers exit mode when only DSH_WEB_RESTART_EXIT_CODE is set', () => {
    expect(resolveRestartConfig({ DSH_WEB_RESTART_EXIT_CODE: '42' })).toEqual({
      mode: 'exit',
      exitCode: 42,
      invalidExitCode: false,
    })
  })

  it('accepts boundary exit codes 0 and 255 in exit mode', () => {
    expect(resolveRestartConfig({ DSH_WEB_RESTART_MODE: 'exit', DSH_WEB_RESTART_EXIT_CODE: '0' })).toEqual({
      mode: 'exit',
      exitCode: 0,
      invalidExitCode: false,
    })
    expect(resolveRestartConfig({ DSH_WEB_RESTART_MODE: 'exit', DSH_WEB_RESTART_EXIT_CODE: '255' })).toEqual({
      mode: 'exit',
      exitCode: 255,
      invalidExitCode: false,
    })
  })

  it('marks out-of-range and non-integer exit codes as invalid', () => {
    for (const raw of ['-1', '256', 'abc', '75.5']) {
      expect(resolveRestartConfig({ DSH_WEB_RESTART_MODE: 'exit', DSH_WEB_RESTART_EXIT_CODE: raw })).toEqual({
        mode: 'exit',
        invalidExitCode: true,
      })
      expect(resolveRestartConfig({ DSH_WEB_RESTART_EXIT_CODE: raw })).toEqual({
        mode: 'exit',
        invalidExitCode: true,
      })
    }
  })

  it('falls back to self-respawn for unknown mode values', () => {
    expect(resolveRestartConfig({ DSH_WEB_RESTART_MODE: 'mystery-mode' })).toEqual({
      mode: 'self-respawn',
      invalidExitCode: false,
    })
  })
})

// ── buildRestartArgs ─────────────────────────────────────────────────────────

describe('buildRestartArgs', () => {
  it('appends --no-open without mutating the input array', () => {
    const raw = ['web', '--port', '3080']
    const result = buildRestartArgs(raw)
    expect(result).toEqual(['web', '--port', '3080', '--no-open'])
    expect(raw).toEqual(['web', '--port', '3080'])
  })

  it('does not duplicate --no-open when already present before --', () => {
    const raw = ['web', '--no-open', '--port', '3080']
    const result = buildRestartArgs(raw)
    expect(result).toEqual(['web', '--no-open', '--port', '3080'])
    expect(result).not.toBe(raw)
  })

  it('inserts --no-open before -- even when --no-open appears after --', () => {
    expect(buildRestartArgs(['web', '--port', '3080', '--', '--foo'])).toEqual([
      'web', '--port', '3080', '--no-open', '--', '--foo',
    ])
    expect(buildRestartArgs(['web', '--', '--no-open'])).toEqual([
      'web', '--no-open', '--', '--no-open',
    ])
  })
})

// ── isSameOriginRequest ──────────────────────────────────────────────────────

describe('isSameOriginRequest', () => {
  it('allows requests with neither Origin nor Sec-Fetch-Site', () => {
    expect(isSameOriginRequest(mockRequest({ headers: { host: '127.0.0.1:3080' } }))).toBe(true)
  })

  it('checks Sec-Fetch-Site strictly', () => {
    expect(isSameOriginRequest(mockRequest({ headers: { 'sec-fetch-site': 'same-origin' } }))).toBe(true)
    expect(isSameOriginRequest(mockRequest({ headers: { 'sec-fetch-site': 'none' } }))).toBe(true)
    expect(isSameOriginRequest(mockRequest({ headers: { 'sec-fetch-site': ' SAME-ORIGIN ' } }))).toBe(true)
    expect(isSameOriginRequest(mockRequest({ headers: { 'sec-fetch-site': 'cross-site' } }))).toBe(false)
    expect(isSameOriginRequest(mockRequest({ headers: { 'sec-fetch-site': 'same-site' } }))).toBe(false)
    expect(isSameOriginRequest(mockRequest({ headers: { 'sec-fetch-site': ['same-origin', 'cross-site'] } }))).toBe(false)
  })

  it('matches Origin host against Host header case-insensitively and rejects invalid/non-http(s) origins', () => {
    expect(isSameOriginRequest(mockRequest({
      headers: { host: 'Example.COM:3080', origin: 'http://example.com:3080' },
    }))).toBe(true)
    expect(isSameOriginRequest(mockRequest({
      headers: { host: '127.0.0.1:3080', origin: 'http://evil.example:3080' },
    }))).toBe(false)
    expect(isSameOriginRequest(mockRequest({
      headers: { host: '127.0.0.1:3080', origin: 'not-a-url' },
    }))).toBe(false)
    expect(isSameOriginRequest(mockRequest({
      headers: { host: '127.0.0.1:3080', origin: 'null' },
    }))).toBe(false)
    expect(isSameOriginRequest(mockRequest({
      headers: { host: '127.0.0.1:3080', origin: 'ftp://127.0.0.1:3080' },
    }))).toBe(false)
    expect(isSameOriginRequest(mockRequest({
      headers: { host: '127.0.0.1:3080', origin: ['http://127.0.0.1:3080'] },
    }))).toBe(false)
  })

  it('requires both protocol and host to match publicUrl when Host differs', () => {
    expect(isSameOriginRequest(
      mockRequest({ headers: { host: '127.0.0.1:3080', origin: 'https://dsh.example.com' } }),
      'https://dsh.example.com/app',
    )).toBe(true)
    expect(isSameOriginRequest(
      mockRequest({ headers: { host: '127.0.0.1:3080', origin: 'http://dsh.example.com' } }),
      'https://dsh.example.com',
    )).toBe(false)
    expect(isSameOriginRequest(
      mockRequest({ headers: { host: '127.0.0.1:3080', origin: 'https://other.example.com' } }),
      'https://dsh.example.com',
    )).toBe(false)
  })

  it('normalizes default ports for http and https when matching Host', () => {
    expect(isSameOriginRequest(mockRequest({
      headers: { host: 'example.com:443', origin: 'https://example.com' },
    }))).toBe(true)
    expect(isSameOriginRequest(mockRequest({
      headers: { host: 'example.com:80', origin: 'http://example.com' },
    }))).toBe(true)
  })

  it('rejects Host headers containing URL injection characters', () => {
    for (const host of ['example.com/evil', 'user@example.com', 'example.com?x=1']) {
      expect(isSameOriginRequest(mockRequest({
        headers: { host, origin: 'https://example.com' },
      }))).toBe(false)
    }
  })

  it('enforces https Origin when expectedProtocol is https while allowing TLS-terminating proxies', () => {
    expect(isSameOriginRequest(
      mockRequest({ headers: { host: 'example.com:8443', origin: 'http://example.com:8443' } }),
      undefined,
      'https:',
    )).toBe(false)
    expect(isSameOriginRequest(
      mockRequest({ headers: { host: 'example.com:8443', origin: 'https://example.com:8443' } }),
      undefined,
      'https:',
    )).toBe(true)
    // Behind a TLS-terminating reverse proxy, the local listener speaks http while browser Origin is https.
    expect(isSameOriginRequest(
      mockRequest({ headers: { host: 'example.com', origin: 'https://example.com' } }),
      undefined,
      'http:',
    )).toBe(true)
  })
})

// ── createRestartController ──────────────────────────────────────────────────

describe('createRestartController', () => {
  describe('getStatus precedence', () => {
    it('reports missing_app_exit before invalid_exit_code and random_port', () => {
      const controller = createRestartController({
        getAppExit: () => undefined,
        getWebStartup: () => webStartupValues({ port: 0 }),
        env: { DSH_WEB_RESTART_MODE: 'exit', DSH_WEB_RESTART_EXIT_CODE: 'abc' },
        bootId: 'boot-1',
      })
      expect(controller.getStatus()).toEqual({
        supported: false,
        mode: 'exit',
        reason: 'missing_app_exit',
        restarting: false,
        bootId: 'boot-1',
      })
    })

    it('reports invalid_exit_code in exit mode even on random port', () => {
      const controller = createRestartController({
        getAppExit: () => () => {},
        getWebStartup: () => webStartupValues({ port: 0 }),
        env: { DSH_WEB_RESTART_MODE: 'exit', DSH_WEB_RESTART_EXIT_CODE: '999' },
        bootId: 'boot-2',
      })
      expect(controller.getStatus()).toEqual({
        supported: false,
        mode: 'exit',
        reason: 'invalid_exit_code',
        restarting: false,
        bootId: 'boot-2',
      })
    })

    it('reports random_port in self-respawn mode when port is 0', () => {
      const controller = createRestartController({
        getAppExit: () => () => {},
        getWebStartup: () => webStartupValues({ port: 0 }),
        env: {},
        bootId: 'boot-3',
      })
      expect(controller.getStatus()).toEqual({
        supported: false,
        mode: 'self-respawn',
        reason: 'random_port',
        restarting: false,
        bootId: 'boot-3',
      })
    })

    it('stays supported in exit mode even when port is 0', () => {
      const controller = createRestartController({
        getAppExit: () => () => {},
        getWebStartup: () => webStartupValues({ port: 0 }),
        env: { DSH_WEB_RESTART_MODE: 'exit', DSH_WEB_RESTART_EXIT_CODE: '75' },
        bootId: 'boot-4',
      })
      expect(controller.getStatus()).toEqual({
        supported: true,
        mode: 'exit',
        exitCode: 75,
        restarting: false,
        bootId: 'boot-4',
      })
    })

    it('reports supported in self-respawn mode with a fixed port', () => {
      const controller = createRestartController({
        getAppExit: () => () => {},
        getWebStartup: () => webStartupValues({ port: 3080 }),
        env: {},
        bootId: 'boot-5',
      })
      expect(controller.getStatus()).toEqual({
        supported: true,
        mode: 'self-respawn',
        restarting: false,
        bootId: 'boot-5',
      })
    })
  })

  describe('handleStatus', () => {
    it('returns 405 for non-GET requests and 200 with no-store for GET', () => {
      const controller = createRestartController({
        getAppExit: () => () => {},
        getWebStartup: () => webStartupValues(),
        env: { DSH_WEB_RESTART_MODE: 'exit' },
        bootId: 'boot-status',
      })

      const post = createMockResponse()
      controller.handleStatus(mockRequest({ method: 'POST' }), post.res)
      expect(post.captured.statusCode).toBe(405)
      expect(post.captured.headers['cache-control']).toBe('no-store')
      expect(parseJson(post.captured.body)).toEqual({ error: 'method_not_allowed' })

      const get = createMockResponse()
      controller.handleStatus(mockRequest({ method: 'GET' }), get.res)
      expect(get.captured.statusCode).toBe(200)
      expect(get.captured.headers['cache-control']).toBe('no-store')
      expect(parseJson(get.captured.body)).toEqual({
        supported: true,
        mode: 'exit',
        exitCode: 75,
        restarting: false,
        bootId: 'boot-status',
      })
    })
  })

  describe('handleRestart guards', () => {
    function makeController(overrides: Partial<Parameters<typeof createRestartController>[0]> = {}) {
      return createRestartController({
        getAppExit: () => () => {},
        getWebStartup: () => webStartupValues(),
        env: { DSH_WEB_RESTART_MODE: 'exit' },
        bootId: 'boot-guard',
        exitDelayMs: 5,
        exitFallbackMs: 50,
        ...overrides,
      })
    }

    it('rejects non-POST with 405', async () => {
      const { res, captured } = createMockResponse()
      await makeController().handleRestart(mockRequest({ method: 'GET' }), res)
      expect(captured.statusCode).toBe(405)
      expect(parseJson(captured.body)).toEqual({ error: 'method_not_allowed' })
    })

    it('rejects missing or non-JSON Content-Type with 415', async () => {
      const controller = makeController()
      for (const contentType of [undefined, 'text/plain', 'application/x-www-form-urlencoded']) {
        const { res, captured } = createMockResponse()
        await controller.handleRestart(
          mockRequest({ method: 'POST', headers: { 'content-type': contentType } }),
          res,
        )
        expect(captured.statusCode).toBe(415)
        expect(parseJson(captured.body)).toEqual({ error: 'unsupported_media_type' })
      }
    })

    it('rejects cross-site Sec-Fetch-Site and mismatched Origin with 403', async () => {
      const controller = makeController()

      const crossSite = createMockResponse()
      await controller.handleRestart(mockRequest({
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: '127.0.0.1:3080',
          'sec-fetch-site': 'cross-site',
        },
      }), crossSite.res)
      expect(crossSite.captured.statusCode).toBe(403)
      expect(parseJson(crossSite.captured.body)).toEqual({ error: 'forbidden_origin' })

      const badOrigin = createMockResponse()
      await controller.handleRestart(mockRequest({
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: '127.0.0.1:3080',
          origin: 'https://evil.example',
        },
      }), badOrigin.res)
      expect(badOrigin.captured.statusCode).toBe(403)
      expect(parseJson(badOrigin.captured.body)).toEqual({ error: 'forbidden_origin' })
    })

    it('returns 503 when restart is unsupported', async () => {
      const { res, captured } = createMockResponse()
      await makeController({ getAppExit: () => undefined }).handleRestart(mockRequest({
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8', host: '127.0.0.1:3080' },
      }), res)
      expect(captured.statusCode).toBe(503)
      expect(parseJson(captured.body)).toEqual({
        error: 'restart_unsupported',
        reason: 'missing_app_exit',
      })
    })
  })

  describe('handleRestart exit mode', () => {
    it('responds 202, calls appExit(exitCode) once after response finish, and rejects concurrent requests with 409', async () => {
      const exitCalls: number[] = []
      const controller = createRestartController({
        getAppExit: () => (code) => { exitCalls.push(code) },
        getWebStartup: () => webStartupValues({ port: 0 }),
        env: { DSH_WEB_RESTART_MODE: 'exit', DSH_WEB_RESTART_EXIT_CODE: '42' },
        bootId: 'boot-exit',
        exitDelayMs: 15,
        exitFallbackMs: 500,
      })

      const first = createMockResponse()
      const second = createMockResponse()
      const req = mockRequest({
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3080' },
      })

      await controller.handleRestart(req, first.res)
      expect(first.captured.statusCode).toBe(202)
      expect(first.captured.headers['cache-control']).toBe('no-store')
      expect(parseJson(first.captured.body)).toEqual({
        restarting: true,
        mode: 'exit',
        exitCode: 42,
        bootId: 'boot-exit',
      })
      expect(controller.getStatus().restarting).toBe(true)
      // Still waiting for exitDelayMs after finish.
      expect(exitCalls).toEqual([])

      await controller.handleRestart(req, second.res)
      expect(second.captured.statusCode).toBe(409)
      expect(parseJson(second.captured.body)).toEqual({
        error: 'already_restarting',
        bootId: 'boot-exit',
      })

      await vi.waitFor(() => {
        expect(exitCalls).toEqual([42])
      })
      // Extra sleep ensures close/fallback timers never fire a second time.
      await sleep(30)
      expect(exitCalls).toEqual([42])
    })

    it('invokes appExit via fallback timer if finish/close never fire', async () => {
      const exitCalls: number[] = []
      const controller = createRestartController({
        getAppExit: () => (code) => { exitCalls.push(code) },
        getWebStartup: () => webStartupValues(),
        env: { DSH_WEB_RESTART_MODE: 'exit' },
        bootId: 'boot-fallback',
        exitDelayMs: 500,
        exitFallbackMs: 25,
      })

      const silent = createSilentMockResponse()
      await controller.handleRestart(mockRequest({
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3080' },
      }), silent.res)
      expect(silent.captured.statusCode).toBe(202)

      await vi.waitFor(() => {
        expect(exitCalls).toEqual([75])
      })
    })
  })

  describe('handleRestart self-respawn mode', () => {
    it('awaits spawnHelper before returning 202, detaches helper, and exits with 0', async () => {
      const events: string[] = []
      const spawnOpts: RespawnHelperOptions[] = []
      let resolveSpawn!: () => void
      const spawnPromise = new Promise<void>((resolve) => { resolveSpawn = resolve })
      const helper = createMockHelper({
        detach: vi.fn(() => { events.push('helper:detach') }),
        cancel: vi.fn(() => { events.push('helper:cancel') }),
      })

      const controller = createRestartController({
        getAppExit: () => (code) => { events.push(`exit:${code}`) },
        getWebStartup: () => webStartupValues({ port: 3080 }),
        env: {},
        argv: ['web', '--port', '3080', '--', '--flag'],
        execPath: '/usr/bin/node',
        execArgv: ['--enable-source-maps'],
        cwd: '/tmp/work',
        pid: 12345,
        bootId: 'boot-self',
        exitDelayMs: 10,
        exitFallbackMs: 500,
        spawnHelper: async (opts) => {
          events.push('spawn:start')
          spawnOpts.push(opts)
          await spawnPromise
          events.push('spawn:done')
          return helper
        },
      })

      const { res, captured } = createMockResponse()
      const pending = controller.handleRestart(mockRequest({
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3080' },
      }), res)

      await vi.waitFor(() => {
        expect(events).toEqual(['spawn:start'])
      })
      // Response must not be written before spawnHelper settles.
      expect(captured.statusCode).toBe(0)

      resolveSpawn()
      await pending

      expect(captured.statusCode).toBe(202)
      expect(parseJson(captured.body)).toEqual({
        restarting: true,
        mode: 'self-respawn',
        bootId: 'boot-self',
      })
      expect(spawnOpts).toEqual([{
        parentPid: 12345,
        execPath: '/usr/bin/node',
        execArgv: ['--enable-source-maps'],
        args: ['web', '--port', '3080', '--no-open', '--', '--flag'],
        cwd: '/tmp/work',
        env: {},
      }])

      await vi.waitFor(() => {
        expect(events).toEqual(['spawn:start', 'spawn:done', 'helper:detach', 'exit:0'])
      })
      expect(helper.cancel).not.toHaveBeenCalled()
    })

    it('returns 500 and resets restarting when spawnHelper fails so callers can retry', async () => {
      let attempt = 0
      const exitCalls: number[] = []
      const helper = createMockHelper()
      const controller = createRestartController({
        getAppExit: () => (code) => { exitCalls.push(code) },
        getWebStartup: () => webStartupValues(),
        env: {},
        bootId: 'boot-retry',
        exitDelayMs: 10,
        exitFallbackMs: 500,
        spawnHelper: async () => {
          attempt += 1
          if (attempt === 1) throw new Error('boom spawn')
          return helper
        },
      })

      const req = mockRequest({
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3080' },
      })

      const first = createMockResponse()
      await controller.handleRestart(req, first.res)
      expect(first.captured.statusCode).toBe(500)
      expect(parseJson(first.captured.body)).toEqual({
        error: 'restart_spawn_failed',
        message: 'boom spawn',
      })
      expect(controller.getStatus().restarting).toBe(false)

      const second = createMockResponse()
      await controller.handleRestart(req, second.res)
      expect(second.captured.statusCode).toBe(202)
      expect(controller.getStatus().restarting).toBe(true)

      await vi.waitFor(() => {
        expect(exitCalls).toEqual([0])
      })
    })

    it('resets restarting and logs error when appExit throws synchronously', async () => {
      const errorSpy = vi.fn()
      const boom = new Error('exit exploded')
      const controller = createRestartController({
        getAppExit: () => () => { throw boom },
        getWebStartup: () => webStartupValues(),
        env: { DSH_WEB_RESTART_MODE: 'exit' },
        bootId: 'boot-throw',
        exitDelayMs: 10,
        exitFallbackMs: 500,
        logger: { error: errorSpy },
      })

      const { res, captured } = createMockResponse()
      await controller.handleRestart(mockRequest({
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3080' },
      }), res)
      expect(captured.statusCode).toBe(202)

      await vi.waitFor(() => {
        expect(errorSpy).toHaveBeenCalledTimes(1)
        expect(controller.getStatus().restarting).toBe(false)
      })
      expect(errorSpy).toHaveBeenCalledWith('web-auth: restart appExit failed:', boom)
    })

    it('aborts exit, resets restarting, and logs error when helper exits early', async () => {
      const appExit = vi.fn()
      const errorSpy = vi.fn()
      const helper = createMockHelper({ exitedEarly: () => true })
      const controller = createRestartController({
        getAppExit: () => appExit,
        getWebStartup: () => webStartupValues(),
        env: {},
        bootId: 'boot-helper-early',
        exitDelayMs: 10,
        exitFallbackMs: 500,
        spawnHelper: async () => helper,
        logger: { error: errorSpy },
      })

      const { res, captured } = createMockResponse()
      await controller.handleRestart(mockRequest({
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3080' },
      }), res)
      expect(captured.statusCode).toBe(202)

      await vi.waitFor(() => {
        expect(errorSpy).toHaveBeenCalledTimes(1)
        expect(controller.getStatus().restarting).toBe(false)
      })
      expect(appExit).not.toHaveBeenCalled()
      expect(helper.detach).not.toHaveBeenCalled()
      expect(errorSpy).toHaveBeenCalledWith('web-auth: restart helper exited early; aborting exit')
    })

    it('cancels helper, resets restarting, and logs error when appExit throws in self-respawn mode', async () => {
      const errorSpy = vi.fn()
      const boom = new Error('self exit exploded')
      const helper = createMockHelper()
      const controller = createRestartController({
        getAppExit: () => () => { throw boom },
        getWebStartup: () => webStartupValues(),
        env: {},
        bootId: 'boot-self-throw',
        exitDelayMs: 10,
        exitFallbackMs: 500,
        spawnHelper: async () => helper,
        logger: { error: errorSpy },
      })

      const { res, captured } = createMockResponse()
      await controller.handleRestart(mockRequest({
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3080' },
      }), res)
      expect(captured.statusCode).toBe(202)

      await vi.waitFor(() => {
        expect(helper.cancel).toHaveBeenCalledTimes(1)
        expect(controller.getStatus().restarting).toBe(false)
      })
      expect(errorSpy).toHaveBeenCalledWith('web-auth: restart appExit failed:', boom)
    })

    it('cancels helper, resets restarting, and logs error when appExit disappears before triggerExit', async () => {
      let appExit: ((code: number) => void) | undefined = vi.fn()
      const errorSpy = vi.fn()
      const helper = createMockHelper()
      const controller = createRestartController({
        getAppExit: () => appExit,
        getWebStartup: () => webStartupValues(),
        env: {},
        bootId: 'boot-missing-exit',
        exitDelayMs: 15,
        exitFallbackMs: 500,
        spawnHelper: async () => helper,
        logger: { error: errorSpy },
      })

      const { res, captured } = createMockResponse()
      await controller.handleRestart(mockRequest({
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3080' },
      }), res)
      expect(captured.statusCode).toBe(202)
      appExit = undefined

      await vi.waitFor(() => {
        expect(helper.cancel).toHaveBeenCalledTimes(1)
        expect(controller.getStatus().restarting).toBe(false)
      })
      expect(helper.detach).not.toHaveBeenCalled()
      expect(errorSpy).toHaveBeenCalledWith('web-auth: restart aborted because appExit is unavailable')
    })

    it('clears pending exit timers and cancels active helper when dispose() runs during delay window', async () => {
      const appExit = vi.fn()
      const helper = createMockHelper()
      const controller = createRestartController({
        getAppExit: () => appExit,
        getWebStartup: () => webStartupValues(),
        env: {},
        bootId: 'boot-dispose-delay',
        exitDelayMs: 30,
        exitFallbackMs: 60,
        spawnHelper: async () => helper,
      })

      const { res, captured } = createMockResponse()
      await controller.handleRestart(mockRequest({
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3080' },
      }), res)
      expect(captured.statusCode).toBe(202)

      controller.dispose()
      expect(helper.cancel).toHaveBeenCalledTimes(1)

      await sleep(90)
      expect(appExit).not.toHaveBeenCalled()
      expect(helper.detach).not.toHaveBeenCalled()
    })

    it('cancels the spawned helper without responding 202 or exiting when dispose() runs while spawnHelper is in flight', async () => {
      const appExit = vi.fn()
      const helper = createMockHelper()
      let resolveSpawn!: (value: RespawnHelperHandle) => void
      const spawnPromise = new Promise<RespawnHelperHandle>((resolve) => {
        resolveSpawn = resolve
      })

      const controller = createRestartController({
        getAppExit: () => appExit,
        getWebStartup: () => webStartupValues(),
        env: {},
        bootId: 'boot-dispose-inflight',
        exitDelayMs: 10,
        exitFallbackMs: 50,
        spawnHelper: () => spawnPromise,
      })

      const { res, captured } = createMockResponse()
      const pending = controller.handleRestart(mockRequest({
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3080' },
      }), res)

      controller.dispose()
      resolveSpawn(helper)
      await pending

      expect(helper.cancel).toHaveBeenCalledTimes(1)
      expect(captured.statusCode).toBe(0)
      expect(controller.getStatus().restarting).toBe(false)
      await sleep(70)
      expect(appExit).not.toHaveBeenCalled()
    })
  })
})

// ── real RESPAWN_HELPER_SCRIPT subprocess tests ──────────────────────────────

describe('RESPAWN_HELPER_SCRIPT subprocess', () => {
  const children: ChildProcess[] = []

  afterEach(() => {
    while (children.length > 0) {
      const child = children.pop()
      if (child !== undefined && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL')
      }
    }
  })

  it('waits for the parent process to exit before spawning the replacement', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-helper-ok-'))
    const markerPath = join(dir, 'restarted.json')
    const writerScript = `
      const fs = require('node:fs');
      const [marker, watchedPid] = process.argv.slice(1);
      fs.writeFileSync(marker, JSON.stringify({
        ok: true,
        watchedPid: Number(watchedPid),
        writtenAt: Date.now(),
      }));
    `

    try {
      const parent = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 250)'], {
        stdio: 'ignore',
      })
      children.push(parent)
      expect(parent.pid).toBeTypeOf('number')

      let parentExitedAt: number | undefined
      let markerExistedAtParentExit: boolean | undefined
      const parentExitPromise = waitForExit(parent).then(() => {
        parentExitedAt = Date.now()
        markerExistedAtParentExit = existsSync(markerPath)
      })

      const helper = spawn(process.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify({
        parentPid: parent.pid,
        execPath: process.execPath,
        execArgv: [],
        args: ['-e', writerScript, markerPath, String(parent.pid)],
        cwd: dir,
        timeoutMs: 5_000,
      })], {
        stdio: 'ignore',
      })
      children.push(helper)

      expect(existsSync(markerPath)).toBe(false)

      const helperCode = await waitForExit(helper)
      await parentExitPromise

      expect(helperCode).toBe(0)
      expect(markerExistedAtParentExit).toBe(false)

      await waitForFile(markerPath)
      const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as {
        ok: boolean
        watchedPid: number
        writtenAt: number
      }
      expect(marker.ok).toBe(true)
      expect(marker.watchedPid).toBe(parent.pid)
      expect(marker.writtenAt).toBeGreaterThanOrEqual(parentExitedAt!)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('aborts with exit code 1 without spawning when parent stays alive past timeoutMs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-helper-timeout-'))
    const markerPath = join(dir, 'should-not-exist.txt')

    let parent: ChildProcess | undefined
    try {
      parent = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 10000)'], {
        stdio: 'ignore',
      })
      children.push(parent)
      expect(parent.pid).toBeTypeOf('number')

      const helper = spawn(process.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify({
        parentPid: parent.pid,
        execPath: process.execPath,
        execArgv: [],
        args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(markerPath)}, 'bad')`],
        cwd: dir,
        timeoutMs: 300,
      })], {
        stdio: 'ignore',
      })
      children.push(helper)

      const helperCode = await waitForExit(helper)
      expect(helperCode).toBe(1)
      expect(parent.exitCode).toBeNull()
      await sleep(200)
      expect(existsSync(markerPath)).toBe(false)
    } finally {
      if (parent !== undefined && parent.exitCode === null && parent.signalCode === null) {
        parent.kill('SIGKILL')
      }
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('exits immediately with code 1 without spawning when parentPid is invalid', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-helper-badpid-'))
    const markerPath = join(dir, 'should-not-exist.txt')

    try {
      const helper = spawn(process.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify({
        parentPid: 0,
        execPath: process.execPath,
        execArgv: [],
        args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(markerPath)}, 'bad')`],
        cwd: dir,
        timeoutMs: 5_000,
      })], {
        stdio: 'ignore',
      })
      children.push(helper)

      const helperCode = await waitForExit(helper)
      expect(helperCode).toBe(1)
      await sleep(200)
      expect(existsSync(markerPath)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ── src/auth.ts route wiring ─────────────────────────────────────────────────

describe('auth.ts restart route wiring', () => {
  let authDir: string
  let savedRestartMode: string | undefined
  let savedExitCode: string | undefined

  beforeEach(() => {
    authDir = mkdtempSync(join(tmpdir(), 'dsh-web-auth-restart-'))
    process.env.DSH_WEB_AUTH_FILE = join(authDir, 'web-auth.json')
    savedRestartMode = process.env.DSH_WEB_RESTART_MODE
    savedExitCode = process.env.DSH_WEB_RESTART_EXIT_CODE
    // Never spawn a real respawn helper from the auth wiring suite.
    process.env.DSH_WEB_RESTART_MODE = 'exit'
    delete process.env.DSH_WEB_RESTART_EXIT_CODE
    authInternals.resetLoginFailures()
  })

  afterEach(() => {
    delete process.env.DSH_WEB_AUTH_FILE
    if (savedRestartMode === undefined) delete process.env.DSH_WEB_RESTART_MODE
    else process.env.DSH_WEB_RESTART_MODE = savedRestartMode
    if (savedExitCode === undefined) delete process.env.DSH_WEB_RESTART_EXIT_CODE
    else process.env.DSH_WEB_RESTART_EXIT_CODE = savedExitCode
    rmSync(authDir, { recursive: true, force: true })
  })

  it('registers both restart routes with auth: required and rejects unauthenticated remote callers', async () => {
    registerCredentials('admin', 'secret1')
    const appExit = vi.fn()
    const { routes } = fakeAuthContext({ bindHost: '0.0.0.0', appExit })

    const statusRoute = findRoute(routes, RESTART_STATUS_PATH)
    const triggerRoute = findRoute(routes, RESTART_TRIGGER_PATH)
    expect(statusRoute.auth).toBe('required')
    expect(triggerRoute.auth).toBe('required')

    const statusRes = createMockResponse()
    await statusRoute.handler(
      mockRequest({
        method: 'GET',
        url: RESTART_STATUS_PATH,
        ip: '192.0.2.50',
        headers: { host: 'dsh.example.com:3080' },
      }),
      statusRes.res,
    )
    expect(statusRes.captured.statusCode).toBe(401)

    const triggerRes = createMockResponse()
    await triggerRoute.handler(
      mockRequest({
        method: 'POST',
        url: RESTART_TRIGGER_PATH,
        ip: '192.0.2.50',
        headers: {
          host: 'dsh.example.com:3080',
          'content-type': 'application/json',
        },
      }),
      triggerRes.res,
    )
    expect(triggerRes.captured.statusCode).toBe(401)
    expect(appExit).not.toHaveBeenCalled()
  })

  it('allows an authenticated remote session to read restart status', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeAuthContext({ bindHost: '0.0.0.0', appExit: vi.fn() })
    const statusRoute = findRoute(routes, RESTART_STATUS_PATH)

    const { res, captured } = createMockResponse()
    await statusRoute.handler(
      mockRequest({
        method: 'GET',
        url: RESTART_STATUS_PATH,
        ip: '192.0.2.51',
        headers: {
          host: 'dsh.example.com:3080',
          cookie: sessionCookie('admin'),
        },
      }),
      res,
    )
    expect(captured.statusCode).toBe(200)
    expect(captured.headers['cache-control']).toBe('no-store')
    expect(parseJson(captured.body)).toMatchObject({
      supported: true,
      mode: 'exit',
      exitCode: 75,
      restarting: false,
    })
  })

  it('allows loopback access when requireLoopbackLogin is false', async () => {
    // Note: fake webServer does not simulate upstream authorize; this test only verifies this plugin's protect layer.
    registerCredentials('admin', 'secret1')
    const appExit = vi.fn()
    const { routes } = fakeAuthContext({ bindHost: '127.0.0.1', appExit })

    const statusRoute = findRoute(routes, RESTART_STATUS_PATH)
    const statusRes = createMockResponse()
    await statusRoute.handler(
      mockRequest({
        method: 'GET',
        url: RESTART_STATUS_PATH,
        ip: '127.0.0.1',
        headers: { host: '127.0.0.1:3080' },
      }),
      statusRes.res,
    )
    expect(statusRes.captured.statusCode).toBe(200)
    expect(parseJson(statusRes.captured.body)).toMatchObject({
      supported: true,
      mode: 'exit',
      exitCode: 75,
    })

    const triggerRoute = findRoute(routes, RESTART_TRIGGER_PATH)
    const triggerRes = createMockResponse()
    await triggerRoute.handler(
      mockRequest({
        method: 'POST',
        url: RESTART_TRIGGER_PATH,
        ip: '127.0.0.1',
        headers: {
          host: '127.0.0.1:3080',
          'content-type': 'application/json',
        },
      }),
      triggerRes.res,
    )
    expect(triggerRes.captured.statusCode).toBe(202)
    expect(parseJson(triggerRes.captured.body)).toMatchObject({
      restarting: true,
      mode: 'exit',
      exitCode: 75,
    })

    await vi.waitFor(() => {
      expect(appExit).toHaveBeenCalledWith(75)
    })
  })

  it('rejects unauthenticated loopback requests when requireLoopbackLogin is true', async () => {
    registerCredentials('admin', 'secret1')
    setRequireLoopbackLogin(true)
    const appExit = vi.fn()
    const { routes } = fakeAuthContext({ bindHost: '127.0.0.1', appExit })

    const statusRes = createMockResponse()
    await findRoute(routes, RESTART_STATUS_PATH).handler(
      mockRequest({
        method: 'GET',
        url: RESTART_STATUS_PATH,
        ip: '127.0.0.1',
        headers: { host: '127.0.0.1:3080' },
      }),
      statusRes.res,
    )
    expect(statusRes.captured.statusCode).toBe(401)

    const triggerRes = createMockResponse()
    await findRoute(routes, RESTART_TRIGGER_PATH).handler(
      mockRequest({
        method: 'POST',
        url: RESTART_TRIGGER_PATH,
        ip: '127.0.0.1',
        headers: {
          host: '127.0.0.1:3080',
          'content-type': 'application/json',
        },
      }),
      triggerRes.res,
    )
    expect(triggerRes.captured.statusCode).toBe(401)
    expect(appExit).not.toHaveBeenCalled()
  })
})

// ── shouldReloadAfterPoll ────────────────────────────────────────────────────

describe('shouldReloadAfterPoll', () => {
  function status(overrides: Partial<RestartStatusBody> = {}): RestartStatusBody {
    return {
      supported: true,
      mode: 'self-respawn',
      restarting: false,
      bootId: 'boot-old',
      ...overrides,
    }
  }

  it('returns false when status payload could not be parsed', () => {
    expect(shouldReloadAfterPoll(undefined, 'boot-old', true)).toBe(false)
    expect(shouldReloadAfterPoll(undefined, undefined, true)).toBe(false)
  })

  it('keeps polling when the same bootId is still restarting after a transient outage', () => {
    expect(shouldReloadAfterPoll(status({ bootId: 'boot-old', restarting: true }), 'boot-old', true)).toBe(false)
  })

  it('reloads when the same bootId recovers with restarting false after an outage', () => {
    expect(shouldReloadAfterPoll(status({ bootId: 'boot-old', restarting: false }), 'boot-old', true)).toBe(true)
    expect(shouldReloadAfterPoll(status({ bootId: 'boot-old', restarting: false }), 'boot-old', false)).toBe(false)
  })

  it('reloads immediately when a new bootId is observed even without seeing offline', () => {
    expect(shouldReloadAfterPoll(status({ bootId: 'boot-new', restarting: false }), 'boot-old', false)).toBe(true)
    expect(shouldReloadAfterPoll(status({ bootId: 'boot-new', restarting: true }), 'boot-old', false)).toBe(true)
  })

  it('falls back to sawOffline when initialBootId is unknown', () => {
    expect(shouldReloadAfterPoll(status({ bootId: 'boot-any' }), undefined, true)).toBe(true)
    expect(shouldReloadAfterPoll(status({ bootId: 'boot-any' }), undefined, false)).toBe(false)
  })
})

// ── isConfirmedWebAuthUnauthorized ───────────────────────────────────────────

describe('isConfirmedWebAuthUnauthorized', () => {
  it('returns true only for 401 JSON responses with error "unauthorized"', () => {
    expect(isConfirmedWebAuthUnauthorized(401, 'application/json; charset=utf-8', { error: 'unauthorized' })).toBe(true)
    expect(isConfirmedWebAuthUnauthorized(401, ' Application/JSON ', { error: 'unauthorized' })).toBe(true)
  })

  it('returns false for plain-text or missing content-type 401 responses', () => {
    expect(isConfirmedWebAuthUnauthorized(401, 'text/plain', 'unauthorized')).toBe(false)
    expect(isConfirmedWebAuthUnauthorized(401, null, { error: 'unauthorized' })).toBe(false)
  })

  it('returns false for JSON 401 responses without error "unauthorized"', () => {
    expect(isConfirmedWebAuthUnauthorized(401, 'application/json', { error: 'other' })).toBe(false)
    expect(isConfirmedWebAuthUnauthorized(401, 'application/json', null)).toBe(false)
    expect(isConfirmedWebAuthUnauthorized(401, 'application/json', undefined)).toBe(false)
    expect(isConfirmedWebAuthUnauthorized(401, 'application/json', [])).toBe(false)
  })

  it('returns false for non-401 statuses even with matching content-type and body', () => {
    expect(isConfirmedWebAuthUnauthorized(200, 'application/json', { error: 'unauthorized' })).toBe(false)
    expect(isConfirmedWebAuthUnauthorized(403, 'application/json', { error: 'unauthorized' })).toBe(false)
  })
})
