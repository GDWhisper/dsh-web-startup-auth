import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { spawn, type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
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
  STOP_TRIGGER_PATH,
  type RespawnHelperHandle,
  type RespawnHelperOptions,
} from '../src/restart.ts'
import {
  readRuntimeState,
  RESPAWN_ACTIVE_LOG_ENV,
  resolveMetaFile,
  resolvePidFile,
} from '../src/runtime-state.ts'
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
  const cleanups: Array<() => void> = []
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
    effect: (fn: () => void | (() => void)) => {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
    on: () => () => {},
    webServer,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  } as unknown as Context
  apply(ctx, {})
  const dispose = () => {
    while (cleanups.length > 0) {
      cleanups.pop()!()
    }
  }
  return { routes, webServer, dispose }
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
        stopping: false,
        canStop: false,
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
        stopping: false,
        canStop: true,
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
        stopping: false,
        canStop: true,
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
        stopping: false,
        canStop: true,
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
        stopping: false,
        canStop: true,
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
        stopping: false,
        canStop: true,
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

    it('refuses restart and stop while an external operation lock is held', async () => {
      const controller = makeController({ isBlocked: () => true })
      const headers = { 'content-type': 'application/json', host: '127.0.0.1:3080' }
      const restart = createMockResponse()
      await controller.handleRestart(mockRequest({ method: 'POST', headers }), restart.res)
      expect(restart.captured.statusCode).toBe(409)
      expect(parseJson(restart.captured.body)).toEqual({ error: 'dsh_upgrade_in_progress' })
      const stop = createMockResponse()
      await controller.handleStop(mockRequest({ method: 'POST', headers }), stop.res)
      expect(stop.captured.statusCode).toBe(409)
      expect(parseJson(stop.captured.body)).toEqual({ error: 'dsh_upgrade_in_progress' })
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

      const respawnLogFile = join(tmpdir(), 'dsh-test-respawn.log')
      const respawnEnv = { DSH_WEB_LOG_FILE: respawnLogFile }
      const controller = createRestartController({
        getAppExit: () => (code) => { events.push(`exit:${code}`) },
        getWebStartup: () => webStartupValues({ port: 3080 }),
        env: respawnEnv,
        argv: ['web', '--port', '3080', '--', '--flag'],
        execPath: '/usr/bin/node',
        execArgv: ['--enable-source-maps'],
        cwd: '/tmp/work',
        pid: 12345,
        bootId: 'boot-self',
        exitDelayMs: 10,
        exitFallbackMs: 500,
        logger: { info: () => {}, error: () => {} },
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
        env: respawnEnv,
        logFile: respawnLogFile,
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

  describe('handleStop', () => {
    function makeController(overrides: Partial<Parameters<typeof createRestartController>[0]> = {}) {
      return createRestartController({
        getAppExit: () => () => {},
        getWebStartup: () => webStartupValues(),
        env: { DSH_WEB_RESTART_MODE: 'exit', DSH_WEB_RESTART_EXIT_CODE: '42' },
        bootId: 'boot-stop',
        exitDelayMs: 10,
        exitFallbackMs: 200,
        logger: { info: () => {}, error: () => {} },
        ...overrides,
      })
    }

    function validStopRequest() {
      return mockRequest({
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3080' },
      })
    }

    it('rejects non-POST (405), wrong Content-Type (415), cross-origin (403), and missing appExit (503)', async () => {
      const controller = makeController()

      const wrongMethod = createMockResponse()
      await controller.handleStop(mockRequest({ method: 'GET' }), wrongMethod.res)
      expect(wrongMethod.captured.statusCode).toBe(405)
      expect(parseJson(wrongMethod.captured.body)).toEqual({ error: 'method_not_allowed' })

      const wrongType = createMockResponse()
      await controller.handleStop(
        mockRequest({ method: 'POST', headers: { 'content-type': 'text/plain' } }),
        wrongType.res,
      )
      expect(wrongType.captured.statusCode).toBe(415)
      expect(parseJson(wrongType.captured.body)).toEqual({ error: 'unsupported_media_type' })

      const crossSite = createMockResponse()
      await controller.handleStop(mockRequest({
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
      await controller.handleStop(mockRequest({
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: '127.0.0.1:3080',
          origin: 'https://evil.example',
        },
      }), badOrigin.res)
      expect(badOrigin.captured.statusCode).toBe(403)
      expect(parseJson(badOrigin.captured.body)).toEqual({ error: 'forbidden_origin' })

      const unsupported = createMockResponse()
      await makeController({ getAppExit: () => undefined }).handleStop(validStopRequest(), unsupported.res)
      expect(unsupported.captured.statusCode).toBe(503)
      expect(parseJson(unsupported.captured.body)).toEqual({
        error: 'stop_unsupported',
        reason: 'missing_app_exit',
      })
    })

    it('returns 202 and calls appExit(0) once even in exit mode with a non-zero exit code', async () => {
      const exitCalls: number[] = []
      const controller = makeController({
        getAppExit: () => (code) => { exitCalls.push(code) },
        env: { DSH_WEB_RESTART_MODE: 'exit', DSH_WEB_RESTART_EXIT_CODE: '42' },
      })

      const { res, captured } = createMockResponse()
      await controller.handleStop(validStopRequest(), res)
      expect(captured.statusCode).toBe(202)
      expect(captured.headers['cache-control']).toBe('no-store')
      expect(parseJson(captured.body)).toEqual({
        stopping: true,
        bootId: 'boot-stop',
      })
      expect(controller.getStatus().stopping).toBe(true)

      await vi.waitFor(() => {
        expect(exitCalls).toEqual([0])
      })
      await sleep(30)
      expect(exitCalls).toEqual([0])
    })

    it('allows stopping in self-respawn mode even when port is 0', async () => {
      const exitCalls: number[] = []
      const controller = makeController({
        getAppExit: () => (code) => { exitCalls.push(code) },
        getWebStartup: () => webStartupValues({ port: 0 }),
        env: {},
      })
      expect(controller.getStatus().canStop).toBe(true)
      expect(controller.getStatus().supported).toBe(false)

      const { res, captured } = createMockResponse()
      await controller.handleStop(validStopRequest(), res)
      expect(captured.statusCode).toBe(202)
      await vi.waitFor(() => {
        expect(exitCalls).toEqual([0])
      })
    })

    it('enforces mutual exclusion between handleRestart and handleStop', async () => {
      const restartingController = makeController()
      const r1 = createMockResponse()
      await restartingController.handleRestart(validStopRequest(), r1.res)
      expect(r1.captured.statusCode).toBe(202)

      const stopWhileRestarting = createMockResponse()
      await restartingController.handleStop(validStopRequest(), stopWhileRestarting.res)
      expect(stopWhileRestarting.captured.statusCode).toBe(409)
      expect(parseJson(stopWhileRestarting.captured.body)).toEqual({
        error: 'already_restarting',
        bootId: 'boot-stop',
      })
      restartingController.dispose()

      const stoppingController = makeController()
      const s1 = createMockResponse()
      await stoppingController.handleStop(validStopRequest(), s1.res)
      expect(s1.captured.statusCode).toBe(202)

      const restartWhileStopping = createMockResponse()
      await stoppingController.handleRestart(validStopRequest(), restartWhileStopping.res)
      expect(restartWhileStopping.captured.statusCode).toBe(409)
      expect(parseJson(restartWhileStopping.captured.body)).toEqual({
        error: 'already_stopping',
        bootId: 'boot-stop',
      })

      const stopWhileStopping = createMockResponse()
      await stoppingController.handleStop(validStopRequest(), stopWhileStopping.res)
      expect(stopWhileStopping.captured.statusCode).toBe(409)
      expect(parseJson(stopWhileStopping.captured.body)).toEqual({
        error: 'already_stopping',
        bootId: 'boot-stop',
      })
      stoppingController.dispose()
    })

    it('resets stopping when appExit throws or disappears before trigger so callers can retry', async () => {
      const errorSpy = vi.fn()
      const boom = new Error('stop exploded')
      const throwingController = makeController({
        getAppExit: () => () => { throw boom },
        logger: { error: errorSpy },
      })

      const first = createMockResponse()
      await throwingController.handleStop(validStopRequest(), first.res)
      expect(first.captured.statusCode).toBe(202)
      await vi.waitFor(() => {
        expect(throwingController.getStatus().stopping).toBe(false)
      })
      expect(errorSpy).toHaveBeenCalledWith('web-auth: stop appExit failed:', boom)

      let appExit: ((code: number) => void) | undefined = vi.fn()
      const disappearingErrorSpy = vi.fn()
      const disappearingController = makeController({
        getAppExit: () => appExit,
        logger: { error: disappearingErrorSpy },
      })

      const second = createMockResponse()
      await disappearingController.handleStop(validStopRequest(), second.res)
      expect(second.captured.statusCode).toBe(202)
      appExit = undefined

      await vi.waitFor(() => {
        expect(disappearingController.getStatus().stopping).toBe(false)
      })
      expect(disappearingErrorSpy).toHaveBeenCalledWith('web-auth: stop aborted because appExit is unavailable')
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

  it('redirects replacement stdout/stderr to logFile and sets active log env var', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-helper-log-'))
    const logFile = join(dir, 'nested', 'web-server.log')
    const markerPath = join(dir, 'done.txt')
    const childScript = `
      const fs = require('node:fs');
      const [marker, envName] = process.argv.slice(1);
      process.stdout.write('child-stdout-line\\n');
      process.stderr.write('child-stderr-line\\n');
      fs.writeFileSync(marker, JSON.stringify({ activeLog: process.env[envName] || null }));
    `

    try {
      const parent = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 100)'], {
        stdio: 'ignore',
      })
      children.push(parent)
      expect(parent.pid).toBeTypeOf('number')

      const helper = spawn(process.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify({
        parentPid: parent.pid,
        execPath: process.execPath,
        execArgv: [],
        args: ['-e', childScript, markerPath, RESPAWN_ACTIVE_LOG_ENV],
        cwd: dir,
        timeoutMs: 5_000,
        logFile,
        activeLogEnvName: RESPAWN_ACTIVE_LOG_ENV,
      })], {
        stdio: 'ignore',
      })
      children.push(helper)

      const helperCode = await waitForExit(helper)
      expect(helperCode).toBe(0)

      await waitForFile(markerPath)
      await vi.waitFor(() => {
        const content = readFileSync(logFile, 'utf8')
        expect(content).toContain('child-stdout-line')
        expect(content).toContain('child-stderr-line')
      })

      const logContent = readFileSync(logFile, 'utf8')
      expect(logContent).toContain('respawning at')
      expect(logContent).toContain(`previous pid ${parent.pid}`)

      const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as { activeLog: string | null }
      expect(marker.activeLog).toBe(logFile)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('clears stale active log env var and still spawns replacement when logFile cannot be opened', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-helper-logfail-'))
    const blockerFile = join(dir, 'not-a-dir')
    writeFileSync(blockerFile, 'blocker', 'utf8')
    const logFile = join(blockerFile, 'web-server.log')
    const markerPath = join(dir, 'done.json')
    const childScript = `
      const fs = require('node:fs');
      const [marker, envName] = process.argv.slice(1);
      fs.writeFileSync(marker, JSON.stringify({
        ok: true,
        activeLogEnv: process.env[envName],
      }));
    `

    try {
      const parent = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 100)'], {
        stdio: 'ignore',
      })
      children.push(parent)
      expect(parent.pid).toBeTypeOf('number')

      const helper = spawn(process.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify({
        parentPid: parent.pid,
        execPath: process.execPath,
        execArgv: [],
        args: ['-e', childScript, markerPath, RESPAWN_ACTIVE_LOG_ENV],
        cwd: dir,
        timeoutMs: 5_000,
        logFile,
        activeLogEnvName: RESPAWN_ACTIVE_LOG_ENV,
      })], {
        env: {
          ...process.env,
          [RESPAWN_ACTIVE_LOG_ENV]: '/stale/old.log',
        },
        stdio: 'ignore',
      })
      children.push(helper)

      const helperCode = await waitForExit(helper)
      expect(helperCode).toBe(0)

      await waitForFile(markerPath)
      const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as {
        ok: boolean
        activeLogEnv?: string
      }
      expect(marker.ok).toBe(true)
      expect(marker.activeLogEnv).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('redirects output to a logFile path containing spaces', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-helper-space-'))
    const logFile = join(dir, 'dir with space', 'web server.log')
    const markerPath = join(dir, 'done.json')
    const childScript = `
      const fs = require('node:fs');
      const [marker, envName] = process.argv.slice(1);
      process.stdout.write('space-path-stdout\\n');
      fs.writeFileSync(marker, JSON.stringify({ activeLog: process.env[envName] }));
    `

    try {
      const parent = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 100)'], {
        stdio: 'ignore',
      })
      children.push(parent)
      expect(parent.pid).toBeTypeOf('number')

      const helper = spawn(process.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify({
        parentPid: parent.pid,
        execPath: process.execPath,
        execArgv: [],
        args: ['-e', childScript, markerPath, RESPAWN_ACTIVE_LOG_ENV],
        cwd: dir,
        timeoutMs: 5_000,
        logFile,
        activeLogEnvName: RESPAWN_ACTIVE_LOG_ENV,
      })], {
        stdio: 'ignore',
      })
      children.push(helper)

      const helperCode = await waitForExit(helper)
      expect(helperCode).toBe(0)

      await waitForFile(markerPath)
      await vi.waitFor(() => {
        const content = readFileSync(logFile, 'utf8')
        expect(content).toContain('space-path-stdout')
      })

      const logContent = readFileSync(logFile, 'utf8')
      expect(logContent).toContain('respawning at')
      expect(logContent).toContain(`previous pid ${parent.pid}`)

      const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as { activeLog?: string }
      expect(marker.activeLog).toBe(logFile)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rotates existing logFile exceeding maxLogBytes before opening the new log', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-helper-rotate-'))
    const logFile = join(dir, 'web-server.log')
    const markerPath = join(dir, 'done.json')
    const oldCurrent = 'old-current-log-line\n'.repeat(20)
    const oldBackup1 = 'old-backup-1-content\n'
    const oldBackup2 = 'old-backup-2-should-be-dropped\n'
    writeFileSync(logFile, oldCurrent, 'utf8')
    writeFileSync(`${logFile}.1`, oldBackup1, 'utf8')
    writeFileSync(`${logFile}.2`, oldBackup2, 'utf8')
    const childScript = `
      const fs = require('node:fs');
      process.stdout.write('post-rotate-stdout\\n');
      fs.writeFileSync(process.argv[1], 'ok');
    `

    try {
      const parent = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 100)'], {
        stdio: 'ignore',
      })
      children.push(parent)

      const helper = spawn(process.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify({
        parentPid: parent.pid,
        execPath: process.execPath,
        execArgv: [],
        args: ['-e', childScript, markerPath],
        cwd: dir,
        timeoutMs: 5_000,
        logFile,
        activeLogEnvName: RESPAWN_ACTIVE_LOG_ENV,
        maxLogBytes: 256,
        maxLogBackups: 2,
      })], {
        stdio: 'ignore',
      })
      children.push(helper)

      expect(await waitForExit(helper)).toBe(0)
      await waitForFile(markerPath)
      await vi.waitFor(() => {
        expect(readFileSync(logFile, 'utf8')).toContain('post-rotate-stdout')
      })

      const activeContent = readFileSync(logFile, 'utf8')
      expect(activeContent).toContain('respawning at')
      expect(activeContent).not.toContain('old-current-log-line')
      expect(statSync(logFile).size).toBe(Buffer.byteLength(activeContent, 'utf8'))
      const backup1 = readFileSync(`${logFile}.1`)
      expect(backup1.length).toBeLessThanOrEqual(256)
      expect(backup1.toString('utf8').startsWith('old-current-log-line\n')).toBe(true)
      expect(backup1.toString('utf8').endsWith('old-current-log-line\n')).toBe(true)
      expect(readFileSync(`${logFile}.2`, 'utf8')).toBe(oldBackup1)
      expect(existsSync(`${logFile}.3`)).toBe(false)
      if (process.platform !== 'win32') {
        expect(statSync(`${logFile}.1`).mode & 0o777).toBe(0o600)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rotates when existing logFile size equals maxLogBytes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-helper-rotate-eq-'))
    const logFile = join(dir, 'web-server.log')
    const markerPath = join(dir, 'done.json')
    const exactContent = 'exact-line\n'.repeat(20)
    const maxLogBytes = Buffer.byteLength(exactContent, 'utf8')
    writeFileSync(logFile, exactContent, 'utf8')
    const childScript = `
      const fs = require('node:fs');
      process.stdout.write('eq-rotate-stdout\\n');
      fs.writeFileSync(process.argv[1], 'ok');
    `

    try {
      const parent = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 100)'], {
        stdio: 'ignore',
      })
      children.push(parent)

      const helper = spawn(process.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify({
        parentPid: parent.pid,
        execPath: process.execPath,
        execArgv: [],
        args: ['-e', childScript, markerPath],
        cwd: dir,
        timeoutMs: 5_000,
        logFile,
        activeLogEnvName: RESPAWN_ACTIVE_LOG_ENV,
        maxLogBytes,
        maxLogBackups: 2,
      })], {
        stdio: 'ignore',
      })
      children.push(helper)

      expect(await waitForExit(helper)).toBe(0)
      await waitForFile(markerPath)
      await vi.waitFor(() => {
        expect(readFileSync(logFile, 'utf8')).toContain('eq-rotate-stdout')
      })

      const activeContent = readFileSync(logFile, 'utf8')
      expect(activeContent).not.toContain('exact-line')
      expect(statSync(logFile).size).toBe(Buffer.byteLength(activeContent, 'utf8'))
      expect(readFileSync(`${logFile}.1`, 'utf8')).toBe(exactContent)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('caps backup strictly <= maxLogBytes when maxLogBytes < size <= 2 * maxLogBytes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-helper-rotate-mid-'))
    const logFile = join(dir, 'web-server.log')
    const markerPath = join(dir, 'done.json')
    const lines = Array.from({ length: 20 }, (_, i) => `mid-line-${String(i).padStart(2, '0')}: 0123456789\n`)
    writeFileSync(logFile, lines.join(''), 'utf8')
    const totalSize = statSync(logFile).size
    const maxLogBytes = Math.ceil(totalSize * 0.7)
    expect(totalSize).toBeGreaterThan(maxLogBytes)
    expect(totalSize).toBeLessThanOrEqual(maxLogBytes * 2)

    const childScript = `
      const fs = require('node:fs');
      process.stdout.write('mid-rotate-stdout\\n');
      fs.writeFileSync(process.argv[1], 'ok');
    `

    try {
      const parent = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 100)'], {
        stdio: 'ignore',
      })
      children.push(parent)

      const helper = spawn(process.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify({
        parentPid: parent.pid,
        execPath: process.execPath,
        execArgv: [],
        args: ['-e', childScript, markerPath],
        cwd: dir,
        timeoutMs: 5_000,
        logFile,
        activeLogEnvName: RESPAWN_ACTIVE_LOG_ENV,
        maxLogBytes,
        maxLogBackups: 2,
      })], {
        stdio: 'ignore',
      })
      children.push(helper)

      expect(await waitForExit(helper)).toBe(0)
      await waitForFile(markerPath)
      await vi.waitFor(() => {
        expect(readFileSync(logFile, 'utf8')).toContain('mid-rotate-stdout')
      })

      const activeContent = readFileSync(logFile, 'utf8')
      expect(activeContent).not.toContain('mid-line-')
      expect(statSync(logFile).size).toBe(Buffer.byteLength(activeContent, 'utf8'))
      const backup = readFileSync(`${logFile}.1`)
      expect(backup.length).toBeLessThanOrEqual(maxLogBytes)
      expect(backup.toString('utf8').startsWith('mid-line-')).toBe(true)
      expect(backup.toString('utf8').endsWith(lines[lines.length - 1]!)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('unlinks existing logFile without creating .1 when maxLogBackups is 0', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-helper-rotate-zero-'))
    const logFile = join(dir, 'web-server.log')
    const markerPath = join(dir, 'done.json')
    writeFileSync(logFile, 'old-discard-line\n'.repeat(20), 'utf8')
    const childScript = `
      const fs = require('node:fs');
      process.stdout.write('zero-backup-stdout\\n');
      fs.writeFileSync(process.argv[1], 'ok');
    `

    try {
      const parent = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 100)'], {
        stdio: 'ignore',
      })
      children.push(parent)

      const helper = spawn(process.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify({
        parentPid: parent.pid,
        execPath: process.execPath,
        execArgv: [],
        args: ['-e', childScript, markerPath],
        cwd: dir,
        timeoutMs: 5_000,
        logFile,
        activeLogEnvName: RESPAWN_ACTIVE_LOG_ENV,
        maxLogBytes: 128,
        maxLogBackups: 0,
      })], {
        stdio: 'ignore',
      })
      children.push(helper)

      expect(await waitForExit(helper)).toBe(0)
      await waitForFile(markerPath)
      await vi.waitFor(() => {
        expect(readFileSync(logFile, 'utf8')).toContain('zero-backup-stdout')
      })

      expect(existsSync(`${logFile}.1`)).toBe(false)
      const activeContent = readFileSync(logFile, 'utf8')
      expect(activeContent).not.toContain('old-discard-line')
      expect(statSync(logFile).size).toBe(Buffer.byteLength(activeContent, 'utf8'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('still spawns replacement child when rotation fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-helper-rotate-fail-'))
    const logFile = join(dir, 'web-server.log')
    const markerPath = join(dir, 'done.json')
    writeFileSync(logFile, 'keep-on-rotate-fail\n'.repeat(20), 'utf8')
    // Block shiftBackups by placing a directory at `${logFile}.2` so unlinkSync throws.
    mkdirSync(`${logFile}.2`)
    const childScript = `
      const fs = require('node:fs');
      process.stdout.write('still-spawned-stdout\\n');
      fs.writeFileSync(process.argv[1], 'ok');
    `

    try {
      const parent = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 100)'], {
        stdio: 'ignore',
      })
      children.push(parent)

      const helper = spawn(process.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify({
        parentPid: parent.pid,
        execPath: process.execPath,
        execArgv: [],
        args: ['-e', childScript, markerPath],
        cwd: dir,
        timeoutMs: 5_000,
        logFile,
        activeLogEnvName: RESPAWN_ACTIVE_LOG_ENV,
        maxLogBytes: 128,
        maxLogBackups: 2,
      })], {
        stdio: 'ignore',
      })
      children.push(helper)

      expect(await waitForExit(helper)).toBe(0)
      await waitForFile(markerPath)
      await vi.waitFor(() => {
        expect(readFileSync(logFile, 'utf8')).toContain('still-spawned-stdout')
      })

      const activeContent = readFileSync(logFile, 'utf8')
      expect(activeContent).toContain('keep-on-rotate-fail')
      expect(statSync(logFile).size).toBe(Buffer.byteLength(activeContent, 'utf8'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('keeps backup strictly <= maxLogBytes when existing logFile exceeds 2 * maxLogBytes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-helper-rotate-big-'))
    const logFile = join(dir, 'web-server.log')
    const markerPath = join(dir, 'done.json')
    const lines = Array.from({ length: 60 }, (_, i) => `huge-line-${String(i).padStart(2, '0')}: 0123456789abcdef\n`)
    writeFileSync(logFile, lines.join(''), 'utf8')
    const maxLogBytes = 300
    expect(statSync(logFile).size).toBeGreaterThan(maxLogBytes * 2)

    const childScript = `
      const fs = require('node:fs');
      process.stdout.write('post-big-rotate-stdout\\n');
      fs.writeFileSync(process.argv[1], 'ok');
    `

    try {
      const parent = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 100)'], {
        stdio: 'ignore',
      })
      children.push(parent)

      const helper = spawn(process.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify({
        parentPid: parent.pid,
        execPath: process.execPath,
        execArgv: [],
        args: ['-e', childScript, markerPath],
        cwd: dir,
        timeoutMs: 5_000,
        logFile,
        activeLogEnvName: RESPAWN_ACTIVE_LOG_ENV,
        maxLogBytes,
        maxLogBackups: 2,
      })], {
        stdio: 'ignore',
      })
      children.push(helper)

      expect(await waitForExit(helper)).toBe(0)
      await waitForFile(markerPath)
      await vi.waitFor(() => {
        expect(readFileSync(logFile, 'utf8')).toContain('post-big-rotate-stdout')
      })

      const backup = readFileSync(`${logFile}.1`)
      expect(backup.length).toBeLessThanOrEqual(maxLogBytes)
      expect(backup.toString('utf8').startsWith('huge-line-')).toBe(true)
      expect(backup.toString('utf8').endsWith(lines[lines.length - 1]!)).toBe(true)
      if (process.platform !== 'win32') {
        expect(statSync(`${logFile}.1`).mode & 0o777).toBe(0o600)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('skips rotation and does not rename symlink target when logFile is a symlink', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-restart-helper-symlink-'))
    const targetFile = join(dir, 'target.log')
    const logFile = join(dir, 'web-server.log')
    const markerPath = join(dir, 'done.json')
    const targetContent = 'keep-target-intact\n'.repeat(30)
    writeFileSync(targetFile, targetContent, 'utf8')
    symlinkSync(targetFile, logFile)
    const childScript = `
      const fs = require('node:fs');
      process.stdout.write('through-symlink-stdout\\n');
      fs.writeFileSync(process.argv[1], 'ok');
    `

    try {
      const parent = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 100)'], {
        stdio: 'ignore',
      })
      children.push(parent)

      const helper = spawn(process.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify({
        parentPid: parent.pid,
        execPath: process.execPath,
        execArgv: [],
        args: ['-e', childScript, markerPath],
        cwd: dir,
        timeoutMs: 5_000,
        logFile,
        activeLogEnvName: RESPAWN_ACTIVE_LOG_ENV,
        maxLogBytes: 128,
        maxLogBackups: 2,
      })], {
        stdio: 'ignore',
      })
      children.push(helper)

      expect(await waitForExit(helper)).toBe(0)
      await waitForFile(markerPath)
      await vi.waitFor(() => {
        expect(readFileSync(targetFile, 'utf8')).toContain('through-symlink-stdout')
      })

      expect(existsSync(`${logFile}.1`)).toBe(false)
      expect(readFileSync(targetFile, 'utf8')).toContain('keep-target-intact')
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
  let savedPidFile: string | undefined
  let savedMetaFile: string | undefined
  let savedLogFile: string | undefined
  let savedEventLogFile: string | undefined
  let savedActiveLogFile: string | undefined
  let disposers: Array<() => void> = []

  beforeEach(() => {
    authDir = mkdtempSync(join(tmpdir(), 'dsh-web-auth-restart-'))
    process.env.DSH_WEB_AUTH_FILE = join(authDir, 'web-auth.json')
    savedRestartMode = process.env.DSH_WEB_RESTART_MODE
    savedExitCode = process.env.DSH_WEB_RESTART_EXIT_CODE
    savedPidFile = process.env.DSH_WEB_PID_FILE
    savedMetaFile = process.env.DSH_WEB_META_FILE
    savedLogFile = process.env.DSH_WEB_LOG_FILE
    savedEventLogFile = process.env.DSH_WEB_EVENT_LOG_FILE
    savedActiveLogFile = process.env[RESPAWN_ACTIVE_LOG_ENV]
    process.env.DSH_WEB_PID_FILE = join(authDir, 'web-server.pid')
    process.env.DSH_WEB_META_FILE = join(authDir, 'web-server.json')
    process.env.DSH_WEB_LOG_FILE = join(authDir, 'web-server.log')
    process.env.DSH_WEB_EVENT_LOG_FILE = join(authDir, 'web-auth-events.jsonl')
    delete process.env[RESPAWN_ACTIVE_LOG_ENV]
    // Never spawn a real respawn helper from the auth wiring suite.
    process.env.DSH_WEB_RESTART_MODE = 'exit'
    delete process.env.DSH_WEB_RESTART_EXIT_CODE
    disposers = []
    authInternals.resetLoginFailures()
  })

  afterEach(() => {
    while (disposers.length > 0) {
      disposers.pop()!()
    }
    delete process.env.DSH_WEB_AUTH_FILE
    if (savedRestartMode === undefined) delete process.env.DSH_WEB_RESTART_MODE
    else process.env.DSH_WEB_RESTART_MODE = savedRestartMode
    if (savedExitCode === undefined) delete process.env.DSH_WEB_RESTART_EXIT_CODE
    else process.env.DSH_WEB_RESTART_EXIT_CODE = savedExitCode
    if (savedPidFile === undefined) delete process.env.DSH_WEB_PID_FILE
    else process.env.DSH_WEB_PID_FILE = savedPidFile
    if (savedMetaFile === undefined) delete process.env.DSH_WEB_META_FILE
    else process.env.DSH_WEB_META_FILE = savedMetaFile
    if (savedLogFile === undefined) delete process.env.DSH_WEB_LOG_FILE
    else process.env.DSH_WEB_LOG_FILE = savedLogFile
    if (savedEventLogFile === undefined) delete process.env.DSH_WEB_EVENT_LOG_FILE
    else process.env.DSH_WEB_EVENT_LOG_FILE = savedEventLogFile
    if (savedActiveLogFile === undefined) delete process.env[RESPAWN_ACTIVE_LOG_ENV]
    else process.env[RESPAWN_ACTIVE_LOG_ENV] = savedActiveLogFile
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

  it('preserves startedAt across a reload that disposes the old effect before re-activating', async () => {
    const first = fakeAuthContext({ bindHost: '0.0.0.0', appExit: vi.fn() })
    const startedAt = readRuntimeState().meta?.startedAt
    expect(startedAt).toBeDefined()
    await new Promise((resolve) => setTimeout(resolve, 10))
    // Real HMR reload disposes the old fiber first; the effect cleanup clears
    // both runtime files before the new fiber's apply runs.
    first.dispose()
    expect(readRuntimeState().meta).toBeUndefined()

    const second = fakeAuthContext({ bindHost: '0.0.0.0', appExit: vi.fn() })
    expect(readRuntimeState().meta?.pid).toBe(process.pid)
    expect(readRuntimeState().meta?.startedAt).toBe(startedAt)
    second.dispose()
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

  it('writes PID/meta on apply when appExit is present, cleans them on dispose, and protects /api/remote/stop', async () => {
    registerCredentials('admin', 'secret1')
    const activeLog = join(authDir, 'respawn-active.log')
    process.env[RESPAWN_ACTIVE_LOG_ENV] = activeLog
    const appExit = vi.fn()
    const { routes, dispose } = fakeAuthContext({ bindHost: '127.0.0.1', appExit })
    disposers.push(dispose)

    const pidFile = resolvePidFile(process.env)
    const metaFile = resolveMetaFile(process.env)
    expect(existsSync(pidFile)).toBe(true)
    expect(existsSync(metaFile)).toBe(true)
    const snapshot = readRuntimeState(process.env, () => true)
    expect(snapshot.pid).toBe(process.pid)
    expect(snapshot.meta).toMatchObject({
      pid: process.pid,
      host: '127.0.0.1',
      port: 3080,
      logFile: activeLog,
    })

    const stopRoute = findRoute(routes, STOP_TRIGGER_PATH)
    expect(stopRoute.auth).toBe('required')

    const unauthRes = createMockResponse()
    await stopRoute.handler(
      mockRequest({
        method: 'POST',
        url: STOP_TRIGGER_PATH,
        ip: '192.0.2.60',
        headers: {
          host: 'dsh.example.com:3080',
          'content-type': 'application/json',
        },
      }),
      unauthRes.res,
    )
    expect(unauthRes.captured.statusCode).toBe(401)
    expect(appExit).not.toHaveBeenCalled()

    const authRes = createMockResponse()
    await stopRoute.handler(
      mockRequest({
        method: 'POST',
        url: STOP_TRIGGER_PATH,
        ip: '192.0.2.60',
        headers: {
          host: 'dsh.example.com:3080',
          'content-type': 'application/json',
          cookie: sessionCookie('admin'),
        },
      }),
      authRes.res,
    )
    expect(authRes.captured.statusCode).toBe(202)
    expect(parseJson(authRes.captured.body)).toMatchObject({ stopping: true })

    dispose()
    expect(existsSync(pidFile)).toBe(false)
    expect(existsSync(metaFile)).toBe(false)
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

describe('restart controller onEvent', () => {
  it('emits restart_triggered, restart_failed, stop_triggered, and stop_failed without breaking flow when onEvent throws', async () => {
    const events: Array<{ level: string; event: string; meta?: Record<string, string | number | boolean> }> = []
    const onEvent = (event: { level: 'info' | 'error'; event: string; message: string; meta?: Record<string, string | number | boolean> }) => {
      events.push({ level: event.level, event: event.event, meta: event.meta })
      throw new Error('event sink boom')
    }

    const req = () => mockRequest({
      method: 'POST',
      headers: { 'content-type': 'application/json', host: '127.0.0.1:3080' },
    })

    // 1) Successful restart (exit mode)
    const exitCodes: number[] = []
    const restartOk = createRestartController({
      getAppExit: () => (code) => { exitCodes.push(code) },
      getWebStartup: () => webStartupValues(),
      env: { DSH_WEB_RESTART_MODE: 'exit', DSH_WEB_RESTART_EXIT_CODE: '42' },
      exitDelayMs: 5,
      exitFallbackMs: 100,
      logger: { info: () => {}, error: () => {} },
      onEvent,
    })
    await restartOk.handleRestart(req(), createMockResponse().res)
    await vi.waitFor(() => expect(exitCodes).toEqual([42]))
    expect(events[0]).toEqual({ level: 'info', event: 'restart_triggered', meta: { mode: 'exit' } })

    // 2) Failed restart (appExit throws)
    const restartFail = createRestartController({
      getAppExit: () => () => { throw new Error('exit boom') },
      getWebStartup: () => webStartupValues(),
      env: { DSH_WEB_RESTART_MODE: 'exit' },
      exitDelayMs: 5,
      exitFallbackMs: 100,
      logger: { info: () => {}, error: () => {} },
      onEvent,
    })
    await restartFail.handleRestart(req(), createMockResponse().res)
    await vi.waitFor(() => expect(events.length).toBe(3))
    expect(events[2]).toEqual({ level: 'error', event: 'restart_failed', meta: { mode: 'exit', reason: 'exit boom' } })

    // 3) Successful stop
    const stopCodes: number[] = []
    const stopOk = createRestartController({
      getAppExit: () => (code) => { stopCodes.push(code) },
      getWebStartup: () => webStartupValues(),
      env: { DSH_WEB_RESTART_MODE: 'exit' },
      exitDelayMs: 5,
      exitFallbackMs: 100,
      logger: { info: () => {}, error: () => {} },
      onEvent,
    })
    await stopOk.handleStop(req(), createMockResponse().res)
    await vi.waitFor(() => expect(stopCodes).toEqual([0]))
    expect(events[3]).toEqual({ level: 'info', event: 'stop_triggered', meta: { mode: 'exit' } })

    // 4) Failed stop (appExit disappears before timer)
    let appExit: ((code: number) => void) | undefined = () => {}
    const stopFail = createRestartController({
      getAppExit: () => appExit,
      getWebStartup: () => webStartupValues(),
      env: { DSH_WEB_RESTART_MODE: 'exit' },
      exitDelayMs: 5,
      exitFallbackMs: 100,
      logger: { info: () => {}, error: () => {} },
      onEvent,
    })
    await stopFail.handleStop(req(), createMockResponse().res)
    appExit = undefined
    await vi.waitFor(() => expect(events.length).toBe(5))
    expect(events[4]).toEqual({ level: 'error', event: 'stop_failed', meta: { mode: 'exit', reason: 'missing_app_exit' } })
  })
})
