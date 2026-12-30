import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { createHash, createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { PassThrough } from 'node:stream'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import { apply, internals as authInternals, type WebAuthService } from '../src/auth.ts'
import {
  registerCredentials,
  signSession,
  hardenCredentialFilePermissions,
  changePassword,
  changeUsername,
  getSessionSecret,
  getUsername,
  getRequireLoopbackLogin,
  setRequireLoopbackLogin,
  getSlideVerification,
  setSlideVerification,
  getSessionMaxAgeDays,
  setSessionMaxAgeDays,
  normalizeUsername,
  validateCredentials,
  internals,
} from '../src/credential-store.ts'
import { internals as sliderInternals } from '../src/slider/index.ts'
import { secretFingerprint } from '../src/session-store.ts'
import { MAX_ANSWER_Y, TOLERANCE } from '../src/slider/challenge.ts'

let authFile: string
let authDir: string
let savedEventLogFile: string | undefined
let savedUpgradeFile: string | undefined
let savedUpgradeLogFile: string | undefined

beforeEach(() => {
  authDir = mkdtempSync(join(tmpdir(), 'dsh-web-auth-'))
  authFile = join(authDir, 'web-auth.json')
  process.env.DSH_WEB_AUTH_FILE = authFile
  savedEventLogFile = process.env.DSH_WEB_EVENT_LOG_FILE
  process.env.DSH_WEB_EVENT_LOG_FILE = join(authDir, 'web-auth-events.jsonl')
  savedUpgradeFile = process.env.DSH_WEB_UPGRADE_FILE
  savedUpgradeLogFile = process.env.DSH_WEB_UPGRADE_LOG_FILE
  process.env.DSH_WEB_UPGRADE_FILE = join(authDir, 'web-dsh-upgrade.json')
  process.env.DSH_WEB_UPGRADE_LOG_FILE = join(authDir, 'web-dsh-upgrade.log')
  // The limiters are module-global, so without this every test would inherit
  // the failures of the ones before it — and the aggregate counter would trip
  // somewhere in the middle of the file.
  authInternals.resetLoginFailures()
})

afterEach(() => {
  delete process.env.DSH_WEB_AUTH_FILE
  if (savedEventLogFile === undefined) delete process.env.DSH_WEB_EVENT_LOG_FILE
  else process.env.DSH_WEB_EVENT_LOG_FILE = savedEventLogFile
  if (savedUpgradeFile === undefined) delete process.env.DSH_WEB_UPGRADE_FILE
  else process.env.DSH_WEB_UPGRADE_FILE = savedUpgradeFile
  if (savedUpgradeLogFile === undefined) delete process.env.DSH_WEB_UPGRADE_LOG_FILE
  else process.env.DSH_WEB_UPGRADE_LOG_FILE = savedUpgradeLogFile
  rmSync(authDir, { recursive: true, force: true })
})

/** Fake context that records every registered route for handler-level tests. */
function fakeWebAuthContext(bindHost: string, preRegistered: WebRoute[] = [], credentials?: unknown, preFallback?: WebRoute['handler'], protocol?: string) {
  const provided = new Map<string, unknown>()
  const routes: WebRoute[] = []
  const webServer = {
    host: bindHost,
    port: 3080,
    // The 0.2.1-line listener protocol; absent on the 0.2.0 line, where the
    // auth plugin must read it as "not secure" (plain HTTP).
    ...protocol !== undefined && { protocol },
    exact: new Map<string, WebRoute>(),
    prefixes: new Map<string, WebRoute>(),
    upgrades: new Map<string, { path: string; auth?: WebRoute['auth']; handler: (req: unknown, socket: unknown, head: unknown, peer?: unknown) => unknown }>(),
    fallback: preFallback,
    register: (route: WebRoute) => {
      routes.push(route)
      const table = route.kind === 'exact' ? webServer.exact : webServer.prefixes
      table.set(route.path, route)
      return () => {}
    },
    registerUpgrade: (route: { path: string; auth?: WebRoute['auth']; handler: (req: unknown, socket: unknown, head: unknown, peer?: unknown) => unknown }) => {
      webServer.upgrades.set(route.path, route)
      return () => {}
    },
    registerFallback: (handler: WebRoute['handler']) => {
      webServer.fallback = handler
      return () => { webServer.fallback = undefined }
    },
    tapIndex: () => {},
  }
  // Routes already registered before web-auth activated (a third-party
  // plugin that won the activation race): they live in the route tables and
  // must be wrapped retroactively.
  for (const route of preRegistered) {
    webServer.prefixes.set(route.path, route)
    routes.push(route)
  }
  // Real cordis accumulates listeners per event and disposes by listener
  // identity (vendor/cordis/src/events.ts) — mirror both, so a second
  // listener for the same event cannot be silently dropped here.
  const listeners = new Map<string, Array<(...args: never[]) => unknown>>()
  const ctx = {
    get: (key: string) => {
      if (key === 'webStartup') return { trustedHosts: [] }
      if (key === 'credentials') return credentials
      return undefined
    },
    provide: (key: string, value: unknown) => { provided.set(key, value) },
    effect: (fn: () => void) => { fn() },
    on: (name: string, listener: (...args: never[]) => unknown) => {
      const list = listeners.get(name) ?? []
      list.push(listener)
      listeners.set(name, list)
      return () => {
        const index = list.indexOf(listener)
        if (index >= 0) list.splice(index, 1)
      }
    },
    webServer,
    logger: { info: () => {}, warn: () => {} },
  } as unknown as Context
  apply(ctx, {})
  return {
    auth: provided.get('webAuth') as WebAuthService,
    routes,
    webServer,
    listeners,
  }
}

/**
 * A bare request with a session cookie.
 *
 * Defaults to a genuine loopback request (loopback peer address *and*
 * loopback `Host`), which is the case that is implicitly trusted.
 * @param cookie - full `Cookie` header value.
 * @param opts - peer address and `Host` of the caller.
 */
function requestWithCookie(cookie?: string, opts: { ip?: string; host?: string } = {}): IncomingMessage {
  const headers: Record<string, string> = { host: opts.host ?? '127.0.0.1:3080' }
  if (cookie !== undefined) headers.cookie = cookie
  return {
    headers,
    socket: { remoteAddress: opts.ip ?? '127.0.0.1' },
  } as unknown as IncomingMessage
}

/** Build a valid signed session cookie (full Cookie header value). */
function sessionCookie(username: string, ttlSec = 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec
  const payload = JSON.stringify({ u: username, e: exp })
  const sig = signSession(payload)
  if (sig === undefined) throw new Error('session signing unavailable')
  return `dsh_sid=${Buffer.from(payload, 'utf8').toString('base64url')}.${sig}`
}

// ── handler-level helpers ────────────────────────────────────────────────────

function findRoute(routes: WebRoute[], path: string): WebRoute {
  const route = routes.find((r) => r.path === path)
  if (route === undefined) throw new Error(`route not found: ${path}`)
  return route
}

interface CapturedResponse {
  statusCode: number
  body: string
  setCookie?: string
  setCookies?: string[]
  location?: string
  contentType?: string
  retryAfter?: string
  cacheControl?: string
}

function jsonResponseCapture() {
  const captured: CapturedResponse = { statusCode: 0, body: '' }
  const res = {
    writeHead: (code: number, headers?: Record<string, string | string[]>) => {
      captured.statusCode = code
      if (headers !== undefined) {
        if (typeof headers.location === 'string') captured.location = headers.location
        if (typeof headers['content-type'] === 'string') captured.contentType = headers['content-type']
        if (typeof headers['retry-after'] === 'string') captured.retryAfter = headers['retry-after']
        if (typeof headers['cache-control'] === 'string') captured.cacheControl = headers['cache-control']
        const value = headers['set-cookie']
        if (Array.isArray(value)) {
          captured.setCookies = [...value]
          captured.setCookie = value[0]
        } else if (typeof value === 'string') {
          captured.setCookie = value
          captured.setCookies = [value]
        }
      }
    },
    end: (body?: string) => { captured.body = body ?? '' },
    getHeader: (name: string) => {
      if (name === 'set-cookie') return captured.setCookies
      return undefined
    },
    setHeader: () => {},
  } as unknown as ServerResponse
  return { captured, res }
}

/** A request stream with a JSON body and a fixed socket address. */
function jsonRequest(method: string, body: unknown, opts: { ip?: string; host?: string; cookie?: string } = {}): IncomingMessage {
  const req = new PassThrough()
  Object.assign(req, {
    method,
    socket: { remoteAddress: opts.ip ?? '127.0.0.1' },
    headers: {
      host: opts.host ?? '127.0.0.1:3080',
      ...(opts.cookie !== undefined ? { cookie: opts.cookie } : {}),
      'content-type': 'application/json',
    },
  })
  req.end(Buffer.from(JSON.stringify(body), 'utf8'))
  return req as unknown as IncomingMessage
}

/** Register an upgrade route (wrapped by web-auth) for socket-tracking tests. */
function makeUpgradeRoute(webServer: { registerUpgrade: (route: { path: string; handler: () => void }) => () => void }, path: string): void {
  webServer.registerUpgrade({ path, handler: () => {} })
}

async function callEndpoint(routes: WebRoute[], path: string, body: unknown, ip: string): Promise<CapturedResponse> {
  const { captured, res } = jsonResponseCapture()
  await findRoute(routes, path).handler(jsonRequest('POST', body, { ip }), res)
  return captured
}

function sessionCookieHeader(captured: CapturedResponse): string {
  const header = captured.setCookies?.find((value) => value.startsWith('dsh_sid='))
  if (header === undefined) throw new Error('no dsh_sid cookie in response')
  return header.split(';')[0] ?? ''
}

async function callRoute(routes: WebRoute[], path: string, request: IncomingMessage): Promise<CapturedResponse> {
  const { captured, res } = jsonResponseCapture()
  await findRoute(routes, path).handler(request, res)
  return captured
}

// ── username normalization (issue #14) ───────────────────────────────────────

describe('normalizeUsername', () => {
  it('strips C0 control characters and DEL', () => {
    expect(normalizeUsername('draguide\u007F')).toBe('draguide')
    expect(normalizeUsername('\u0001admin\u0002')).toBe('admin')
    expect(normalizeUsername('a\u0000b\rc')).toBe('abc')
  })

  it('trims surrounding whitespace', () => {
    expect(normalizeUsername('  admin\t')).toBe('admin')
  })

  it('keeps internal spaces and non-ASCII characters', () => {
    expect(normalizeUsername('管 理 员')).toBe('管 理 员')
    expect(normalizeUsername('a b c')).toBe('a b c')
  })
})

// ── service-level tests (session semantics) ──────────────────────────────────

/** A request from a remote caller (LAN client or reverse-proxied browser). */
const remote = { ip: '192.0.2.70', host: 'dsh.example.com:3080' }

describe('web-auth service', () => {
  it('allows a loopback request without credentials', () => {
    const { auth } = fakeWebAuthContext('127.0.0.1')
    expect(auth.authenticate(requestWithCookie())).toBe(true)
  })

  it('requires a valid session cookie from a remote caller', () => {
    registerCredentials('admin', 'secret')
    const { auth } = fakeWebAuthContext('0.0.0.0')
    expect(auth.authenticate(requestWithCookie(undefined, remote))).toBe(false)
    expect(auth.authenticate(requestWithCookie('dsh_sid=forged.invalid', remote))).toBe(false)
  })

  it('accepts a valid session cookie from a remote caller', () => {
    registerCredentials('admin', 'secret')
    const { auth } = fakeWebAuthContext('0.0.0.0')
    expect(auth.authenticate(requestWithCookie(sessionCookie('admin'), remote))).toBe(true)
  })

  it('rejects an expired session cookie from a remote caller', () => {
    registerCredentials('admin', 'secret')
    const { auth } = fakeWebAuthContext('0.0.0.0')
    const expired = sessionCookie('admin', -60)
    expect(auth.authenticate(requestWithCookie(expired, remote))).toBe(false)
  })

  it('requires a session cookie from a loopback proxy forwarding a public Host', () => {
    // Reverse-proxy deployment: dsh binds 127.0.0.1, the proxy connects from
    // loopback but forwards its own public authority. Trusting the peer
    // address alone would let every proxy client in unauthenticated.
    registerCredentials('admin', 'secret')
    const { auth } = fakeWebAuthContext('127.0.0.1')
    const proxied = { ip: '127.0.0.1', host: 'dsh.example.com' }
    expect(auth.authenticate(requestWithCookie(undefined, proxied))).toBe(false)
    expect(auth.authenticate(requestWithCookie(sessionCookie('admin'), proxied))).toBe(true)
  })

  it('ignores a forged loopback Host from a remote peer', () => {
    // Host alone must never grant trust: a LAN peer can send any Host header.
    registerCredentials('admin', 'secret')
    const { auth } = fakeWebAuthContext('0.0.0.0')
    const forged = { ip: '192.0.2.71', host: '127.0.0.1:3080' }
    expect(auth.authenticate(requestWithCookie(undefined, forged))).toBe(false)
  })
})

// ── route wrapping coverage (all routes, retroactive + future) ───────────────

/** A plain GET request with configurable Host, session cookie and method. */
function httpRequest(opts: {
  url?: string
  host?: string
  cookie?: string
  ip?: string
  accept?: string
  method?: string
  headers?: Record<string, string>
}): IncomingMessage {
  const headers: Record<string, string> = {}
  if (opts.host !== undefined) headers.host = opts.host
  if (opts.cookie !== undefined) headers.cookie = opts.cookie
  if (opts.accept !== undefined) headers.accept = opts.accept
  if (opts.headers !== undefined) Object.assign(headers, opts.headers)
  return {
    headers,
    method: opts.method ?? 'GET',
    url: opts.url ?? '/',
    socket: { remoteAddress: opts.ip ?? '127.0.0.1' },
  } as unknown as IncomingMessage
}

describe('route wrapping coverage', () => {
  it('retroactively wraps a route registered before web-auth activated', async () => {
    registerCredentials('admin', 'secret1')
    const seenHosts: Array<string | undefined> = []
    const thirdParty: WebRoute = {
      kind: 'prefix',
      path: '/api/third-party',
      handler: async (req, res) => {
        seenHosts.push(req.headers.host)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true }))
      },
    }
    const { routes } = fakeWebAuthContext('0.0.0.0', [thirdParty])
    const route = findRoute(routes, '/api/third-party')

    // Remote caller + valid session: forwarded with the Host untouched (no
    // loopback rewriting in 0.1.2).
    const ok = jsonResponseCapture()
    await route.handler(
      httpRequest({ host: '192.168.5.216:3080', ip: '192.168.5.216', cookie: sessionCookie('admin') }),
      ok.res,
    )
    expect(ok.captured.statusCode).toBe(200)
    expect(seenHosts).toEqual(['192.168.5.216:3080'])

    // No session: rejected.
    const rejected = jsonResponseCapture()
    await route.handler(httpRequest({ host: '192.168.5.216:3080', ip: '192.168.5.216' }), rejected.res)
    expect(rejected.captured.statusCode).toBe(401)
  })

  it('leaves a dynamically registered /oauth/callback anonymous', async () => {
    // `@deepseek-ai/dsh-deepseek-account-platform` (base bundle) registers this
    // route with `ctx.effect(...)` for the duration of one DeepSeek-account
    // sign-in attempt. It arrives as a cross-site top-level navigation from the
    // provider: a browser that never held our `dsh_sid` (link opened elsewhere,
    // cookies cleared, another container) would be sent to /login and the
    // authorization code lost with it. It must therefore stay anonymous — the
    // route is already bound to a single-use `state` + PKCE verifier.
    registerCredentials('admin', 'secret1')
    const { webServer } = fakeWebAuthContext('0.0.0.0')
    const callback: WebRoute = {
      kind: 'exact',
      path: '/oauth/callback',
      handler: async (_req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain' })
        res.end('callback reached')
      },
    }
    webServer.register(callback)

    // Remote caller, no session, no native cookie: still reaches upstream.
    const reached = jsonResponseCapture()
    await callback.handler(
      httpRequest({ host: '192.168.5.216:3080', ip: '192.168.5.216', accept: 'text/html' }),
      reached.res,
    )
    expect(reached.captured.statusCode).toBe(200)
    expect(reached.captured.body).toBe('callback reached')
  })

  it('forwards a reverse-proxied caller with its public Host untouched', async () => {
    // dsh bound to 127.0.0.1 behind a proxy: the request arrives from
    // loopback but carries the public Host. The wrapper forwards it as-is —
    // the native cookie is minted under the public authority so upstream's
    // fence matches it (no Host rewriting in 0.1.2).
    registerCredentials('admin', 'secret1')
    const seenHosts: Array<string | undefined> = []
    const channel: WebRoute = {
      kind: 'prefix',
      path: '/api/third-party',
      handler: async (req, res) => {
        seenHosts.push(req.headers.host)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{}')
      },
    }
    const { routes } = fakeWebAuthContext('127.0.0.1', [channel])
    const route = findRoute(routes, '/api/third-party')
    const proxied = { host: 'dsh.example.com', ip: '127.0.0.1' }

    const ok = jsonResponseCapture()
    await route.handler(httpRequest({ ...proxied, cookie: sessionCookie('admin') }), ok.res)
    expect(ok.captured.statusCode).toBe(200)
    expect(seenHosts).toEqual(['dsh.example.com'])

    seenHosts.length = 0
    const rejected = jsonResponseCapture()
    await route.handler(httpRequest(proxied), rejected.res)
    expect(rejected.captured.statusCode).toBe(401)
    expect(seenHosts).toEqual([])
  })

  it('wraps non-/api routes such as /dsh-automation channels', async () => {
    registerCredentials('admin', 'secret1')
    const seenHosts: Array<string | undefined> = []
    const channel: WebRoute = {
      kind: 'prefix',
      path: '/dsh-automation',
      handler: async (req, res) => {
        seenHosts.push(req.headers.host)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{}')
      },
    }
    const { routes, webServer } = fakeWebAuthContext('0.0.0.0')
    // Register through the wrapped register (future routes).
    webServer.register(channel)
    const route = findRoute(routes, '/dsh-automation')
    const ok = jsonResponseCapture()
    await route.handler(
      httpRequest({ host: 'dsh.example.com:3080', ip: '192.0.2.72', cookie: sessionCookie('admin') }),
      ok.res,
    )
    expect(ok.captured.statusCode).toBe(200)
    expect(seenHosts).toEqual(['dsh.example.com:3080'])
  })

  it('wraps upgrade routes so WebSocket handshakes still require a session', async () => {
    registerCredentials('admin', 'secret1')
    const seenHosts: Array<string | undefined> = []
    const { webServer } = fakeWebAuthContext('0.0.0.0')
    webServer.registerUpgrade({
      path: '/api/events.mux',
      handler: (req) => {
        seenHosts.push((req as IncomingMessage).headers.host)
      },
    })
    const upgradeRoute = webServer.upgrades.get('/api/events.mux')
    expect(upgradeRoute).toBeDefined()

    // Remote caller + valid session: forwarded with the Host untouched.
    const socket = { end: () => {} } as unknown as Duplex
    upgradeRoute!.handler(
      httpRequest({ host: 'dsh.example.com:3080', ip: '192.0.2.73', cookie: sessionCookie('admin') }),
      socket,
      Buffer.alloc(0),
    )
    expect(seenHosts).toEqual(['dsh.example.com:3080'])

    // No session: refused.
    seenHosts.length = 0
    upgradeRoute!.handler(
      httpRequest({ host: 'dsh.example.com:3080', ip: '192.0.2.73' }),
      socket,
      Buffer.alloc(0),
    )
    expect(seenHosts).toEqual([])
  })

  /**
   * Issue #62. dsh 0.2.3+ resolves a route's `auth` rule BEFORE dispatch and
   * runs an `anonymous` route without a Peer: the route owner validates the
   * caller itself (upstream's `/connect` checks the launch token; the
   * remote-connection `/pairing/*` handlers check a pairing ticket). Our
   * session wrapper used to answer those requests first, so an anonymous LAN
   * caller got 302 `/login` (navigation) or 401 (API) and the official entry
   * points became unreachable without our cookie.
   */
  it('leaves a host-declared anonymous route to its owner', async () => {
    registerCredentials('admin', 'secret1')
    let calls = 0
    let seenPeer: unknown
    const { routes, webServer } = fakeWebAuthContext('0.0.0.0')
    webServer.register({
      kind: 'exact',
      path: '/connect',
      auth: 'anonymous',
      handler: async (_req, res, peer) => {
        calls += 1
        seenPeer = peer
        res.writeHead(401, { 'content-type': 'text/plain' })
        res.end('unauthorized')
      },
    })

    // Remote navigation with no session: the owner's own 401, not our 302.
    // The trailing Peer argument must survive the exemption branch too (the
    // 0.2.3 "lost peer -> stuck on Reconnecting" bug class).
    const peer = { marker: 'anonymous-peer' }
    const reached = jsonResponseCapture()
    await findRoute(routes, '/connect').handler(
      httpRequest({ host: 'dsh.example.com:3080', ip: '192.0.2.80', accept: 'text/html' }),
      reached.res,
      peer as never,
    )
    expect(reached.captured.statusCode).toBe(401)
    expect(reached.captured.body).toBe('unauthorized')
    expect(reached.captured.location).toBeUndefined()
    expect(calls).toBe(1)
    expect(seenPeer).toBe(peer)
  })

  it('retroactively exempts a host-declared anonymous route', async () => {
    registerCredentials('admin', 'secret1')
    let calls = 0
    const thirdParty: WebRoute = {
      kind: 'prefix',
      path: '/a2a',
      auth: 'anonymous',
      handler: async (_req, res) => {
        calls += 1
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"ok":true}')
      },
    }
    const { routes } = fakeWebAuthContext('0.0.0.0', [thirdParty])

    // Remote caller, no session, no native cookie: reaches the owner.
    const reached = jsonResponseCapture()
    await findRoute(routes, '/a2a').handler(
      httpRequest({ host: 'dsh.example.com:3080', ip: '192.0.2.81' }),
      reached.res,
    )
    expect(reached.captured.statusCode).toBe(200)
    expect(calls).toBe(1)
  })

  it('keeps an explicitly required route behind the session wall', async () => {
    registerCredentials('admin', 'secret1')
    let calls = 0
    const { routes, webServer } = fakeWebAuthContext('0.0.0.0')
    webServer.register({
      kind: 'exact',
      path: '/gated',
      auth: 'required',
      handler: async (_req, res) => {
        calls += 1
        res.writeHead(200)
        res.end()
      },
    })

    const rejected = jsonResponseCapture()
    await findRoute(routes, '/gated').handler(
      httpRequest({ host: 'dsh.example.com:3080', ip: '192.0.2.82', accept: 'text/html' }),
      rejected.res,
    )
    expect(rejected.captured.statusCode).toBe(302)
    expect(rejected.captured.location).toBe('/login')
    expect(calls).toBe(0)
  })

  it('resolves an auth selector for the current request', async () => {
    registerCredentials('admin', 'secret1')
    let calls = 0
    const seenRequests: Array<{ method?: string; transport: string; pathname: string; socket: unknown }> = []
    const { routes, webServer } = fakeWebAuthContext('0.0.0.0')
    webServer.register({
      kind: 'exact',
      path: '/selective',
      // Upstream's contract allows a synchronous per-request selector; only
      // the anonymous resolution may skip our session layer.
      auth: (request) => {
        seenRequests.push({
          method: request.method,
          transport: request.transport,
          pathname: request.url.pathname,
          socket: request.socket,
        })
        return request.method === 'GET' ? 'anonymous' : 'required'
      },
      handler: async (_req, res) => {
        calls += 1
        res.writeHead(200)
        res.end()
      },
    })
    const route = findRoute(routes, '/selective')

    const reached = jsonResponseCapture()
    const getReq = httpRequest({ url: '/selective', host: 'dsh.example.com:3080', ip: '192.0.2.83' })
    await route.handler(getReq, reached.res)
    expect(reached.captured.statusCode).toBe(200)
    expect(calls).toBe(1)
    expect(seenRequests[0]).toEqual({
      method: 'GET',
      transport: 'http',
      pathname: '/selective',
      socket: getReq.socket,
    })

    const rejected = jsonResponseCapture()
    await route.handler(
      httpRequest({ method: 'POST', host: 'dsh.example.com:3080', ip: '192.0.2.83' }),
      rejected.res,
    )
    expect(rejected.captured.statusCode).toBe(401)
    expect(calls).toBe(1)
  })

  it('leaves a host-declared anonymous upgrade route to its owner', async () => {
    registerCredentials('admin', 'secret1')
    let calls = 0
    let seenPeer: unknown
    const seenTransports: string[] = []
    const { webServer } = fakeWebAuthContext('0.0.0.0')
    webServer.registerUpgrade({
      path: '/anonymous.mux',
      // The upgrade path resolves the same rule, with `transport: 'upgrade'`.
      auth: (request) => {
        seenTransports.push(request.transport)
        return 'anonymous'
      },
      handler: (_req, _socket, _head, peer) => {
        calls += 1
        seenPeer = peer
      },
    })
    const upgradeRoute = webServer.upgrades.get('/anonymous.mux')
    expect(upgradeRoute).toBeDefined()

    // No session: the owner negotiates the protocol itself.
    const socket = { end: () => {} } as unknown as Duplex
    const peer = { marker: 'upgrade-peer' }
    upgradeRoute!.handler(
      httpRequest({ host: 'dsh.example.com:3080', ip: '192.0.2.84' }),
      socket,
      Buffer.alloc(0),
      peer,
    )
    expect(calls).toBe(1)
    expect(seenPeer).toBe(peer)
    expect(seenTransports).toEqual(['upgrade'])
  })

  it('treats a throwing auth selector as protected', async () => {
    registerCredentials('admin', 'secret1')
    let calls = 0
    const { routes, webServer } = fakeWebAuthContext('0.0.0.0')
    webServer.register({
      kind: 'exact',
      path: '/broken-selector',
      auth: () => {
        throw new Error('selector exploded')
      },
      handler: async (_req, res) => {
        calls += 1
        res.writeHead(200)
        res.end()
      },
    })

    // Fail closed: an unresolvable rule must not open the route by accident.
    const rejected = jsonResponseCapture()
    await findRoute(routes, '/broken-selector').handler(
      httpRequest({ host: 'dsh.example.com:3080', ip: '192.0.2.85', accept: 'text/html' }),
      rejected.res,
    )
    expect(rejected.captured.statusCode).toBe(302)
    expect(rejected.captured.location).toBe('/login')
    expect(calls).toBe(0)
  })
})

// ── native browser-auth cookie bridge (dsh 0.1.2) ───────────────────────────
//
// Upstream signs its own `dsh-auth-<sha256(authority)>` cookie with a secret
// in the credentials service. A caller our session layer trusts (valid
// `dsh_sid` or genuine loopback) but that upstream does not know yet must be
// handed that cookie; the bridge mints it with a 200 bounce document for page
// navigations (a 3xx mint is replayed on every hop until
// ERR_TOO_MANY_REDIRECTS in Safari/Firefox) and hands it out directly in the
// login-family responses.

/** A fixed 32-byte secret for the fake credentials provider. */
const FAKE_BROWSER_SECRET = Buffer.alloc(32, 7).toString('base64url')

/** A fake credentials provider returning a fixed browser-session grant. */
function fakeCredentials(record: unknown = { kind: 'grant', payload: { version: 1, secret: FAKE_BROWSER_SECRET } }) {
  return { readRecord: async () => record }
}

/** Decode and verify a minted native cookie, returning its payload. */
function expectValidNativeCookie(setCookie: string): { authority: string; issuedAt: number; expiresAt: number } {
  const value = setCookie.split(';')[0]!.split('=').slice(1).join('=')
  const [version, body, signature] = value.split('.')
  expect(version).toBe('v1')
  const expected = createHmac('sha256', Buffer.from(FAKE_BROWSER_SECRET, 'base64url'))
    .update(body ?? '')
    .digest('base64url')
  expect(signature).toBe(expected)
  const payload = JSON.parse(Buffer.from(body ?? '', 'base64url').toString('utf8'))
  return payload
}

describe('connection/request waterfall gate', () => {
  type WaterfallListener = (req: IncomingMessage, res: ServerResponse, next: () => Promise<void>) => Promise<void>

  /** The shared-API session listener web-auth registered on the events bus. */
  function waterfallGate(listeners: Map<string, Array<(...args: never[]) => unknown>>): WaterfallListener {
    const list = listeners.get('connection/request') ?? []
    if (list.length === 0) throw new Error('connection/request listener not registered')
    return list[0] as WaterfallListener
  }

  it('registers the shared-API gate on the events bus', () => {
    const { listeners } = fakeWebAuthContext('0.0.0.0')
    expect((listeners.get('connection/request') ?? []).length).toBe(1)
  })

  it('vetoes a session-less remote request before the bridge', async () => {
    const { listeners } = fakeWebAuthContext('0.0.0.0')
    const gate = waterfallGate(listeners)
    const { captured, res } = jsonResponseCapture()
    let bridged = false
    await gate(
      httpRequest({ host: '192.168.5.216:3080', ip: '192.168.5.216', method: 'POST' }),
      res,
      async () => { bridged = true },
    )
    expect(bridged).toBe(false)
    expect(captured.statusCode).toBe(401)
    expect(JSON.parse(captured.body)).toEqual({ error: 'unauthorized' })
  })

  it('rejects a native-cookie-only request — the cookie is not a session', async () => {
    // Upstream admission (trust fence + native-cookie check) has already
    // accepted this request by the time the waterfall fires; the entire point
    // of the gate is that it still dies here, so a leaked 30-day stateless
    // cookie never becomes API access without a revocable `dsh_sid`.
    const { listeners } = fakeWebAuthContext('0.0.0.0')
    const gate = waterfallGate(listeners)
    const { captured, res } = jsonResponseCapture()
    let bridged = false
    await gate(
      httpRequest({
        host: '192.168.5.216:3080',
        ip: '192.168.5.216',
        method: 'POST',
        cookie: 'dsh-auth-bIj9JGMIe1tJS8faTbR0ZZA4xQYFj=v1.eyJ2ZXJzaW9uIjoxfQ.c2lnbmF0dXJl',
      }),
      res,
      async () => { bridged = true },
    )
    expect(bridged).toBe(false)
    expect(captured.statusCode).toBe(401)
  })

  it('delegates a request with a live session to the bridge', async () => {
    registerCredentials('admin', 'secret1')
    const { listeners } = fakeWebAuthContext('0.0.0.0')
    const gate = waterfallGate(listeners)
    const { captured, res } = jsonResponseCapture()
    let bridged = false
    await gate(
      httpRequest({ host: '192.168.5.216:3080', ip: '192.168.5.216', method: 'POST', cookie: sessionCookie('admin') }),
      res,
      async () => { bridged = true },
    )
    expect(bridged).toBe(true)
    // next() ran (bridge reached) and the gate wrote nothing.
    expect(captured.statusCode).toBe(0)
  })

  it('delegates a genuine loopback request', async () => {
    const { listeners } = fakeWebAuthContext('127.0.0.1')
    const gate = waterfallGate(listeners)
    const { captured, res } = jsonResponseCapture()
    let bridged = false
    await gate(
      httpRequest({ host: '127.0.0.1:3080', ip: '127.0.0.1', method: 'POST' }),
      res,
      async () => { bridged = true },
    )
    expect(bridged).toBe(true)
    // next() ran (bridge reached) and the gate wrote nothing.
    expect(captured.statusCode).toBe(0)
  })

  it('holds the line from loopback once requireLoopbackLogin is on', async () => {
    registerCredentials('admin', 'secret1')
    setRequireLoopbackLogin(true)
    const { listeners } = fakeWebAuthContext('127.0.0.1')
    const gate = waterfallGate(listeners)
    const { captured, res } = jsonResponseCapture()
    let bridged = false
    await gate(
      httpRequest({ host: '127.0.0.1:3080', ip: '127.0.0.1', method: 'POST' }),
      res,
      async () => { bridged = true },
    )
    expect(bridged).toBe(false)
    expect(captured.statusCode).toBe(401)
  })
})

describe('native browser-auth cookie bridge', () => {
  /** A downstream handler echoing success (mimics an authenticated page route). */
  const okPage: WebRoute = {
    kind: 'exact',
    path: '/app',
    handler: async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<html></html>')
    },
  }

  it('mints the native cookie with a 200 bounce for an authenticated page navigation', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage], fakeCredentials())
    const route = findRoute(routes, '/app')
    const { captured, res } = jsonResponseCapture()
    await route.handler(
      httpRequest({
        url: '/app',
        host: '192.168.5.216:3080',
        ip: '192.168.5.216',
        accept: 'text/html',
        cookie: sessionCookie('admin'),
      }),
      res,
    )
    expect(captured.statusCode).toBe(200)
    expect(captured.location).toBeUndefined()
    expect(captured.contentType).toBe('text/html; charset=utf-8')
    expect(captured.body).toContain('<meta http-equiv="refresh" content="0;url=/app">')
    expect(captured.setCookies).toHaveLength(1)
    const payload = expectValidNativeCookie(captured.setCookie ?? '')
    // The cookie is bound to the caller's own authority, never a loopback one.
    expect(payload.authority).toBe('192.168.5.216:3080')
    // Plain-HTTP cookies stay byte-identical to the historical form.
    expect(captured.setCookie).not.toContain('; Secure')
  })

  it('mints the native cookie with a 200 bounce for a real browser navigation', async () => {
    // Browsers send `Sec-Fetch-Mode: navigate` on page navigations; the
    // Accept-header fallback only covers clients that omit it. Both must
    // land on the 200 bounce, never a 3xx that Safari/Firefox replay into
    // ERR_TOO_MANY_REDIRECTS (issue #30).
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage], fakeCredentials())
    const route = findRoute(routes, '/app')
    const { captured, res } = jsonResponseCapture()
    await route.handler(
      httpRequest({
        url: '/app',
        host: '192.168.5.216:3080',
        ip: '192.168.5.216',
        cookie: sessionCookie('admin'),
        headers: { 'sec-fetch-mode': 'navigate' },
      }),
      res,
    )
    expect(captured.statusCode).toBe(200)
    expect(captured.location).toBeUndefined()
    expect(captured.contentType).toBe('text/html; charset=utf-8')
    expect(captured.body).toContain('<meta http-equiv="refresh" content="0;url=/app">')
    // The JS path replaces (no history entry); the meta refresh is its
    // no-JS fallback.
    expect(captured.body).toContain('location.replace("/app")')
    expectValidNativeCookie(captured.setCookie ?? '')
  })

  it('mints the native cookie with a 200 bounce for an iframe navigation', async () => {
    // `nested-navigate` is a real navigation (frame documents) and hits the
    // same redirect-replay trap as a top-level one, so it gets the bounce
    // too: a 303 inside a frame loops to ERR_TOO_MANY_REDIRECTS just the
    // same, reachable whenever a cross-site page embeds this origin.
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage], fakeCredentials())
    const route = findRoute(routes, '/app')
    const { captured, res } = jsonResponseCapture()
    await route.handler(
      httpRequest({
        url: '/app',
        host: 'dsh.example.com',
        ip: '192.0.2.90',
        cookie: sessionCookie('admin'),
        headers: { 'sec-fetch-mode': 'nested-navigate' },
      }),
      res,
    )
    expect(captured.statusCode).toBe(200)
    expect(captured.location).toBeUndefined()
    expect(captured.body).toContain('<meta http-equiv="refresh" content="0;url=/app">')
    expectValidNativeCookie(captured.setCookie ?? '')
  })

  it('never bounces to an off-origin target (absolute-form request targets)', async () => {
    // An absolute-form request target (`GET http://evil/...`) or a
    // protocol-relative one (`GET //evil/...`) must not turn the mint into
    // an open redirect: both the bounce and the 303 stay on this origin.
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage], fakeCredentials())
    const route = findRoute(routes, '/app')

    const navigated = jsonResponseCapture()
    await route.handler(
      httpRequest({
        url: 'http://evil.example/steal',
        host: 'dsh.example.com',
        ip: '192.0.2.90',
        cookie: sessionCookie('admin'),
        headers: { 'sec-fetch-mode': 'navigate' },
      }),
      navigated.res,
    )
    expect(navigated.captured.statusCode).toBe(200)
    expect(navigated.captured.body).toContain('content="0;url=/"')
    expect(navigated.captured.body).not.toContain('evil.example')

    const fetched = jsonResponseCapture()
    await route.handler(
      httpRequest({
        url: '//evil.example/steal',
        host: 'dsh.example.com',
        ip: '192.0.2.90',
        cookie: sessionCookie('admin'),
      }),
      fetched.res,
    )
    expect(fetched.captured.statusCode).toBe(303)
    expect(fetched.captured.location).toBe('/')
    expectValidNativeCookie(fetched.captured.setCookie ?? '')

    const backslash = jsonResponseCapture()
    await route.handler(
      httpRequest({
        url: '/\\evil.example/steal',
        host: 'dsh.example.com',
        ip: '192.0.2.90',
        cookie: sessionCookie('admin'),
        headers: { 'sec-fetch-mode': 'navigate' },
      }),
      backslash.res,
    )
    expect(backslash.captured.statusCode).toBe(200)
    expect(backslash.captured.body).toContain('content="0;url=/"')
    expect(backslash.captured.body).not.toContain('evil.example')
  })

  it('mints the native cookie for a genuine loopback caller (local browser)', async () => {
    // No credentials registered at all: the loopback caller is implicitly
    // trusted, and the bridge lets its very next request clear upstream.
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage], fakeCredentials())
    const route = findRoute(routes, '/app')
    const { captured, res } = jsonResponseCapture()
    await route.handler(
      httpRequest({ url: '/app', host: '127.0.0.1:3080', ip: '127.0.0.1', accept: 'text/html' }),
      res,
    )
    expect(captured.statusCode).toBe(200)
    expect(captured.body).toContain('<meta http-equiv="refresh" content="0;url=/app">')
    const payload = expectValidNativeCookie(captured.setCookie ?? '')
    expect(payload.authority).toBe('127.0.0.1:3080')
  })

  it('forwards a caller that already holds the native cookie', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage], fakeCredentials())
    const route = findRoute(routes, '/app')
    // The native cookie name derives from the authority: sha256 over the
    // URL-normalized host, base64url, prefixed with dsh-auth-.
    const authority = new URL('http://dsh.example.com').host
    const name = `dsh-auth-${createHash('sha256').update(authority).digest('base64url')}`
    const native = `${name}=v1.placeholder.sig`
    const { captured, res } = jsonResponseCapture()
    await route.handler(
      httpRequest({
        host: 'dsh.example.com',
        ip: '192.0.2.80',
        accept: 'text/html',
        cookie: `${sessionCookie('admin')}; ${native}`,
      }),
      res,
    )
    expect(captured.statusCode).toBe(200)
  })

  it('does not mint while the upstream signing secret is absent', async () => {
    registerCredentials('admin', 'secret1')
    const noSecretProvider = { readRecord: async () => undefined }
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage], noSecretProvider)
    const route = findRoute(routes, '/app')
    const { captured, res } = jsonResponseCapture()
    await route.handler(
      httpRequest({
        host: 'dsh.example.com',
        ip: '192.0.2.81',
        accept: 'text/html',
        cookie: sessionCookie('admin'),
      }),
      res,
    )
    // Secret not ready yet: forwarded as-is; the next request retries.
    expect(captured.statusCode).toBe(200)
  })

  it('forwards non-navigations without a 303 hop (RPC must not become GET)', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage], fakeCredentials())
    const route = findRoute(routes, '/app')
    const { captured, res } = jsonResponseCapture()
    // POST (no accept header, no sec-fetch-mode): forwarded untouched even
    // without the native cookie — a redirect would turn the RPC into a GET.
    await route.handler(
      httpRequest({
        url: '/app',
        host: 'dsh.example.com',
        ip: '192.0.2.82',
        cookie: sessionCookie('admin'),
        method: 'POST',
      }),
      res,
    )
    expect(captured.statusCode).toBe(200)
  })

  it('redirects an unauthenticated page navigation to /login', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage])
    const route = findRoute(routes, '/app')
    const { captured, res } = jsonResponseCapture()
    await route.handler(
      httpRequest({ url: '/app', host: 'dsh.example.com', ip: '192.0.2.83', accept: 'text/html' }),
      res,
    )
    expect(captured.statusCode).toBe(302)
    expect(captured.location).toBe('/login')
  })

  it('rejects an unauthenticated XHR/RPC with 401 instead of a redirect', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage])
    const route = findRoute(routes, '/app')
    const { captured, res } = jsonResponseCapture()
    await route.handler(
      httpRequest({ url: '/app', host: 'dsh.example.com', ip: '192.0.2.84' }),
      res,
    )
    expect(captured.statusCode).toBe(401)
  })

  it('clears the native cookie on logout', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [], fakeCredentials())
    const { captured, res } = jsonResponseCapture()
    await findRoute(routes, '/api/auth/logout').handler(
      httpRequest({ host: 'dsh.example.com', ip: '192.0.2.85', method: 'POST' }),
      res,
    )
    expect(captured.statusCode).toBe(200)
    expect(captured.setCookies?.[0]).toMatch(/^dsh_sid=; .*Max-Age=0/)
    const nativeClear = captured.setCookies?.find((cookie) => cookie.startsWith('dsh-auth-'))
    expect(nativeClear).toBeDefined()
    expect(nativeClear).toContain('Max-Age=0')
  })

  it('issues both cookies from a successful login response', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [], fakeCredentials())
    const { captured, res } = jsonResponseCapture()
    await findRoute(routes, '/api/auth/login').handler(
      jsonRequest('POST', { username: 'admin', password: 'secret1' }, {
        ip: '192.0.2.86',
        host: 'dsh.example.com',
      }),
      res,
    )
    expect(captured.statusCode).toBe(200)
    expect(captured.setCookie).toMatch(/^dsh_sid=/)
    expect(captured.setCookies).toHaveLength(2)
    const native = captured.setCookies?.find((cookie) => cookie.startsWith('dsh-auth-'))
    expect(native).toBeDefined()
    const payload = expectValidNativeCookie(native ?? '')
    expect(payload.authority).toBe('dsh.example.com')
  })
  it('keeps the 3xx mint for non-navigation GETs (fetch-style clients)', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage], fakeCredentials())
    const route = findRoute(routes, '/app')
    const { captured, res } = jsonResponseCapture()
    // No `sec-fetch-mode` and no `Accept: text/html`: not a page navigation,
    // so the mint keeps its 3xx shape (a fetch-style client follows it).
    await route.handler(
      httpRequest({
        url: '/app',
        host: 'dsh.example.com',
        ip: '192.0.2.90',
        cookie: sessionCookie('admin'),
      }),
      res,
    )
    expect(captured.statusCode).toBe(303)
    expect(captured.location).toBe('/app')
    expectValidNativeCookie(captured.setCookie ?? '')
  })

  it('cannot be walked into a redirect chain (every mint answer is terminal)', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage], fakeCredentials())
    const route = findRoute(routes, '/app')
    // Ten no-cookie navigations in a row (the caller never picks the cookie
    // up, as a browser that drops redirect-set cookies would): every answer
    // is a terminal 200 + Set-Cookie + meta refresh, so the client can never
    // be bounced into ERR_TOO_MANY_REDIRECTS the way the 303 mint did.
    for (let i = 0; i < 10; i++) {
      const { captured, res } = jsonResponseCapture()
      await route.handler(
        httpRequest({
          url: '/app',
          host: 'dsh.example.com',
          ip: '192.0.2.91',
          accept: 'text/html',
          cookie: sessionCookie('admin'),
        }),
        res,
      )
      expect(captured.statusCode).toBe(200)
      expect(captured.location).toBeUndefined()
      expect(captured.body).toContain('<meta http-equiv="refresh" content="0;url=/app">')
      expectValidNativeCookie(captured.setCookie ?? '')
    }
  })
})

describe('TLS listener (webServer.protocol https)', () => {
  /** A downstream handler echoing success (mimics an authenticated page route). */
  const okPage: WebRoute = {
    kind: 'exact',
    path: '/app',
    handler: async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<html></html>')
    },
  }

  /** The native cookie name upstream derives on an https listener: sha256(origin). */
  function secureCookieName(origin: string): string {
    return `dsh-auth-${createHash('sha256').update(origin).digest('base64url')}`
  }

  it('binds the minted cookie to the https origin and flags it Secure', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage], fakeCredentials(), undefined, 'https:')
    const route = findRoute(routes, '/app')
    const { captured, res } = jsonResponseCapture()
    await route.handler(
      httpRequest({
        url: '/app',
        host: 'dsh.example.com:8443',
        ip: '192.0.2.90',
        accept: 'text/html',
        cookie: sessionCookie('admin'),
      }),
      res,
    )
    expect(captured.statusCode).toBe(200)
    expect(captured.setCookie).toContain('; Secure')
    const payload = expectValidNativeCookie(captured.setCookie ?? '')
    // Upstream requestAudience switches to the full origin on TLS — the
    // scheme makes the authority-only spelling ambiguous about the port.
    expect(payload.authority).toBe('https://dsh.example.com:8443')
    expect(captured.setCookie?.startsWith(`${secureCookieName('https://dsh.example.com:8443')}=`)).toBe(true)
  })

  it('strips the default https port from the origin audience', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage], fakeCredentials(), undefined, 'https:')
    const route = findRoute(routes, '/app')
    const { captured, res } = jsonResponseCapture()
    await route.handler(
      httpRequest({
        url: '/app',
        host: 'dsh.example.com:443',
        ip: '192.0.2.90',
        accept: 'text/html',
        cookie: sessionCookie('admin'),
      }),
      res,
    )
    expect(captured.statusCode).toBe(200)
    const payload = expectValidNativeCookie(captured.setCookie ?? '')
    expect(payload.authority).toBe('https://dsh.example.com')
  })

  it('forwards a caller holding the origin-bound native cookie without re-minting', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [okPage], fakeCredentials(), undefined, 'https:')
    const route = findRoute(routes, '/app')
    const native = `${secureCookieName('https://dsh.example.com:8443')}=v1.placeholder.sig`
    const { captured, res } = jsonResponseCapture()
    await route.handler(
      httpRequest({
        url: '/app',
        host: 'dsh.example.com:8443',
        ip: '192.0.2.90',
        accept: 'text/html',
        cookie: `${sessionCookie('admin')}; ${native}`,
      }),
      res,
    )
    expect(captured.statusCode).toBe(200)
    expect(captured.setCookie).toBeUndefined()
  })

  it('issues Secure dsh_sid and native cookies from an https login', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [], fakeCredentials(), undefined, 'https:')
    const { captured, res } = jsonResponseCapture()
    await findRoute(routes, '/api/auth/login').handler(
      jsonRequest('POST', { username: 'admin', password: 'secret1' }, {
        ip: '192.0.2.86',
        host: 'dsh.example.com:8443',
      }),
      res,
    )
    expect(captured.statusCode).toBe(200)
    const sid = captured.setCookies?.find((cookie) => cookie.startsWith('dsh_sid='))
    expect(sid).toContain('; Secure')
    const native = captured.setCookies?.find((cookie) => cookie.startsWith('dsh-auth-'))
    expect(native).toContain('; Secure')
    expect(expectValidNativeCookie(native ?? '').authority).toBe('https://dsh.example.com:8443')
  })

  it('clears both cookies with Secure on an https logout', async () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0', [], fakeCredentials(), undefined, 'https:')
    const { captured, res } = jsonResponseCapture()
    await findRoute(routes, '/api/auth/logout').handler(
      httpRequest({ host: 'dsh.example.com:8443', ip: '192.0.2.85', method: 'POST' }),
      res,
    )
    expect(captured.statusCode).toBe(200)
    const sid = captured.setCookies?.find((cookie) => cookie.startsWith('dsh_sid='))
    expect(sid).toContain('Max-Age=0')
    expect(sid).toContain('; Secure')
    const nativeClear = captured.setCookies?.find((cookie) => cookie.startsWith('dsh-auth-'))
    expect(nativeClear).toContain('Max-Age=0')
    expect(nativeClear).toContain('; Secure')
    expect(nativeClear?.startsWith(`${secureCookieName('https://dsh.example.com:8443')}=`)).toBe(true)
  })
})

// The 0.1.2 SPA index is served through the webserver's fallback seat
// (`registerFallback`), OUTSIDE the exact/prefix route tables, so it needs
// the same wrapping or it would bypass the session check entirely.
describe('index fallback seat wrapping', () => {
  /** A stand-in for frontend-static's index handler. */
  const indexFallback: WebRoute['handler'] = async (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<html>index</html>')
  }

  it('wraps a fallback registered before web-auth activated', async () => {
    registerCredentials('admin', 'secret1')
    const { webServer } = fakeWebAuthContext('0.0.0.0', [], fakeCredentials(), indexFallback)
    const fallback = webServer.fallback
    expect(fallback).toBeDefined()

    // Remote caller, no session: redirected to the login page, not served.
    const rejected = jsonResponseCapture()
    await fallback!(
      httpRequest({ host: 'dsh.example.com', ip: '192.0.2.87', accept: 'text/html' }),
      rejected.res,
    )
    expect(rejected.captured.statusCode).toBe(302)
    expect(rejected.captured.location).toBe('/login')

    // Authenticated remote caller without the native cookie: 200 bounce + mint.
    const minted = jsonResponseCapture()
    await fallback!(
      httpRequest({
        host: 'dsh.example.com',
        ip: '192.0.2.88',
        accept: 'text/html',
        cookie: sessionCookie('admin'),
      }),
      minted.res,
    )
    expect(minted.captured.statusCode).toBe(200)
    expect(minted.captured.location).toBeUndefined()
    expect(minted.captured.body).toContain('<meta http-equiv="refresh" content="0;url=/">')
    const payload = expectValidNativeCookie(minted.captured.setCookie ?? '')
    expect(payload.authority).toBe('dsh.example.com')
  })

  it('wraps a fallback registered after web-auth activated', async () => {
    registerCredentials('admin', 'secret1')
    const { webServer } = fakeWebAuthContext('0.0.0.0', [], fakeCredentials())
    // Register through the wrapped registerFallback.
    webServer.registerFallback(indexFallback)
    const fallback = webServer.fallback
    expect(fallback).toBeDefined()

    // Genuine loopback caller: implicitly trusted, and the native cookie is
    // minted so its next request clears upstream's own gate.
    const minted = jsonResponseCapture()
    await fallback!(
      httpRequest({ host: '127.0.0.1:3080', ip: '127.0.0.1', accept: 'text/html' }),
      minted.res,
    )
    expect(minted.captured.statusCode).toBe(200)
    expectValidNativeCookie(minted.captured.setCookie ?? '')
    expect(minted.captured.body).toContain('<meta http-equiv="refresh" content="0;url=/">')

    // The wrapped handler still serves the index once the caller is known.
    const served = jsonResponseCapture()
    const authority = new URL('http://127.0.0.1:3080').host
    const name = `dsh-auth-${createHash('sha256').update(authority).digest('base64url')}`
    await fallback!(
      httpRequest({
        host: '127.0.0.1:3080',
        ip: '127.0.0.1',
        accept: 'text/html',
        cookie: `${name}=v1.x.y`,
      }),
      served.res,
    )
    expect(served.captured.statusCode).toBe(200)
    expect(served.captured.body).toBe('<html>index</html>')
  })

  it('serves static dist assets anonymously but keeps the index guarded', async () => {
    registerCredentials('admin', 'secret1')
    const staticFallback: WebRoute['handler'] = async (_req, res) => {
      res.writeHead(200, { 'content-type': 'image/svg+xml' })
      res.end('<svg></svg>')
    }
    const { webServer } = fakeWebAuthContext('0.0.0.0', [], fakeCredentials(), staticFallback)
    const fallback = webServer.fallback
    expect(fallback).toBeDefined()

    // The login page references /favicon.svg; an anonymous 401 there would
    // render a broken image. Static dist assets stay public.
    const served = jsonResponseCapture()
    await fallback!(
      httpRequest({ url: '/favicon.svg', host: 'dsh.example.com', ip: '192.0.2.89' }),
      served.res,
    )
    expect(served.captured.statusCode).toBe(200)
    expect(served.captured.body).toBe('<svg></svg>')

    // The SPA index (both entry paths) is still session-guarded.
    const index = jsonResponseCapture()
    await fallback!(
      httpRequest({ url: '/index.html', host: 'dsh.example.com', ip: '192.0.2.90', accept: 'text/html' }),
      index.res,
    )
    expect(index.captured.statusCode).toBe(302)
    expect(index.captured.location).toBe('/login')
  })

  it('wraps the 0.3.0 object fallback form `{ handler, auth }`', async () => {
    registerCredentials('admin', 'secret1')
    const { webServer } = fakeWebAuthContext('0.0.0.0', [], fakeCredentials())
    // 0.3.0 widened the fallback seat to this object form and stores a bare
    // function as `{ handler }` internally; the wrapper must keep both the
    // session guard and the declared auth policy.
    const register = webServer.registerFallback as (fallback: unknown) => () => void
    register({ handler: indexFallback, auth: 'required' })
    const fallback = webServer.fallback as unknown as { handler: WebRoute['handler']; auth?: string }
    expect(typeof fallback.handler).toBe('function')
    expect(fallback.auth).toBe('required')

    const rejected = jsonResponseCapture()
    await fallback.handler(
      httpRequest({ host: 'dsh.example.com', ip: '192.0.2.92', accept: 'text/html' }),
      rejected.res,
    )
    expect(rejected.captured.statusCode).toBe(302)
    expect(rejected.captured.location).toBe('/login')
  })
})

// 0.2.2 serves the SPA fallback and the client-bundle prefix route as
// `{ resource }` (Fetch Request -> Response). That Request carries no socket,
// so the session boundary runs at the http dispatcher (`serveResource`),
// which still holds the node request; handler-form wrapping stays as-is for
// the 0.2.1 line.
describe('resource-form routes and fallback (dsh 0.2.2+)', () => {
  type ResourceFn = (request: Request, peer?: unknown) => Promise<Response>

  interface ResourceRoute {
    kind: 'exact' | 'prefix'
    path: string
    resource: ResourceFn
    auth?: WebRoute['auth']
  }

  const html = (body: string, type = 'text/html'): Response =>
    new Response(body, { status: 200, headers: { 'content-type': type } })

  /** Fake webServer with 0.2.2's resource dispatcher and route shapes. */
  function fakeResourceWebAuthContext(opts: {
    bindHost?: string
    preResources?: ResourceRoute[]
    preFallback?: { resource: ResourceFn }
    credentials?: unknown
    dispatcher?: boolean
    /** Records the trailing arguments the plugin's guard forwarded. */
    dispatcherArgs?: unknown[][]
  } = {}) {
    const routes: Array<WebRoute | ResourceRoute> = []
    const webServer: Record<string, unknown> = {
      host: opts.bindHost ?? '0.0.0.0',
      port: 3080,
      exact: new Map<string, unknown>(),
      prefixes: new Map<string, unknown>(),
      upgrades: new Map<string, unknown>(),
      fallback: opts.preFallback,
      register: (route: WebRoute | ResourceRoute) => {
        routes.push(route)
        const table = route.kind === 'exact' ? webServer.exact : webServer.prefixes
        ;(table as Map<string, unknown>).set(route.path, route)
        return () => {}
      },
      registerUpgrade: (route: { path: string }) => {
        ;(webServer.upgrades as Map<string, unknown>).set(route.path, route)
        return () => {}
      },
      registerFallback: (fallback: WebRoute['handler'] | { resource: ResourceFn }) => {
        webServer.fallback = fallback
        return () => { webServer.fallback = undefined }
      },
      tapIndex: () => {},
    }
    if (opts.dispatcher !== false) {
      webServer.serveResource = async (
        req: IncomingMessage,
        res: ServerResponse,
        target: URL,
        resource: ResourceFn,
        ...extra: unknown[]
      ) => {
        // Recorded so a test can prove the plugin's guard forwards whatever
        // the real dispatcher appended (0.2.3's `signal` and `peer`).
        opts.dispatcherArgs?.push(extra)
        const headers = new Headers()
        for (const [name, value] of Object.entries(req.headers)) {
          for (const item of Array.isArray(value) ? value : [value]) {
            if (item !== undefined) headers.append(name, item)
          }
        }
        const response = await resource(new Request(target, { method: req.method, headers }))
        res.writeHead(response.status, Object.fromEntries(response.headers))
        res.end(await response.text())
      }
    }
    for (const route of opts.preResources ?? []) {
      const table = route.kind === 'exact' ? webServer.exact : webServer.prefixes
      ;(table as Map<string, unknown>).set(route.path, route)
      routes.push(route)
    }
    const provided = new Map<string, unknown>()
    const ctx = {
      get: (key: string) => {
        if (key === 'webStartup') return { trustedHosts: [] }
        if (key === 'credentials') return opts.credentials
        return undefined
      },
      provide: (key: string, value: unknown) => { provided.set(key, value) },
      effect: (fn: () => void) => { fn() },
      on: () => () => {},
      webServer,
      logger: { info: () => {}, warn: () => {} },
    } as unknown as Context
    apply(ctx, {})
    return { routes, webServer }
  }

  it('guards the resource fallback index and keeps dist assets public', async () => {
    let calls = 0
    const resource: ResourceFn = async () => {
      calls += 1
      return html('<html>spa</html>')
    }
    const { webServer } = fakeResourceWebAuthContext({ preFallback: { resource } })

    // Remote anonymous navigation -> login wall, the resource never runs.
    const rejected = jsonResponseCapture()
    await (webServer.serveResource as NonNullable<typeof webServer.serveResource>)(
      httpRequest({ host: 'dsh.example.com', ip: '192.0.2.90', accept: 'text/html' }),
      rejected.res,
      new URL('http://placeholder/'),
      resource,
    )
    expect(rejected.captured.statusCode).toBe(302)
    expect(rejected.captured.location).toBe('/login')
    expect(calls).toBe(0)

    // Anonymous dist assets stay public: the login page loads /favicon.svg.
    const asset = jsonResponseCapture()
    await (webServer.serveResource as NonNullable<typeof webServer.serveResource>)(
      httpRequest({ url: '/favicon.svg', host: 'dsh.example.com', ip: '192.0.2.91' }),
      asset.res,
      new URL('http://placeholder/favicon.svg'),
      resource,
    )
    expect(asset.captured.statusCode).toBe(200)
    expect(calls).toBe(1)
  })

  it('mints the native cookie for a loopback index, then serves the resource', async () => {
    registerCredentials('admin', 'secret1')
    const resource: ResourceFn = async () => html('<html>spa</html>')
    const { webServer } = fakeResourceWebAuthContext({
      preFallback: { resource },
      credentials: fakeCredentials(),
    })

    const minted = jsonResponseCapture()
    await (webServer.serveResource as NonNullable<typeof webServer.serveResource>)(
      httpRequest({ host: '127.0.0.1:3080', ip: '127.0.0.1', accept: 'text/html' }),
      minted.res,
      new URL('http://placeholder/'),
      resource,
    )
    expect(minted.captured.statusCode).toBe(200)
    expectValidNativeCookie(minted.captured.setCookie ?? '')
    expect(minted.captured.body).toContain('<meta http-equiv="refresh" content="0;url=/">')

    // With the native cookie in place, the dispatcher is reached and serves.
    const authority = new URL('http://127.0.0.1:3080').host
    const name = `dsh-auth-${createHash('sha256').update(authority).digest('base64url')}`
    const served = jsonResponseCapture()
    await (webServer.serveResource as NonNullable<typeof webServer.serveResource>)(
      httpRequest({
        host: '127.0.0.1:3080',
        ip: '127.0.0.1',
        accept: 'text/html',
        cookie: `${name}=v1.x.y`,
      }),
      served.res,
      new URL('http://placeholder/'),
      resource,
    )
    expect(served.captured.statusCode).toBe(200)
    expect(served.captured.body).toBe('<html>spa</html>')
  })

  it('guards a named resource route like a handler route', async () => {
    registerCredentials('admin', 'secret1')
    let calls = 0
    const resource: ResourceFn = async () => {
      calls += 1
      return html('bundle', 'text/javascript')
    }
    const { webServer } = fakeResourceWebAuthContext({
      preResources: [{ kind: 'prefix', path: '/plugins', resource }],
    })

    // Anonymous bundle request: 401, not the bundle.
    const anonymous = jsonResponseCapture()
    await (webServer.serveResource as NonNullable<typeof webServer.serveResource>)(
      httpRequest({ url: '/plugins/client.js', host: 'dsh.example.com', ip: '192.0.2.92' }),
      anonymous.res,
      new URL('http://placeholder/plugins/client.js'),
      resource,
    )
    expect(anonymous.captured.statusCode).toBe(401)
    expect(calls).toBe(0)

    // Authenticated remote caller holding both cookies: served.
    const authority = new URL('http://dsh.example.com:3080').host
    const name = `dsh-auth-${createHash('sha256').update(authority).digest('base64url')}`
    const served = jsonResponseCapture()
    await (webServer.serveResource as NonNullable<typeof webServer.serveResource>)(
      httpRequest({
        url: '/plugins/client.js',
        host: 'dsh.example.com',
        ip: '192.0.2.93',
        cookie: `${sessionCookie('admin')}; ${name}=v1.x.y`,
      }),
      served.res,
      new URL('http://placeholder/plugins/client.js'),
      resource,
    )
    expect(served.captured.statusCode).toBe(200)
    expect(served.captured.body).toBe('bundle')
    expect(calls).toBe(1)
  })

  /**
   * The #62 exemption is deliberately handler/upgrade only (see
   * `declaresAnonymous`): upstream declares the SPA entry `/` and the
   * `/plugins/*` bundle route anonymous because they are front-end assets, and
   * letting anonymous resource routes through would swap our login page for
   * upstream's auth page and expose client bundles. A resource that needs a
   * self-authenticating public surface has to register a handler.
   */
  it('keeps a host-declared anonymous resource route behind the session wall', async () => {
    registerCredentials('admin', 'secret1')
    let calls = 0
    const resource: ResourceFn = async () => {
      calls += 1
      return html('bundle', 'text/javascript')
    }
    const { webServer } = fakeResourceWebAuthContext({
      preResources: [{ kind: 'prefix', path: '/plugins', resource, auth: 'anonymous' }],
    })

    const rejected = jsonResponseCapture()
    await (webServer.serveResource as NonNullable<typeof webServer.serveResource>)(
      httpRequest({ url: '/plugins/client.js', host: 'dsh.example.com', ip: '192.0.2.97' }),
      rejected.res,
      new URL('http://placeholder/plugins/client.js'),
      resource,
    )
    expect(rejected.captured.statusCode).toBe(401)
    expect(calls).toBe(0)
  })

  it('keeps a post-activation resource fallback in resource form', async () => {
    const resource: ResourceFn = async () => html('<html>spa</html>')
    const { webServer } = fakeResourceWebAuthContext()
    webServer.registerFallback({ resource })
    expect(typeof webServer.fallback).not.toBe('function')
    expect((webServer.fallback as { resource: ResourceFn }).resource).toBe(resource)

    const rejected = jsonResponseCapture()
    await (webServer.serveResource as NonNullable<typeof webServer.serveResource>)(
      httpRequest({ host: 'dsh.example.com', ip: '192.0.2.94', accept: 'text/html' }),
      rejected.res,
      new URL('http://placeholder/'),
      resource,
    )
    expect(rejected.captured.statusCode).toBe(302)
    expect(rejected.captured.location).toBe('/login')
  })

  it('fails closed when resource routes appear without an interceptable dispatcher', () => {
    const resource: ResourceFn = async () => html('<html>spa</html>')
    expect(() =>
      fakeResourceWebAuthContext({ dispatcher: false, preFallback: { resource } }),
    ).toThrow(/not interceptable/)

    const { webServer } = fakeResourceWebAuthContext({ dispatcher: false })
    expect(() =>
      webServer.register({ kind: 'exact', path: '/x', resource }),
    ).toThrow(/not interceptable/)
  })

  /**
   * dsh 0.2.3 appends `signal` and `peer` to the resource dispatcher. The
   * guard must forward them rather than re-invoke the original with four
   * arguments: `writeResponse` reads `signal.aborted` first, so a dropped
   * signal throws and the server destroys the socket after the status line is
   * already out — the browser sees `200` with an empty body and every page
   * hangs. Verified live on 0.2.3-alpha.4 before this test existed.
   */
  it('forwards the extra dispatch arguments the 0.2.3 dispatcher appends', async () => {
    registerCredentials('admin', 'secret1')
    const forwarded: unknown[][] = []
    const { webServer } = fakeResourceWebAuthContext({
      preFallback: { resource: async () => html('favicon') },
      dispatcherArgs: forwarded,
    })

    // Call the dispatcher the fixture installed and the plugin WRAPPED. An
    // authenticated remote caller passes `protect`, so the guard's own
    // forwarding is what hands these args to the underlying dispatcher —
    // replacing the dispatcher here (as an earlier version of this test did)
    // would discard the wrapper and assert nothing.
    const authority = new URL('http://dsh.example.com:3080').host
    const name = `dsh-auth-${createHash('sha256').update(authority).digest('base64url')}`
    const signal = new AbortController().signal
    const peer = { marker: 'peer' }
    const res = jsonResponseCapture()
    await (webServer.serveResource as (
      req: IncomingMessage, res: ServerResponse, target: URL, resource: ResourceFn,
      signal: AbortSignal, peer: unknown,
    ) => Promise<void>)(
      httpRequest({
        url: '/favicon.svg',
        host: 'dsh.example.com',
        ip: '192.0.2.95',
        cookie: `${sessionCookie('admin')}; ${name}=v1.x.y`,
      }),
      res.res,
      new URL('http://placeholder/favicon.svg'),
      async () => html('favicon'),
      signal,
      peer,
    )

    expect(forwarded).toHaveLength(1)
    expect(forwarded[0]?.[0]).toBe(signal)
    expect(forwarded[0]?.[1]).toBe(peer)
  })

  /**
   * The same forwarding on the PROTECTED branch. `/favicon.svg` above is a
   * fallback dist asset and takes the anonymous path, so on its own it would
   * leave `protect(forward)(req, res, ...dispatch)` unpinned — dropping the
   * spread there would still pass every other test while `/api` hung on 0.2.3.
   */
  it('forwards the extra dispatch arguments through the protected branch too', async () => {
    registerCredentials('admin', 'secret1')
    const forwarded: unknown[][] = []
    const { webServer } = fakeResourceWebAuthContext({
      preResources: [{ kind: 'prefix', path: '/plugins', resource: async () => html('bundle') }],
      dispatcherArgs: forwarded,
    })

    const authority = new URL('http://dsh.example.com:3080').host
    const name = `dsh-auth-${createHash('sha256').update(authority).digest('base64url')}`
    const signal = new AbortController().signal
    const peer = { marker: 'protected-peer' }
    const res = jsonResponseCapture()
    await (webServer.serveResource as (
      req: IncomingMessage, res: ServerResponse, target: URL, resource: ResourceFn,
      signal: AbortSignal, peer: unknown,
    ) => Promise<void>)(
      httpRequest({
        url: '/plugins/client.js',
        host: 'dsh.example.com',
        ip: '192.0.2.96',
        cookie: `${sessionCookie('admin')}; ${name}=v1.x.y`,
      }),
      res.res,
      new URL('http://placeholder/plugins/client.js'),
      async () => html('bundle'),
      signal,
      peer,
    )

    expect(res.captured.statusCode).toBe(200)
    expect(forwarded).toHaveLength(1)
    expect(forwarded[0]?.[0]).toBe(signal)
    expect(forwarded[0]?.[1]).toBe(peer)
  })

  /**
   * 0.2.3 resolves a route's admission policy BEFORE dispatch and defaults an
   * omitted `auth` to `required`. A public route (the login page, our auth
   * API) that does not declare `anonymous` is therefore refused upstream with
   * a bare 401 and the handler never runs — the login page itself becomes
   * unreachable and no one can ever authenticate. The extra property is inert
   * on the 0.2.2 line, which is what keeps one build valid on both.
   */
  it('declares public routes anonymous for the 0.2.3 admission policy', () => {
    registerCredentials('admin', 'secret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const byPath = new Map(routes.map((route) => [route.path, route as WebRoute & { auth?: string }]))
    expect(byPath.get('/login')?.auth).toBe('anonymous')
    for (const path of ['/api/auth/status', '/api/auth/about', '/api/auth/login', '/api/auth/register']) {
      expect(byPath.get(path)?.auth).toBe('anonymous')
    }
  })

  it('registers the built-in update routes behind the required auth policy', () => {
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const byPath = new Map(routes.map((route) => [route.path, route as WebRoute & { auth?: string }]))
    for (const path of [
      '/api/plugin-update/check',
      '/api/plugin-update/notes',
      '/api/plugin-update/apply',
    ]) {
      expect(byPath.get(path)?.auth).toBe('required')
    }
  })

  it('registers the DSH host upgrade routes behind the required auth policy', () => {
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const byPath = new Map(routes.map((route) => [route.path, route as WebRoute & { auth?: string }]))
    for (const path of [
      '/api/dsh-upgrade/check',
      '/api/dsh-upgrade/status',
      '/api/dsh-upgrade/apply',
      '/api/dsh-upgrade/ack',
    ]) {
      expect(byPath.get(path)?.auth).toBe('required')
    }
  })
})

// ── GET /api/auth/status: the front end redirects on its verdict ─────────────

describe('GET /api/auth/status', () => {
  /** Read the status endpoint as `caller` and return the parsed payload. */
  async function readStatus(bindHost: string, caller: { ip?: string; host?: string; cookie?: string }) {
    const { routes } = fakeWebAuthContext(bindHost)
    const { captured, res } = jsonResponseCapture()
    await findRoute(routes, '/api/auth/status').handler(httpRequest(caller), res)
    return JSON.parse(captured.body ?? '{}') as {
      registered: boolean
      authenticated: boolean
      session: boolean
      trusted: boolean
      username?: string
    }
  }

  it('reports a local browser as authenticated even before registration', async () => {
    // Regression test for the / -> /login -> / redirect loop: a loopback
    // deployment trusts the local browser, so an unregistered deployment must
    // not send it to a login page that would bounce it straight back.
    const status = await readStatus('127.0.0.1', { ip: '127.0.0.1', host: '127.0.0.1:3080' })
    expect(status).toEqual({ registered: false, authenticated: true, session: false, trusted: true })
  })

  it('reports a proxied browser as unauthenticated until it logs in', async () => {
    // dsh bound to loopback behind a proxy: the public Host makes the request
    // remote, so registration and login apply instead of implicit trust.
    registerCredentials('admin', 'supersecret1')
    const status = await readStatus('127.0.0.1', { ip: '127.0.0.1', host: 'dsh.example.com' })
    expect(status).toEqual({ registered: true, authenticated: false, session: false, trusted: false })
  })

  it('reports a LAN caller as unauthenticated until it logs in', async () => {
    registerCredentials('admin', 'supersecret1')
    const status = await readStatus('0.0.0.0', remote)
    expect(status).toEqual({ registered: true, authenticated: false, session: false, trusted: false })
  })

  it('names the session user for an authenticated remote caller', async () => {
    registerCredentials('admin', 'supersecret1')
    const status = await readStatus('0.0.0.0', { ...remote, cookie: sessionCookie('admin') })
    expect(status).toEqual({ registered: true, authenticated: true, session: true, trusted: false, username: 'admin' })
  })

  it('separates "trusted" from "signed in" for a local browser', async () => {
    // The default loopback deployment: no cookie at all, yet the caller is
    // authorized (and stays authorized after /api/auth/logout, which is why
    // the tab must not offer a sign-out button that cannot do anything).
    registerCredentials('admin', 'supersecret1')
    const status = await readStatus('127.0.0.1', { ip: '127.0.0.1', host: '127.0.0.1:3080' })
    expect(status).toEqual({ registered: true, authenticated: true, session: false, trusted: true, username: 'admin' })
  })
})

// ── GET /api/auth/about: the settings tab's version/repository card ──────────

describe('GET /api/auth/about', () => {
  /** Read the about endpoint as `caller` and return its parsed payload. */
  async function readAbout(caller: { ip?: string; host?: string } = {}) {
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const { captured, res } = jsonResponseCapture()
    await findRoute(routes, '/api/auth/about').handler(httpRequest({ url: '/api/auth/about', ...caller }), res)
    return { captured, body: JSON.parse(captured.body ?? '{}') as { version?: string; repository?: string } }
  }

  it('reports the running package version and a browsable repository link', async () => {
    // The node half reads its own package.json, so the card names the version
    // this server actually runs even when a browser holds a cached bundle.
    const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
      version?: string
    }
    const { captured, body } = await readAbout()
    expect(captured.statusCode).toBe(200)
    expect(captured.contentType).toBe('application/json')
    expect(captured.cacheControl).toBe('no-store')
    expect(body).toEqual({
      version: manifest.version,
      repository: 'https://github.com/GDWhisper/dsh-web-startup-auth',
    })
  })

  it('answers a remote, cookie-less caller instead of 401', async () => {
    // Static metadata, not caller state: the card may render before any session
    // exists (loopback trust), and the payload is public registry information.
    const { captured, body } = await readAbout(remote)
    expect(captured.statusCode).toBe(200)
    expect(body.version).toBeTypeOf('string')
  })

  it('rejects non-GET methods', async () => {
    for (const method of ['POST', 'PUT', 'HEAD', 'OPTIONS']) {
      const { routes } = fakeWebAuthContext('0.0.0.0')
      const { captured, res } = jsonResponseCapture()
      await findRoute(routes, '/api/auth/about').handler(
        httpRequest({ url: '/api/auth/about', method }),
        res,
      )
      expect(captured.statusCode, method).toBe(405)
    }
  })
})

// ── credential file protection ───────────────────────────────────────────────

describe('credential file permissions', () => {
  it('writes the credential file owner-only (0600)', () => {
    registerCredentials('admin', 'supersecret1')
    const mode = statSync(authFile).mode & 0o777
    expect(mode).toBe(0o600)
  })

  it('hardenCredentialFilePermissions fixes a legacy broad file', () => {
    writeFileSync(authFile, '{}', 'utf8')
    chmodSync(authFile, 0o644)
    hardenCredentialFilePermissions()
    expect(statSync(authFile).mode & 0o777).toBe(0o600)
  })
})

// ── credential file location ─────────────────────────────────────────────────

describe('credential file location', () => {
  it('lives under $DSH_HOME so a custom home stays self-contained', () => {
    // The harness resolves its data root as `$DSH_HOME` then `~/.dsh`. Reading
    // only the OS home made a custom-`DSH_HOME` deployment (or a second
    // instance used for testing) share — and overwrite — the real `~/.dsh`
    // credentials.
    const home = mkdtempSync(join(tmpdir(), 'dsh-home-'))
    const previousHome = process.env.DSH_HOME
    delete process.env.DSH_WEB_AUTH_FILE
    process.env.DSH_HOME = home
    try {
      expect(internals.credentialFile()).toBe(join(home, 'web-auth.json'))
      registerCredentials('admin', 'supersecret1')
      expect(existsSync(join(home, 'web-auth.json'))).toBe(true)
      // The file it wrote is the one it reads back.
      expect(internals.readCredentials()?.username).toBe('admin')
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('treats a blank $DSH_HOME as unset', () => {
    // A whitespace-only override must not resolve the file against the current
    // working directory (the harness's own `resolveDshHome` does the same).
    const previousHome = process.env.DSH_HOME
    delete process.env.DSH_WEB_AUTH_FILE
    process.env.DSH_HOME = '   '
    try {
      expect(internals.credentialFile()).toBe(join(homedir(), '.dsh', 'web-auth.json'))
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
    }
  })
})

// ── register endpoint ────────────────────────────────────────────────────────

describe('POST /api/auth/register', () => {
  it('rejects a password below the minimum length', async () => {
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/register', { username: 'admin', password: 'short' }, '192.0.2.10')
    expect(res.statusCode).toBe(400)
  })

  it('rejects a second registration after the admin exists', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/register', { username: 'other', password: 'supersecret1' }, '192.0.2.10')
    expect(res.statusCode).toBe(400)
  })

  it('returns 413 for an oversized body', async () => {
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/register', { username: 'admin', password: 'x'.repeat(2 * 1024 * 1024) }, '192.0.2.10')
    expect(res.statusCode).toBe(413)
  })

  it('strips control characters from the username before storing (issue #14)', async () => {
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/register', { username: 'draguide\u007F', password: 'supersecret1' }, '192.0.2.10')
    expect(res.statusCode).toBe(200)
    expect(getUsername()).toBe('draguide')
  })

  it('rejects a username that strips to empty', async () => {
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/register', { username: '\u0001\u007F', password: 'supersecret1' }, '192.0.2.10')
    expect(res.statusCode).toBe(400)
  })
})

// ── login endpoint: rate limiting and body cap ───────────────────────────────

describe('POST /api/auth/login', () => {
  it('returns 401 for wrong credentials', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'wrong-password' }, '192.0.2.20')
    expect(res.statusCode).toBe(401)
  })

  it('locks out a client after repeated failures, even with the correct password', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.21'
    for (let i = 0; i < 5; i += 1) {
      const res = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'wrong-password' }, ip)
      expect(res.statusCode).toBe(401)
    }
    const res = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1' }, ip)
    expect(res.statusCode).toBe(429)
  })

  it('clears the failure counter on a successful login', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.22'
    for (let i = 0; i < 4; i += 1) {
      await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'wrong-password' }, ip)
    }
    const ok = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1' }, ip)
    expect(ok.statusCode).toBe(200)
    const failed = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'wrong-password' }, ip)
    expect(failed.statusCode).toBe(401)
  })

  it('does not lock out other clients', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    for (let i = 0; i < 5; i += 1) {
      await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'wrong-password' }, `192.0.2.3${i}`)
    }
    const res = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1' }, '192.0.2.99')
    expect(res.statusCode).toBe(200)
  })

  it('returns 413 for an oversized body', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'x'.repeat(2 * 1024 * 1024) }, '192.0.2.20')
    expect(res.statusCode).toBe(413)
  })

  it('normalizes a username carrying control characters', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const ok = await callEndpoint(routes, '/api/auth/login', { username: '\u0001admin\u007F', password: 'supersecret1' }, '192.0.2.24')
    expect(ok.statusCode).toBe(200)
  })
})

// ── change-password endpoint ─────────────────────────────────────────────────

describe('POST /api/auth/change-password', () => {
  it('rejects an unauthenticated remote caller', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/change-password', { oldPassword: 'supersecret1', newPassword: 'newsecret1' }, '192.0.2.40')
    expect(res.statusCode).toBe(401)
  })

  it('rejects a wrong old password for an authenticated caller', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const { captured, res } = jsonResponseCapture()
    await findRoute(routes, '/api/auth/change-password').handler(
      jsonRequest('POST', { oldPassword: 'wrong-password', newPassword: 'newsecret1' }, {
        ip: '192.0.2.41',
        host: 'dsh.example.com',
        cookie: sessionCookie('admin'),
      }),
      res,
    )
    expect(captured.statusCode).toBe(401)
  })

  it('rejects a too-short new password', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const { captured, res } = jsonResponseCapture()
    await findRoute(routes, '/api/auth/change-password').handler(
      jsonRequest('POST', { oldPassword: 'supersecret1', newPassword: 'short' }, {
        ip: '192.0.2.42',
        host: 'dsh.example.com',
        cookie: sessionCookie('admin'),
      }),
      res,
    )
    expect(captured.statusCode).toBe(400)
  })

  it('rotates the signing secret and re-issues a session for the caller', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const oldCookie = sessionCookie('admin')
    const { captured, res } = jsonResponseCapture()
    await findRoute(routes, '/api/auth/change-password').handler(
      jsonRequest('POST', { oldPassword: 'supersecret1', newPassword: 'newsecret1' }, {
        ip: '192.0.2.43',
        host: 'dsh.example.com',
        cookie: oldCookie,
      }),
      res,
    )
    expect(captured.statusCode).toBe(200)
    // Old cookie is invalidated by the secret rotation
    const { auth } = fakeWebAuthContext('0.0.0.0')
    expect(auth.authenticate(requestWithCookie(oldCookie, remote))).toBe(false)
    // The re-issued cookie from the response authenticates the new secret
    const freshCookie = captured.setCookie?.split(';')[0]
    expect(freshCookie).toMatch(/^dsh_sid=/)
    expect(auth.authenticate(requestWithCookie(freshCookie, remote))).toBe(true)
    // New credentials validate
    expect(validateCredentials('admin', 'newsecret1')).toBe(true)
  })

  it('allows a loopback caller without a session cookie', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('127.0.0.1')
    const res = await callEndpoint(routes, '/api/auth/change-password', { oldPassword: 'supersecret1', newPassword: 'newsecret1' }, '127.0.0.1')
    expect(res.statusCode).toBe(200)
    expect(validateCredentials('admin', 'newsecret1')).toBe(true)
  })
})

// ── change-username endpoint ─────────────────────────────────────────────────

describe('POST /api/auth/change-username', () => {
  /** POST to change-username as the given caller. */
  async function callChangeUsername(
    routes: WebRoute[],
    body: unknown,
    opts: { ip: string; cookie?: string; loopback?: boolean },
  ): Promise<CapturedResponse> {
    const { captured, res } = jsonResponseCapture()
    await findRoute(routes, '/api/auth/change-username').handler(
      jsonRequest('POST', body, {
        ip: opts.ip,
        host: opts.loopback === true ? '127.0.0.1:3080' : 'dsh.example.com',
        ...(opts.cookie !== undefined ? { cookie: opts.cookie } : {}),
      }),
      res,
    )
    return captured
  }

  it('rejects an unauthenticated remote caller', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const captured = await callChangeUsername(routes, { newUsername: 'alice', currentPassword: 'supersecret1' }, { ip: '192.0.2.50' })
    expect(captured.statusCode).toBe(401)
  })

  it('rejects a wrong current password for an authenticated caller', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const captured = await callChangeUsername(
      routes,
      { newUsername: 'alice', currentPassword: 'wrong-password' },
      { ip: '192.0.2.51', cookie: sessionCookie('admin') },
    )
    expect(captured.statusCode).toBe(401)
    expect(getUsername()).toBe('admin')
  })

  it('locks out a client after repeated wrong-password attempts', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.52'
    for (let i = 0; i < 5; i += 1) {
      const captured = await callChangeUsername(
        routes,
        { newUsername: 'alice', currentPassword: 'wrong-password' },
        { ip, cookie: sessionCookie('admin') },
      )
      expect(captured.statusCode).toBe(401)
    }
    const captured = await callChangeUsername(
      routes,
      { newUsername: 'alice', currentPassword: 'supersecret1' },
      { ip, cookie: sessionCookie('admin') },
    )
    expect(captured.statusCode).toBe(429)
  })

  it('rejects a username that strips to empty', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const captured = await callChangeUsername(
      routes,
      { newUsername: '\u007F', currentPassword: 'supersecret1' },
      { ip: '192.0.2.53', cookie: sessionCookie('admin') },
    )
    expect(captured.statusCode).toBe(400)
  })

  it('treats an unchanged username as a no-op without rotating the secret', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const before = getSessionSecret()
    const captured = await callChangeUsername(
      routes,
      { newUsername: '\u0001admin\u007F', currentPassword: 'supersecret1' },
      { ip: '192.0.2.54', cookie: sessionCookie('admin') },
    )
    expect(captured.statusCode).toBe(200)
    expect(JSON.parse(captured.body)).toEqual({ ok: true, username: 'admin' })
    expect(getSessionSecret()).toBe(before)
  })

  it('rotates the secret, re-issues a session, and stores the new username', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const oldCookie = sessionCookie('admin')
    const captured = await callChangeUsername(
      routes,
      { newUsername: 'alice', currentPassword: 'supersecret1' },
      { ip: '192.0.2.55', cookie: oldCookie },
    )
    expect(captured.statusCode).toBe(200)
    expect(JSON.parse(captured.body)).toEqual({ ok: true, username: 'alice' })
    // Old cookie is invalidated by the secret rotation
    const { auth } = fakeWebAuthContext('0.0.0.0')
    expect(auth.authenticate(requestWithCookie(oldCookie, remote))).toBe(false)
    // The re-issued cookie from the response authenticates the new secret
    const freshCookie = captured.setCookie?.split(';')[0]
    expect(freshCookie).toMatch(/^dsh_sid=/)
    expect(auth.authenticate(requestWithCookie(freshCookie, remote))).toBe(true)
    // The username changed; the password is untouched
    expect(getUsername()).toBe('alice')
    expect(validateCredentials('alice', 'supersecret1')).toBe(true)
    expect(validateCredentials('admin', 'supersecret1')).toBe(false)
  })

  it('allows a loopback caller without a session cookie', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('127.0.0.1')
    const captured = await callChangeUsername(
      routes,
      { newUsername: 'alice', currentPassword: 'supersecret1' },
      { ip: '127.0.0.1', loopback: true },
    )
    expect(captured.statusCode).toBe(200)
    expect(getUsername()).toBe('alice')
  })
})

// ── credential-store changePassword ──────────────────────────────────────────

describe('credential-store changePassword', () => {
  it('returns false when credentials are not set', () => {
    expect(changePassword('whatever', 'whatever1')).toBe(false)
  })

  it('returns false when the old password does not match', () => {
    registerCredentials('admin', 'supersecret1')
    expect(changePassword('wrong-password', 'newsecret1')).toBe(false)
    expect(validateCredentials('admin', 'supersecret1')).toBe(true)
  })

  it('replaces the password and rotates the secret on success', () => {
    registerCredentials('admin', 'supersecret1')
    const before = getSessionSecret()
    expect(changePassword('supersecret1', 'newsecret1')).toBe(true)
    expect(validateCredentials('admin', 'newsecret1')).toBe(true)
    expect(validateCredentials('admin', 'supersecret1')).toBe(false)
    expect(getSessionSecret()).not.toBe(before)
    expect(getUsername()).toBe('admin')
  })
})

// ── credential-store changeUsername ──────────────────────────────────────────

describe('credential-store changeUsername', () => {
  it('returns false when credentials are not set', () => {
    expect(changeUsername('alice', 'whatever')).toBe(false)
  })

  it('returns false when the current password does not match', () => {
    registerCredentials('admin', 'supersecret1')
    expect(changeUsername('alice', 'wrong-password')).toBe(false)
    expect(getUsername()).toBe('admin')
  })

  it('replaces the username and rotates the secret on success', () => {
    registerCredentials('admin', 'supersecret1')
    const before = getSessionSecret()
    expect(changeUsername('alice', 'supersecret1')).toBe(true)
    expect(getUsername()).toBe('alice')
    expect(validateCredentials('alice', 'supersecret1')).toBe(true)
    expect(validateCredentials('admin', 'supersecret1')).toBe(false)
    expect(getSessionSecret()).not.toBe(before)
  })
})

// ── loopback-login requirement (PR #17) ───────────────────────────────────────

describe('requireLoopbackLogin', () => {
  it('trusts loopback by default (flag off)', () => {
    const { auth } = fakeWebAuthContext('127.0.0.1')
    expect(auth.authenticate(requestWithCookie())).toBe(true)
  })

  it('requires a session from loopback once the flag is on', () => {
    registerCredentials('admin', 'supersecret1')
    setRequireLoopbackLogin(true)
    const { auth } = fakeWebAuthContext('127.0.0.1')
    // No cookie: loopback is no longer implicitly trusted.
    expect(auth.authenticate(requestWithCookie())).toBe(false)
    // With a valid session cookie: allowed.
    expect(auth.authenticate(requestWithCookie(sessionCookie('admin')))).toBe(true)
  })

  it('GET /api/auth/policy reports the current flag', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    let captured = jsonResponseCapture()
    await findRoute(routes, '/api/auth/policy').handler(
      httpRequest({ method: 'GET', ip: '192.0.2.91', host: 'dsh.example.com', cookie: sessionCookie('admin') }),
      captured.res,
    )
    expect(captured.captured.statusCode).toBe(200)
    expect(JSON.parse(captured.captured.body)).toEqual({ requireLoopbackLogin: false })

    setRequireLoopbackLogin(true)
    captured = jsonResponseCapture()
    await findRoute(routes, '/api/auth/policy').handler(
      httpRequest({ method: 'GET', ip: '192.0.2.92', host: 'dsh.example.com', cookie: sessionCookie('admin') }),
      captured.res,
    )
    expect(JSON.parse(captured.captured.body)).toEqual({ requireLoopbackLogin: true })
  })

  it('rejects an unauthenticated caller flipping the flag', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/policy', { requireLoopbackLogin: true }, '192.0.2.93')
    expect(res.statusCode).toBe(401)
  })

  it('flips the flag for an authenticated caller', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const captured = jsonResponseCapture()
    await findRoute(routes, '/api/auth/policy').handler(
      jsonRequest('POST', { requireLoopbackLogin: true }, { ip: '192.0.2.94', host: 'dsh.example.com', cookie: sessionCookie('admin') }),
      captured.res,
    )
    expect(captured.captured.statusCode).toBe(200)
    expect(getRequireLoopbackLogin()).toBe(true)
  })

  it('rejects a non-boolean payload', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const captured = jsonResponseCapture()
    await findRoute(routes, '/api/auth/policy').handler(
      jsonRequest('POST', { requireLoopbackLogin: 'yes' }, { ip: '192.0.2.95', host: 'dsh.example.com', cookie: sessionCookie('admin') }),
      captured.res,
    )
    expect(captured.captured.statusCode).toBe(400)
  })

  it('refuses to enable before any admin is registered', async () => {
    const { routes } = fakeWebAuthContext('127.0.0.1')
    const captured = jsonResponseCapture()
    await findRoute(routes, '/api/auth/policy').handler(
      jsonRequest('POST', { requireLoopbackLogin: true }, { ip: '127.0.0.1', host: '127.0.0.1:3080' }),
      captured.res,
    )
    // No credentials: the loopback caller is trusted, but enabling with no
    // account to log into must be rejected.
    expect(captured.captured.statusCode).toBe(400)
  })

  it('preserves the flag across a password change', () => {
    registerCredentials('admin', 'supersecret1')
    setRequireLoopbackLogin(true)
    changePassword('supersecret1', 'newsecret1')
    expect(getRequireLoopbackLogin()).toBe(true)
  })
})

// ── slider puzzle (settings-tab "人机验证") ──────────────────────────────────

/** Reads the challenge endpoint the way the login page does. */
async function fetchChallenge(routes: WebRoute[], ip: string, query = ''): Promise<Record<string, unknown>> {
  const { captured, res } = jsonResponseCapture()
  await findRoute(routes, '/api/auth/challenge').handler(
    httpRequest({ method: 'GET', ip, host: 'dsh.example.com', url: `/api/auth/challenge${query}` }),
    res,
  )
  return JSON.parse(captured.body) as Record<string, unknown>
}

/** A solved puzzle: the handle plus the drop only the store knows. */
async function solvePuzzle(routes: WebRoute[], ip: string): Promise<{ id: string; answer: string }> {
  const body = await fetchChallenge(routes, ip)
  const id = typeof body.id === 'string' ? body.id : ''
  const answer = sliderInternals.store.peek(id)?.payload.answer ?? { x: -1, y: -1 }
  return { id, answer: `${answer.x},${answer.y}` }
}

describe('slider policy', () => {
  it('is off by default, before and after registration', () => {
    expect(getSlideVerification()).toBe(false)
    registerCredentials('admin', 'supersecret1')
    expect(getSlideVerification()).toBe(false)
  })

  it('refuses to enable before any admin is registered, writing nothing', () => {
    expect(() => setSlideVerification(true)).toThrow()
    // The credential file's *existence* is what `hasCredentials()` reads as
    // "registered", so a file created just to hold this switch would close the
    // registration form permanently.
    expect(existsSync(authFile)).toBe(false)
    // Disabling is always a no-op, never an error.
    expect(() => setSlideVerification(false)).not.toThrow()
    expect(existsSync(authFile)).toBe(false)
  })

  it('GET /api/auth/challenge-policy reports the current flag', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    let captured = jsonResponseCapture()
    await findRoute(routes, '/api/auth/challenge-policy').handler(
      httpRequest({ method: 'GET', ip: '192.0.2.110', host: 'dsh.example.com', cookie: sessionCookie('admin') }),
      captured.res,
    )
    expect(captured.captured.statusCode).toBe(200)
    expect(JSON.parse(captured.captured.body)).toEqual({ slideVerification: false })

    setSlideVerification(true)
    captured = jsonResponseCapture()
    await findRoute(routes, '/api/auth/challenge-policy').handler(
      httpRequest({ method: 'GET', ip: '192.0.2.111', host: 'dsh.example.com', cookie: sessionCookie('admin') }),
      captured.res,
    )
    expect(JSON.parse(captured.captured.body)).toEqual({ slideVerification: true })
  })

  it('rejects an unauthenticated caller flipping the switch', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/challenge-policy', { slideVerification: true }, '192.0.2.112')
    expect(res.statusCode).toBe(401)
    expect(getSlideVerification()).toBe(false)
  })

  it('flips the switch for an authenticated caller', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const captured = jsonResponseCapture()
    await findRoute(routes, '/api/auth/challenge-policy').handler(
      jsonRequest('POST', { slideVerification: true }, { ip: '192.0.2.113', host: 'dsh.example.com', cookie: sessionCookie('admin') }),
      captured.res,
    )
    expect(captured.captured.statusCode).toBe(200)
    expect(getSlideVerification()).toBe(true)
  })

  it('rejects a non-boolean payload', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const captured = jsonResponseCapture()
    await findRoute(routes, '/api/auth/challenge-policy').handler(
      jsonRequest('POST', { slideVerification: 'yes' }, { ip: '192.0.2.114', host: 'dsh.example.com', cookie: sessionCookie('admin') }),
      captured.res,
    )
    expect(captured.captured.statusCode).toBe(400)
    expect(getSlideVerification()).toBe(false)
  })

  it('preserves the flag across a password change', () => {
    registerCredentials('admin', 'supersecret1')
    setSlideVerification(true)
    changePassword('supersecret1', 'newsecret1')
    expect(getSlideVerification()).toBe(true)
  })
})

describe('GET /api/auth/challenge', () => {
  it('answers enabled:false while the switch is off', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    // No cookie: the login page calls this before it has any session.
    expect(await fetchChallenge(routes, '192.0.2.115')).toEqual({ enabled: false })
  })

  it('issues an anonymous puzzle bound to the caller', async () => {
    registerCredentials('admin', 'supersecret1')
    setSlideVerification(true)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const body = await fetchChallenge(routes, '192.0.2.116')
    expect(body.enabled).toBe(true)
    expect(String(body.id)).toMatch(/^[0-9a-f]{32}$/)
    expect(String(body.background).startsWith('data:image/svg+xml;base64,')).toBe(true)
    expect(String(body.piece).startsWith('data:image/svg+xml;base64,')).toBe(true)
    // Geometry travels with the puzzle so the page hardcodes nothing.
    expect(body.width).toBe(300)
    expect(body.height).toBe(150)
    expect(typeof body.pieceWidth).toBe('number')
    expect(typeof body.pieceHeight).toBe('number')
    expect(typeof body.startX).toBe('number')
    expect(typeof body.startY).toBe('number')
    expect(typeof body.tolerance).toBe('number')
    // The piece never starts within a drop of the slot's row: lining it up is
    // real work on both axes.
    expect(Number(body.startY) - MAX_ANSWER_Y).toBeGreaterThan(TOLERANCE)
    expect(Number(body.startX)).toBeLessThan(96)
    expect(sliderInternals.store.peek(String(body.id))?.clientKey).toBe('192.0.2.116')
  })

  it('renders for the theme the page asks for', async () => {
    registerCredentials('admin', 'supersecret1')
    setSlideVerification(true)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const body = await fetchChallenge(routes, '192.0.2.117', '?theme=dark')
    const svg = Buffer.from(String(body.background).split(',')[1] ?? '', 'base64').toString('utf8')
    expect(svg).toContain('#42557d')
  })

  it('rejects anything but GET', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const { captured, res } = jsonResponseCapture()
    await findRoute(routes, '/api/auth/challenge').handler(
      httpRequest({ method: 'POST', ip: '192.0.2.118', host: 'dsh.example.com' }),
      res,
    )
    expect(captured.statusCode).toBe(405)
  })
})

describe('login with the slider puzzle on', () => {
  it('refuses a login that carries no puzzle', async () => {
    registerCredentials('admin', 'supersecret1')
    setSlideVerification(true)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1' }, '192.0.2.130')
    expect(res.statusCode).toBe(400)
    expect(JSON.parse(res.body)).toMatchObject({ challengeExpired: true })
    // The right password bought nothing, and no session was minted.
    expect(res.setCookie).toBeUndefined()
  })

  it('accepts a login that solves the puzzle', async () => {
    registerCredentials('admin', 'supersecret1')
    setSlideVerification(true)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.131'
    const solved = await solvePuzzle(routes, ip)
    const res = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1', challengeId: solved.id, challengeAnswer: solved.answer }, ip)
    expect(res.statusCode).toBe(200)
    expect(res.setCookie?.startsWith('dsh_sid=')).toBe(true)
  })

  it('refuses a drop that misses the slot', async () => {
    registerCredentials('admin', 'supersecret1')
    setSlideVerification(true)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.132'
    const body = await fetchChallenge(routes, ip)
    const answer = sliderInternals.store.peek(String(body.id))?.payload.answer ?? { x: 0, y: 0 }
    const res = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1', challengeId: body.id, challengeAnswer: `${answer.x + 60},${answer.y}` }, ip)
    expect(res.statusCode).toBe(400)
    expect(res.setCookie).toBeUndefined()
  })

  it('refuses a drop reported from another address', async () => {
    registerCredentials('admin', 'supersecret1')
    setSlideVerification(true)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const solved = await solvePuzzle(routes, '192.0.2.133')
    const res = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1', challengeId: solved.id, challengeAnswer: solved.answer }, '192.0.2.134')
    expect(res.statusCode).toBe(400)
    expect(JSON.parse(res.body)).toMatchObject({ challengeExpired: true })
  })

  it('burns the puzzle, so one solve buys one attempt', async () => {
    registerCredentials('admin', 'supersecret1')
    setSlideVerification(true)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.135'
    const solved = await solvePuzzle(routes, ip)
    const first = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1', challengeId: solved.id, challengeAnswer: solved.answer }, ip)
    expect(first.statusCode).toBe(200)
    // Same (valid) drop again: the puzzle is gone.
    const replay = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1', challengeId: solved.id, challengeAnswer: solved.answer }, ip)
    expect(replay.statusCode).toBe(400)
    expect(replay.setCookie).toBeUndefined()
  })

  it('counts a missed drop against the login lockout', async () => {
    registerCredentials('admin', 'supersecret1')
    setSlideVerification(true)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.136'
    for (let i = 0; i < 5; i += 1) {
      const solved = await solvePuzzle(routes, ip)
      const missed = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1', challengeId: solved.id, challengeAnswer: '0,0' }, ip)
      expect(missed.statusCode).toBe(400)
    }
    // Five missed puzzles is five failures: the correct password is locked out.
    const solved = await solvePuzzle(routes, ip)
    const locked = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1', challengeId: solved.id, challengeAnswer: solved.answer }, ip)
    expect(locked.statusCode).toBe(429)
  })

  it('gates a loopback caller too', async () => {
    // The switch is about the credential check, not the peer address: an
    // attacker running on the host is exactly who a loopback exemption would
    // let through.
    registerCredentials('admin', 'supersecret1')
    setSlideVerification(true)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1' }, '127.0.0.1')
    expect(res.statusCode).toBe(400)
  })

  it('leaves the login endpoint alone while the switch is off', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1' }, '192.0.2.137')
    expect(res.statusCode).toBe(200)
  })
})

// ── session lifetime (settings-tab "会话有效期") ─────────────────────────────

describe('session max age', () => {
  it('defaults to 14 days before and after registration', () => {
    expect(getSessionMaxAgeDays()).toBe(14)
    registerCredentials('admin', 'supersecret1')
    expect(getSessionMaxAgeDays()).toBe(14)
  })

  it('GET /api/auth/session-max-age reports the configured days', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    let captured = jsonResponseCapture()
    await findRoute(routes, '/api/auth/session-max-age').handler(
      httpRequest({ method: 'GET', ip: '192.0.2.96', host: 'dsh.example.com', cookie: sessionCookie('admin') }),
      captured.res,
    )
    expect(captured.captured.statusCode).toBe(200)
    expect(JSON.parse(captured.captured.body)).toEqual({ days: 14 })

    setSessionMaxAgeDays(90)
    captured = jsonResponseCapture()
    await findRoute(routes, '/api/auth/session-max-age').handler(
      httpRequest({ method: 'GET', ip: '192.0.2.97', host: 'dsh.example.com', cookie: sessionCookie('admin') }),
      captured.res,
    )
    expect(JSON.parse(captured.captured.body)).toEqual({ days: 90 })
  })

  it('persists the selected days for an authenticated caller', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const captured = jsonResponseCapture()
    await findRoute(routes, '/api/auth/session-max-age').handler(
      jsonRequest('POST', { days: 30 }, { ip: '192.0.2.98', host: 'dsh.example.com', cookie: sessionCookie('admin') }),
      captured.res,
    )
    expect(captured.captured.statusCode).toBe(200)
    expect(JSON.parse(captured.captured.body)).toEqual({ ok: true, days: 30 })
    expect(getSessionMaxAgeDays()).toBe(30)
  })

  it('is a no-op when the value is unchanged', () => {
    registerCredentials('admin', 'supersecret1')
    const before = getSessionSecret()
    setSessionMaxAgeDays(14)
    expect(getSessionMaxAgeDays()).toBe(14)
    // Unchanged value must not rewrite the file (and never rotates the secret).
    expect(getSessionSecret()).toBe(before)
  })

  it('rejects a value outside the selectable choices', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    for (const days of [10, -1, 0, '30', 30.5]) {
      const captured = jsonResponseCapture()
      await findRoute(routes, '/api/auth/session-max-age').handler(
        jsonRequest('POST', { days }, { ip: '192.0.2.99', host: 'dsh.example.com', cookie: sessionCookie('admin') }),
        captured.res,
      )
      expect(captured.captured.statusCode).toBe(400)
    }
    expect(getSessionMaxAgeDays()).toBe(14)
  })

  it('rejects an unauthenticated caller', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callEndpoint(routes, '/api/auth/session-max-age', { days: 30 }, '192.0.2.100')
    expect(res.statusCode).toBe(401)
    expect(getSessionMaxAgeDays()).toBe(14)
  })

  it('refuses to change before any admin is registered', async () => {
    const { routes } = fakeWebAuthContext('127.0.0.1')
    const captured = jsonResponseCapture()
    await findRoute(routes, '/api/auth/session-max-age').handler(
      jsonRequest('POST', { days: 30 }, { ip: '127.0.0.1', host: '127.0.0.1:3080' }),
      captured.res,
    )
    // No credentials: the loopback caller is trusted, but there is no session
    // store yet to attach a lifetime to.
    expect(captured.captured.statusCode).toBe(400)
  })

  it('never rotates the session secret (existing sessions keep their lifetime)', () => {
    registerCredentials('admin', 'supersecret1')
    const before = getSessionSecret()
    setSessionMaxAgeDays(180)
    expect(getSessionSecret()).toBe(before)
  })

  it('preserves the value across a password change', () => {
    registerCredentials('admin', 'supersecret1')
    setSessionMaxAgeDays(60)
    changePassword('supersecret1', 'newsecret1')
    expect(getSessionMaxAgeDays()).toBe(60)
  })

  it('issues login cookies whose Max-Age reflects the configured days', async () => {
    registerCredentials('admin', 'supersecret1')
    setSessionMaxAgeDays(3)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const captured = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1' }, '192.0.2.101')
    expect(captured.statusCode).toBe(200)
    const sessionCookieHeader = captured.setCookies?.find((value) => value.startsWith('dsh_sid='))
    expect(sessionCookieHeader).toBeDefined()
    // 3 days = 259200 seconds.
    expect(sessionCookieHeader).toContain('Max-Age=259200')
  })
})

describe('remote access sessions and devices', () => {
  const host = 'dsh.example.com:3080'

  it('issues a ledger-backed session and lists it as the current device', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, auth } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.120'
    const loginRequest = jsonRequest('POST', {
      username: 'admin',
      password: 'supersecret1',
    }, ip)
    loginRequest.headers['user-agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
    const loginCapture = jsonResponseCapture()
    await findRoute(routes, '/api/auth/login').handler(loginRequest, loginCapture.res)
    const login = loginCapture.captured
    expect(login.statusCode).toBe(200)
    const cookie = sessionCookieHeader(login)
    expect(cookie.startsWith('dsh_sid=')).toBe(true)
    expect(auth.authenticate(httpRequest({ host, ip, cookie }))).toBe(true)

    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host,
      ip,
      cookie,
      url: '/api/remote/access',
    }))
    expect(access.statusCode).toBe(200)
    const body = JSON.parse(access.body) as {
      currentManaged: boolean
      inviteTtlMs: number
      devices: Array<{ id: string; current: boolean; online: boolean; browser?: string; platform?: string }>
    }
    expect(body.currentManaged).toBe(true)
    expect(body.inviteTtlMs).toBe(120000)
    expect(body.devices).toHaveLength(1)
    expect(body.devices[0]).toMatchObject({
      current: true,
      online: false,
      browser: 'Microsoft Edge',
      platform: 'Windows',
    })
  })

  it('revokes the managed session on logout', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, auth } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.121'
    const login = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'supersecret1',
    }, ip)
    const cookie = sessionCookieHeader(login)

    const logout = await callRoute(routes, '/api/auth/logout', httpRequest({
      method: 'POST',
      host,
      ip,
      cookie,
    }))
    expect(logout.statusCode).toBe(200)
    expect(auth.authenticate(httpRequest({ host, ip, cookie }))).toBe(false)
    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host,
      ip,
      cookie,
      url: '/api/remote/access',
    }))
    expect(access.statusCode).toBe(401)
  })

  it('revokes another device without ending the current one', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, auth } = fakeWebAuthContext('0.0.0.0')
    const ipA = '192.0.2.122'
    const ipB = '192.0.2.123'
    const loginA = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'supersecret1',
    }, ipA)
    const loginB = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'supersecret1',
    }, ipB)
    const cookieA = sessionCookieHeader(loginA)
    const cookieB = sessionCookieHeader(loginB)

    const accessBefore = await callRoute(routes, '/api/remote/access', httpRequest({
      host,
      ip: ipA,
      cookie: cookieA,
      url: '/api/remote/access',
    }))
    const before = JSON.parse(accessBefore.body) as {
      devices: Array<{ id: string; current: boolean }>
    }
    expect(before.devices).toHaveLength(2)
    const other = before.devices.find(device => !device.current)
    expect(other).toBeDefined()

    const revoke = await callRoute(routes, '/api/remote/devices/revoke', jsonRequest('POST', {
      id: other?.id,
    }, { host, ip: ipA, cookie: cookieA }))
    expect(revoke.statusCode).toBe(200)
    expect(auth.authenticate(httpRequest({ host, ip: ipB, cookie: cookieB }))).toBe(false)
    expect(auth.authenticate(httpRequest({ host, ip: ipA, cookie: cookieA }))).toBe(true)
  })

  it('redeems a one-time login invitation exactly once', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, auth } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.124'
    const login = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'supersecret1',
    }, ip)
    const cookie = sessionCookieHeader(login)

    const create = await callRoute(routes, '/api/remote/invite', jsonRequest('POST', {}, {
      host,
      ip,
      cookie,
    }))
    expect(create.statusCode).toBe(200)
    const invite = JSON.parse(create.body) as { token: string; ttlMs: number }
    expect(invite.token).toMatch(/^[A-Za-z0-9_-]{40,}$/)
    expect(invite.ttlMs).toBe(120000)

    const invitedIp = '192.0.2.125'
    const redeem = await callRoute(routes, '/api/auth/invite/redeem', jsonRequest('POST', {
      token: invite.token,
    }, { host, ip: invitedIp }))
    expect(redeem.statusCode).toBe(200)
    const invited = sessionCookieHeader(redeem)
    expect(auth.authenticate(httpRequest({ host, ip: invitedIp, cookie: invited }))).toBe(true)

    const replay = await callRoute(routes, '/api/auth/invite/redeem', jsonRequest('POST', {
      token: invite.token,
    }, { host, ip: '192.0.2.126' }))
    expect(replay.statusCode).toBe(401)
  })

  it('keeps the remote access routes behind the session wall', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.127'
    const invite = await callRoute(routes, '/api/remote/invite', jsonRequest('POST', {}, { host, ip }))
    expect(invite.statusCode).toBe(401)
    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host,
      ip,
      url: '/api/remote/access',
    }))
    expect(access.statusCode).toBe(401)
  })

  it('closes an active WebSocket when another device is revoked', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, webServer } = fakeWebAuthContext('0.0.0.0')
    const ipA = '192.0.2.128'
    const ipB = '192.0.2.129'
    const loginA = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'supersecret1',
    }, ipA)
    const loginB = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'supersecret1',
    }, ipB)
    const cookieA = sessionCookieHeader(loginA)
    const cookieB = sessionCookieHeader(loginB)

    webServer.registerUpgrade({
      path: '/api/session-test.mux',
      handler: () => {},
    })
    let closed = false
    let closeListener: (() => void) | undefined
    const socket = {
      once: (event: string, listener: () => void) => {
        if (event === 'close') closeListener = listener
        return socket
      },
      destroy: () => {
        closed = true
        closeListener?.()
      },
    } as unknown as Duplex
    webServer.upgrades.get('/api/session-test.mux')!.handler(
      httpRequest({ host, ip: ipB, cookie: cookieB }),
      socket,
      Buffer.alloc(0),
    )

    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host,
      ip: ipA,
      cookie: cookieA,
      url: '/api/remote/access',
    }))
    const before = JSON.parse(access.body) as {
      devices: Array<{ id: string; current: boolean; online: boolean }>
    }
    const target = before.devices.find(device => !device.current)
    expect(target?.online).toBe(true)

    const revoke = await callRoute(routes, '/api/remote/devices/revoke', jsonRequest('POST', {
      id: target?.id,
    }, { host, ip: ipA, cookie: cookieA }))
    expect(revoke.statusCode).toBe(200)
    expect(closed).toBe(true)
  })

  it('rejects non-JSON and cross-site mutations on the remote access routes', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.130'
    const login = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'supersecret1',
    }, ip)
    const cookie = sessionCookieHeader(login)

    const nonJson = await callRoute(routes, '/api/remote/invite', httpRequest({
      method: 'POST',
      host,
      ip,
      cookie,
      url: '/api/remote/invite',
      headers: { 'content-type': 'text/plain' },
    }))
    expect(nonJson.statusCode).toBe(415)

    const crossSite = await callRoute(routes, '/api/remote/invite', httpRequest({
      method: 'POST',
      host,
      ip,
      cookie,
      url: '/api/remote/invite',
      headers: {
        'content-type': 'application/json',
        origin: 'https://evil.example',
        'sec-fetch-site': 'cross-site',
      },
    }))
    expect(crossSite.statusCode).toBe(403)
  })

  it('promotes a legacy cookie into device management on the access list request', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, auth } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.131'
    const legacy = sessionCookie('admin')
    expect(auth.authenticate(httpRequest({ host, ip, cookie: legacy }))).toBe(true)
    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host,
      ip,
      cookie: legacy,
      url: '/api/remote/access',
    }))
    expect(access.statusCode).toBe(200)
    const body = JSON.parse(access.body) as {
      currentManaged: boolean
      adopted: boolean
      devices: Array<{ current: boolean; online: boolean }>
    }
    expect(body.currentManaged).toBe(true)
    expect(body.adopted).toBe(true)
    expect(body.devices).toHaveLength(1)
    expect(body.devices[0]).toMatchObject({ current: true, online: false })

    // The response carries a ledger-backed replacement cookie; the old cookie
    // keeps working until its own expiry, as before.
    const managed = sessionCookieHeader(access)
    expect(managed).toMatch(/^dsh_sid=/)
    expect(managed).not.toBe(legacy)
    expect(auth.authenticate(httpRequest({ host, ip, cookie: managed }))).toBe(true)
    const followUp = await callRoute(routes, '/api/remote/access', httpRequest({
      host,
      ip,
      cookie: managed,
      url: '/api/remote/access',
    }))
    const second = JSON.parse(followUp.body) as { currentManaged: boolean; adopted: boolean; devices: unknown[] }
    expect(second.currentManaged).toBe(true)
    expect(second.adopted).toBe(false)
    expect(second.devices).toHaveLength(1)
  })

  it('adopts a loopback browser panel fetch but ignores scripts, cross-site requests and page navigations', async () => {
    registerCredentials('admin', 'supersecret1')
    const fallbackHandler: WebRoute['handler'] = async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<html>index</html>')
    }
    const { routes, webServer, auth } = fakeWebAuthContext('0.0.0.0', [], undefined, fallbackHandler)

    // Cookie-less loopback scripts stay unmanaged.
    const script = await callRoute(routes, '/api/remote/access', httpRequest({
      host: '127.0.0.1:3080',
      ip: '127.0.0.1',
      url: '/api/remote/access',
    }))
    expect(script.statusCode).toBe(200)
    expect(JSON.parse(script.body)).toMatchObject({ currentManaged: false, adopted: false })
    expect(script.setCookies ?? []).toEqual([])

    // Cross-site browser requests cannot trigger loopback adoption.
    for (const headers of [
      { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
      { 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin', origin: 'https://evil.example' },
      { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-site' },
      { 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'same-origin' },
    ]) {
      const crossSite = await callRoute(routes, '/api/remote/access', httpRequest({
        host: '127.0.0.1:3080',
        ip: '127.0.0.1',
        url: '/api/remote/access',
        headers,
      }))
      expect(crossSite.statusCode).toBe(200)
      expect(JSON.parse(crossSite.body)).toMatchObject({ currentManaged: false, adopted: false })
      expect(crossSite.setCookies ?? []).toEqual([])
    }

    // A same-origin browser fetch opening the panel is adopted, marked loopback.
    const browser = await callRoute(routes, '/api/remote/access', httpRequest({
      host: '127.0.0.1:3080',
      ip: '127.0.0.1',
      url: '/api/remote/access',
      headers: { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin' },
    }))
    expect(browser.statusCode).toBe(200)
    const adoptedBody = JSON.parse(browser.body) as {
      adopted: boolean
      currentManaged: boolean
      devices: Array<{ id: string; origin?: string; current: boolean }>
    }
    expect(adoptedBody).toMatchObject({ adopted: true, currentManaged: true })
    expect(adoptedBody.devices).toHaveLength(1)
    expect(adoptedBody.devices[0]).toMatchObject({ current: true, origin: 'loopback' })
    const managed = sessionCookieHeader(browser)
    expect(auth.authenticate(httpRequest({ host: '127.0.0.1:3080', ip: '127.0.0.1', cookie: managed }))).toBe(true)

    // A browser that cannot store cookies keeps hitting the same row: the
    // binding is retained after delivery instead of minting a new loopback
    // device on every poll.
    const cookieLessRetry = await callRoute(routes, '/api/remote/access', httpRequest({
      host: '127.0.0.1:3080',
      ip: '127.0.0.1',
      url: '/api/remote/access',
      headers: { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin' },
    }))
    expect(JSON.parse(cookieLessRetry.body)).toMatchObject({ adopted: true, currentManaged: true })
    expect(sessionCookieHeader(cookieLessRetry)).toBe(managed)
    expect((JSON.parse(cookieLessRetry.body) as { devices: unknown[] }).devices).toHaveLength(1)

    // A passive loopback session does not count as "signed in" while loopback
    // trust is active, so the account page keeps advertising 本机地址免登录.
    const status = await callRoute(routes, '/api/auth/status', httpRequest({
      host: '127.0.0.1:3080',
      ip: '127.0.0.1',
      cookie: managed,
    }))
    expect(JSON.parse(status.body)).toMatchObject({
      registered: true,
      authenticated: true,
      session: false,
      trusted: true,
      username: 'admin',
    })

    // Loopback-adopted devices cannot be revoked from device management.
    const revoke = await callRoute(routes, '/api/remote/devices/revoke', jsonRequest('POST', {
      id: adoptedBody.devices[0]!.id,
    }, { host: 'dsh.example.com', ip: '192.0.2.150', cookie: sessionCookie('admin') }))
    expect(revoke.statusCode).toBe(409)
    expect(JSON.parse(revoke.body)).toMatchObject({ error: expect.stringContaining('本机免登录') })

    // Page navigation never adopts: a legacy cookie visiting /index.html just
    // continues through the existing native-cookie path (no managed cookie).
    const legacy = sessionCookie('admin')
    const served = jsonResponseCapture()
    await webServer.fallback!(
      httpRequest({ url: '/index.html', host: 'dsh.example.com', ip: '192.0.2.151', accept: 'text/html', cookie: legacy }),
      served.res,
    )
    expect(served.captured.statusCode).toBe(200)
    expect(served.captured.body).toBe('<html>index</html>')
    expect((served.captured.setCookies ?? []).some(value => value.startsWith('dsh_sid='))).toBe(false)
  })

  it('rejects loopback adoption and passive loopback sessions once loopback login is required', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, webServer, auth } = fakeWebAuthContext('0.0.0.0')
    // First create a passive loopback session while the exemption is active.
    const browser = await callRoute(routes, '/api/remote/access', httpRequest({
      host: '127.0.0.1:3080',
      ip: '127.0.0.1',
      url: '/api/remote/access',
      headers: { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin' },
    }))
    expect(JSON.parse(browser.body)).toMatchObject({ adopted: true, currentManaged: true })
    const loopbackCookie = sessionCookieHeader(browser)

    // Turning the policy on (through the real endpoint) revokes that passive
    // session immediately.
    const policy = await callRoute(routes, '/api/auth/policy', jsonRequest('POST', {
      requireLoopbackLogin: true,
    }, { host: 'dsh.example.com', ip: '192.0.2.152', cookie: sessionCookie('admin') }))
    expect(policy.statusCode).toBe(200)
    expect(JSON.parse(policy.body)).toEqual({ ok: true, requireLoopbackLogin: true })

    // The old passive cookie is no longer accepted, and new loopback requests
    // are unauthenticated and never adopted.
    expect(JSON.parse((await callRoute(routes, '/api/auth/status', httpRequest({
      host: '127.0.0.1:3080',
      ip: '127.0.0.1',
      cookie: loopbackCookie,
    }))).body)).toMatchObject({
      registered: true,
      authenticated: false,
      session: false,
      trusted: false,
    })
    const denied = await callRoute(routes, '/api/remote/access', httpRequest({
      host: '127.0.0.1:3080',
      ip: '127.0.0.1',
      url: '/api/remote/access',
      headers: { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin' },
    }))
    expect(denied.statusCode).toBe(401)

    // A loopback WebSocket upgrade is not adopted either while the switch is on.
    makeUpgradeRoute(webServer, '/api/adopt-blocked.mux')
    const socket = { once: () => socket, destroy: () => {}, end: () => {} } as unknown as Duplex
    webServer.upgrades.get('/api/adopt-blocked.mux')!.handler(
      httpRequest({
        host: '127.0.0.1:3080',
        ip: '127.0.0.1',
        headers: { origin: 'http://127.0.0.1:3080', 'user-agent': 'Mozilla/5.0' },
      }),
      socket,
      Buffer.alloc(0),
    )

    // A legacy cookie (remote) still authenticates and adopts normally.
    const legacy = sessionCookie('admin')
    const adopted = await callRoute(routes, '/api/remote/access', httpRequest({
      host: 'dsh.example.com',
      ip: '192.0.2.153',
      cookie: legacy,
      url: '/api/remote/access',
    }))
    expect(JSON.parse(adopted.body)).toMatchObject({ adopted: true, currentManaged: true })
    // Only the legacy session was created; the blocked loopback WS left no row.
    expect((JSON.parse(adopted.body) as { devices: unknown[] }).devices).toHaveLength(1)

    // Turning the exemption back on does not resurrect the revoked cookie.
    setRequireLoopbackLogin(false)
    expect(JSON.parse((await callRoute(routes, '/api/auth/status', httpRequest({
      host: '127.0.0.1:3080',
      ip: '127.0.0.1',
      cookie: loopbackCookie,
    }))).body)).toMatchObject({
      registered: true,
      authenticated: true,
      session: false,
      trusted: true,
    })
    // The revoked cookie is not resurrected even for a non-loopback caller.
    expect(auth.authenticate(httpRequest({
      host: 'dsh.example.com',
      ip: '192.0.2.157',
      cookie: loopbackCookie,
    }))).toBe(false)
  })

  it('revokes a deferred session and closes its socket when the browser logs out', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, webServer } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.154'
    const legacy = sessionCookie('admin')
    makeUpgradeRoute(webServer, '/api/adopt-logout.mux')
    let closed = false
    let closeListener: (() => void) | undefined
    const socket = {
      once: (event: string, listener: () => void) => {
        if (event === 'close') closeListener = listener
        return socket
      },
      destroy: () => { closed = true; closeListener?.() },
    } as unknown as Duplex
    webServer.upgrades.get('/api/adopt-logout.mux')!.handler(
      httpRequest({ host: 'dsh.example.com', ip, cookie: legacy, headers: { 'user-agent': 'Mozilla/5.0 Chrome/131.0.0.0' } }),
      socket,
      Buffer.alloc(0),
    )
    expect(closed).toBe(false)
    const logout = await callRoute(routes, '/api/auth/logout', httpRequest({
      method: 'POST',
      host: 'dsh.example.com',
      ip,
      cookie: legacy,
    }))
    expect(logout.statusCode).toBe(200)
    expect(closed).toBe(true)

    // The deferred ledger row is gone: a fresh managed login sees only itself.
    const login = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'supersecret1' }, '192.0.2.155')
    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host: 'dsh.example.com',
      ip: '192.0.2.155',
      cookie: sessionCookieHeader(login),
      url: '/api/remote/access',
    }))
    expect((JSON.parse(access.body) as { devices: unknown[] }).devices).toHaveLength(1)
  })

  it('caps a legacy adoption at the old cookie expiry instead of renewing it for the full session lifetime', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.156'
    const legacy = sessionCookie('admin', 120)
    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host: 'dsh.example.com',
      ip,
      cookie: legacy,
      url: '/api/remote/access',
    }))
    expect(JSON.parse(access.body)).toMatchObject({ adopted: true, currentManaged: true })
    const managed = sessionCookieHeader(access)
    const raw = managed.slice('dsh_sid='.length)
    const payload = JSON.parse(Buffer.from(raw.slice(0, raw.indexOf('.')), 'base64url').toString('utf8')) as { e: number }
    const nowSec = Math.floor(Date.now() / 1000)
    expect(payload.e).toBeGreaterThanOrEqual(nowSec)
    expect(payload.e).toBeLessThanOrEqual(nowSec + 125)
    // The browser-side Max-Age is capped to the same short lifetime.
    const captured = access.setCookies?.find(value => value.startsWith('dsh_sid=')) ?? ''
    const maxAge = Number(/Max-Age=(\d+)/.exec(captured)?.[1])
    expect(maxAge).toBeGreaterThan(0)
    expect(maxAge).toBeLessThanOrEqual(125)
  })

  it('tracks a legacy-cookie WebSocket under a deferred session and reuses it on adoption', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, webServer, auth } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.140'
    const legacy = sessionCookie('admin')
    makeUpgradeRoute(webServer, '/api/adopt-legacy.mux')
    let closed = false
    let closeListener: (() => void) | undefined
    const socket = {
      once: (event: string, listener: () => void) => {
        if (event === 'close') closeListener = listener
        return socket
      },
      destroy: () => { closed = true; closeListener?.() },
    } as unknown as Duplex
    webServer.upgrades.get('/api/adopt-legacy.mux')!.handler(
      httpRequest({ host, ip, cookie: legacy, headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0.0.0' } }),
      socket,
      Buffer.alloc(0),
    )
    expect(closed).toBe(false)
    // The pending row is marked so a restart can drop it instead of leaving a
    // duplicate offline device behind.
    const ledgerFile = join(authDir, 'web-auth-sessions.json')
    const pendingRow = (JSON.parse(readFileSync(ledgerFile, 'utf8')) as {
      sessions: Array<{ origin?: string; deferred?: boolean }>
    }).sessions[0]
    expect(pendingRow).toMatchObject({ origin: 'legacy', deferred: true })

    // The deferred session is online before the browser ever gets its cookie.
    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host,
      ip,
      cookie: legacy,
      url: '/api/remote/access',
    }))
    const body = JSON.parse(access.body) as {
      adopted: boolean
      currentManaged: boolean
      devices: Array<{ id: string; current: boolean; online: boolean; browser?: string }>
    }
    expect(body.adopted).toBe(true)
    expect(body.currentManaged).toBe(true)
    expect(body.devices).toHaveLength(1)
    expect(body.devices[0]).toMatchObject({ current: true, online: true, browser: 'Chrome' })
    const managed = sessionCookieHeader(access)
    expect(managed).not.toBe(legacy)
    expect(auth.authenticate(httpRequest({ host, ip, cookie: managed }))).toBe(true)
    // Delivering the cookie clears the pending marker so the row survives a
    // restart as a normal managed session.
    const deliveredRow = (JSON.parse(readFileSync(ledgerFile, 'utf8')) as {
      sessions: Array<{ origin?: string; deferred?: boolean }>
    }).sessions[0]
    expect(deliveredRow.origin).toBe('legacy')
    expect(deliveredRow.deferred).toBeUndefined()

    // If the browser still presents the old cookie (for example it could not
    // store the replacement), the retained binding hands back the same row
    // instead of minting a duplicate device.
    const oldCookieRetry = await callRoute(routes, '/api/remote/access', httpRequest({
      host,
      ip,
      cookie: legacy,
      url: '/api/remote/access',
    }))
    expect(sessionCookieHeader(oldCookieRetry)).toBe(managed)
    expect((JSON.parse(oldCookieRetry.body) as { devices: unknown[] }).devices).toHaveLength(1)

    const followUp = await callRoute(routes, '/api/remote/access', httpRequest({
      host,
      ip,
      cookie: managed,
      url: '/api/remote/access',
    }))
    const second = JSON.parse(followUp.body) as { adopted: boolean; devices: Array<{ current: boolean; online: boolean }> }
    expect(second.adopted).toBe(false)
    expect(second.devices).toHaveLength(1)
    expect(second.devices[0]).toMatchObject({ current: true, online: true })

    // Revoking the managed session also closes the socket tracked for it.
    const revoke = await callRoute(routes, '/api/remote/devices/revoke', jsonRequest('POST', {
      id: body.devices[0]!.id,
    }, { host, ip: '192.0.2.141', cookie: sessionCookie('admin') }))
    expect(revoke.statusCode).toBe(200)
    expect(closed).toBe(true)
  })

  it('tracks a loopback browser WebSocket under a deferred session and adopts it on the panel fetch', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, webServer } = fakeWebAuthContext('0.0.0.0')
    const userAgent = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
    makeUpgradeRoute(webServer, '/api/adopt-loopback.mux')
    const socket = {
      once: () => socket,
      destroy: () => {},
    } as unknown as Duplex
    webServer.upgrades.get('/api/adopt-loopback.mux')!.handler(
      httpRequest({
        host: '127.0.0.1:3080',
        ip: '127.0.0.1',
        headers: { origin: 'http://127.0.0.1:3080', 'user-agent': userAgent },
      }),
      socket,
      Buffer.alloc(0),
    )

    const browser = await callRoute(routes, '/api/remote/access', httpRequest({
      host: '127.0.0.1:3080',
      ip: '127.0.0.1',
      url: '/api/remote/access',
      headers: {
        'sec-fetch-mode': 'cors',
        'sec-fetch-site': 'same-origin',
        'user-agent': userAgent,
      },
    }))
    const body = JSON.parse(browser.body) as {
      adopted: boolean
      devices: Array<{ current: boolean; online: boolean; browser?: string; platform?: string }>
    }
    expect(body.adopted).toBe(true)
    expect(body.devices).toHaveLength(1)
    expect(body.devices[0]).toMatchObject({ current: true, online: true, browser: 'Chrome', platform: 'Linux' })
    expect(sessionCookieHeader(browser)).toMatch(/^dsh_sid=/)
  })

  it('rejects cross-site or headerless loopback upgrades and accepts a same-origin one', async () => {
    registerCredentials('admin', 'adoption-test-password')
    const { routes, webServer } = fakeWebAuthContext('0.0.0.0')
    const upgrade = (path: string, headers: Record<string, string>) => {
      makeUpgradeRoute(webServer, path)
      const socket = { once: () => socket, destroy: () => {} } as unknown as Duplex
      webServer.upgrades.get(path)!.handler(
        httpRequest({ host: '127.0.0.1:3080', ip: '127.0.0.1', headers }),
        socket,
        Buffer.alloc(0),
      )
    }
    upgrade('/api/adopt-cross.mux', { origin: 'https://evil.example', 'user-agent': 'Mozilla/5.0' })
    upgrade('/api/adopt-no-origin.mux', { 'user-agent': 'Mozilla/5.0' })
    upgrade('/api/adopt-same.mux', { origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' })

    const login = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'adoption-test-password' }, '192.0.2.160')
    const cookie = sessionCookieHeader(login)
    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host: 'dsh.example.com',
      ip: '192.0.2.160',
      cookie,
      url: '/api/remote/access',
    }))
    const body = JSON.parse(access.body) as { devices: Array<{ origin?: string }> }
    // The login session plus the single same-origin deferred loopback session.
    expect(body.devices).toHaveLength(2)
    expect(body.devices.filter(device => device.origin === 'loopback')).toHaveLength(1)
  })

  it('revokes a loopback deferred session on logout', async () => {
    registerCredentials('admin', 'adoption-test-password')
    const { routes, webServer } = fakeWebAuthContext('0.0.0.0')
    makeUpgradeRoute(webServer, '/api/adopt-loop-logout.mux')
    let closed = false
    let closeListener: (() => void) | undefined
    const socket = {
      once: (event: string, listener: () => void) => {
        if (event === 'close') closeListener = listener
        return socket
      },
      destroy: () => { closed = true; closeListener?.() },
    } as unknown as Duplex
    webServer.upgrades.get('/api/adopt-loop-logout.mux')!.handler(
      httpRequest({
        host: '127.0.0.1:3080',
        ip: '127.0.0.1',
        headers: { origin: 'http://127.0.0.1:3080', 'user-agent': 'Mozilla/5.0 Chrome/131.0.0.0' },
      }),
      socket,
      Buffer.alloc(0),
    )
    const logout = await callRoute(routes, '/api/auth/logout', httpRequest({
      method: 'POST',
      host: '127.0.0.1:3080',
      ip: '127.0.0.1',
      headers: { 'user-agent': 'Mozilla/5.0 Chrome/131.0.0.0' },
    }))
    expect(logout.statusCode).toBe(200)
    expect(closed).toBe(true)

    const login = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'adoption-test-password' }, '192.0.2.161')
    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host: 'dsh.example.com',
      ip: '192.0.2.161',
      cookie: sessionCookieHeader(login),
      url: '/api/remote/access',
    }))
    expect((JSON.parse(access.body) as { devices: unknown[] }).devices).toHaveLength(1)
  })

  it('drops deferred sessions when the signing secret rotates', async () => {
    registerCredentials('admin', 'rotation-old-password')
    const { routes, webServer } = fakeWebAuthContext('0.0.0.0')
    makeUpgradeRoute(webServer, '/api/adopt-rotate.mux')
    const socket = { once: () => socket, destroy: () => {} } as unknown as Duplex
    webServer.upgrades.get('/api/adopt-rotate.mux')!.handler(
      httpRequest({
        host: 'dsh.example.com',
        ip: '192.0.2.170',
        cookie: sessionCookie('admin'),
        headers: { 'user-agent': 'Mozilla/5.0 Chrome/131.0.0.0' },
      }),
      socket,
      Buffer.alloc(0),
    )
    changePassword('rotation-old-password', 'rotation-new-password')
    const login = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'rotation-new-password' }, '192.0.2.170')
    expect(login.statusCode).toBe(200)
    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host: 'dsh.example.com',
      ip: '192.0.2.170',
      cookie: sessionCookieHeader(login),
      url: '/api/remote/access',
    }))
    const body = JSON.parse(access.body) as { devices: Array<{ origin?: string }> }
    expect(body.devices).toHaveLength(1)
    expect(body.devices.some(device => device.origin === 'loopback')).toBe(false)
  })

  it('prunes loopback and undelivered legacy rows on activation while keeping delivered sessions', () => {
    registerCredentials('admin', 'secret1')
    const now = Date.now()
    const ledgerFile = join(authDir, 'web-auth-sessions.json')
    const row = (id: string, extra: Record<string, unknown>) => ({
      id,
      username: 'admin',
      createdAt: now - 1_000,
      expiresAt: now + 60_000,
      browser: 'Chrome',
      platform: 'Linux',
      ...extra,
    })
    writeFileSync(ledgerFile, JSON.stringify({
      version: 1,
      secretFingerprint: secretFingerprint(getSessionSecret() ?? ''),
      sessions: [
        row('a'.repeat(64), { origin: 'loopback' }),
        row('b'.repeat(64), { origin: 'loopback', deferred: true }),
        row('c'.repeat(64), { origin: 'legacy', deferred: true }),
        row('d'.repeat(64), { origin: 'legacy' }),
        row('e'.repeat(64), {}),
      ],
    }))
    fakeWebAuthContext('0.0.0.0')
    const remaining = (JSON.parse(readFileSync(ledgerFile, 'utf8')) as {
      sessions: Array<{ id: string }>
    }).sessions.map(entry => entry.id).sort()
    expect(remaining).toEqual(['d'.repeat(64), 'e'.repeat(64)])
  })

  it('parses only the exact dsh_sid cookie name', () => {
    registerCredentials('admin', 'secret1')
    const { auth } = fakeWebAuthContext('0.0.0.0')
    const valid = sessionCookie('admin')
    // A shadowing name containing the `dsh_sid=` substring must not win.
    expect(auth.authenticate(httpRequest({
      host: 'dsh.example.com',
      ip: '192.0.2.180',
      cookie: `x_dsh_sid=shadow; ${valid}`,
    }))).toBe(true)
    // Nor may a bad exact cookie be hidden by a valid shadowing one.
    expect(auth.authenticate(httpRequest({
      host: 'dsh.example.com',
      ip: '192.0.2.180',
      cookie: `x_dsh_sid=${valid.slice('dsh_sid='.length)}; dsh_sid=shadow`,
    }))).toBe(false)
  })

  it('shares one deferred record across same-key handshakes and closes every socket', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, webServer } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.181'
    const legacy = sessionCookie('admin')
    makeUpgradeRoute(webServer, '/api/adopt-multi.mux')
    const makeSocket = () => {
      const state = { closed: false }
      let listener: (() => void) | undefined
      const socket = {
        once: (event: string, fn: () => void) => {
          if (event === 'close') listener = fn
          return socket
        },
        destroy: () => { state.closed = true; listener?.() },
      } as unknown as Duplex
      return { socket, state }
    }
    const first = makeSocket()
    const second = makeSocket()
    for (const { socket } of [first, second]) {
      webServer.upgrades.get('/api/adopt-multi.mux')!.handler(
        httpRequest({ host: 'dsh.example.com', ip, cookie: legacy, headers: { 'user-agent': 'Mozilla/5.0 Chrome/131.0.0.0' } }),
        socket,
        Buffer.alloc(0),
      )
    }
    const ledger = JSON.parse(readFileSync(join(authDir, 'web-auth-sessions.json'), 'utf8')) as { sessions: unknown[] }
    expect(ledger.sessions).toHaveLength(1)

    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host: 'dsh.example.com',
      ip: '192.0.2.182',
      cookie: legacy,
      url: '/api/remote/access',
    }))
    const body = JSON.parse(access.body) as { devices: Array<{ id: string; online: boolean; current: boolean }> }
    expect(body.devices).toHaveLength(1)
    expect(body.devices[0]).toMatchObject({ current: true, online: true })

    const revoke = await callRoute(routes, '/api/remote/devices/revoke', jsonRequest('POST', {
      id: body.devices[0]!.id,
    }, { host: 'dsh.example.com', ip: '192.0.2.183', cookie: sessionCookie('admin') }))
    expect(revoke.statusCode).toBe(200)
    expect(first.state.closed).toBe(true)
    expect(second.state.closed).toBe(true)
  })

  it('revokes an already-delivered legacy binding when the browser logs out with the old cookie', async () => {
    registerCredentials('admin', 'adoption-test-password')
    const { routes, webServer } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.184'
    const legacy = sessionCookie('admin')
    makeUpgradeRoute(webServer, '/api/adopt-delivered-logout.mux')
    let closed = false
    let closeListener: (() => void) | undefined
    const socket = {
      once: (event: string, listener: () => void) => {
        if (event === 'close') closeListener = listener
        return socket
      },
      destroy: () => { closed = true; closeListener?.() },
    } as unknown as Duplex
    webServer.upgrades.get('/api/adopt-delivered-logout.mux')!.handler(
      httpRequest({ host: 'dsh.example.com', ip, cookie: legacy, headers: { 'user-agent': 'Mozilla/5.0 Chrome/131.0.0.0' } }),
      socket,
      Buffer.alloc(0),
    )
    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host: 'dsh.example.com',
      ip,
      cookie: legacy,
      url: '/api/remote/access',
    }))
    expect(JSON.parse(access.body)).toMatchObject({ adopted: true, currentManaged: true })
    const ledgerFile = join(authDir, 'web-auth-sessions.json')
    expect((JSON.parse(readFileSync(ledgerFile, 'utf8')) as { sessions: Array<{ deferred?: boolean }> }).sessions[0]?.deferred).toBeUndefined()

    // The browser never stored the replacement and still presents the old
    // cookie; logout must find the retained binding and revoke the row.
    const logout = await callRoute(routes, '/api/auth/logout', httpRequest({
      method: 'POST',
      host: 'dsh.example.com',
      ip,
      cookie: legacy,
      headers: { 'user-agent': 'Mozilla/5.0 Chrome/131.0.0.0' },
    }))
    expect(logout.statusCode).toBe(200)
    expect(closed).toBe(true)
    expect((JSON.parse(readFileSync(ledgerFile, 'utf8')) as { sessions: unknown[] }).sessions).toEqual([])
  })

  it('rejects a signed cookie whose session id is missing from the ledger', () => {
    registerCredentials('admin', 'supersecret1')
    const { auth } = fakeWebAuthContext('0.0.0.0')
    const exp = Math.floor(Date.now() / 1000) + 3600
    const payload = JSON.stringify({ u: 'admin', e: exp, s: 'x'.repeat(43) })
    const signature = signSession(payload)
    expect(signature).toBeDefined()
    const cookie = `dsh_sid=${Buffer.from(payload, 'utf8').toString('base64url')}.${signature}`
    expect(auth.authenticate(httpRequest({ host, ip: '192.0.2.132', cookie }))).toBe(false)
  })

  it('cancels a pending invitation when the password changes', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, auth } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.133'
    const login = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'supersecret1',
    }, ip)
    const cookie = sessionCookieHeader(login)
    const create = await callRoute(routes, '/api/remote/invite', jsonRequest('POST', {}, { host, ip, cookie }))
    const invite = JSON.parse(create.body) as { token: string }

    const change = await callRoute(routes, '/api/auth/change-password', jsonRequest('POST', {
      oldPassword: 'supersecret1',
      newPassword: 'newsecret1',
    }, { host, ip, cookie }))
    expect(change.statusCode).toBe(200)
    expect(auth.authenticate(httpRequest({ host, ip, cookie }))).toBe(false)
    expect(auth.authenticate(httpRequest({ host, ip, cookie: sessionCookieHeader(change) }))).toBe(true)

    const redeem = await callRoute(routes, '/api/auth/invite/redeem', jsonRequest('POST', {
      token: invite.token,
    }, { host, ip: '192.0.2.134' }))
    expect(redeem.statusCode).toBe(401)
  })

  it('closes live sockets and cancels invitations when the secret rotates outside a request', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, webServer, auth } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.135'
    const login = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'supersecret1',
    }, ip)
    const cookie = sessionCookieHeader(login)
    const create = await callRoute(routes, '/api/remote/invite', jsonRequest('POST', {}, { host, ip, cookie }))
    const invite = JSON.parse(create.body) as { token: string }

    webServer.registerUpgrade({ path: '/api/rotation-test.mux', handler: () => {} })
    let closed = false
    let closeListener: (() => void) | undefined
    const socket = {
      once: (event: string, listener: () => void) => {
        if (event === 'close') closeListener = listener
        return socket
      },
      destroy: () => {
        closed = true
        closeListener?.()
      },
    } as unknown as Duplex
    webServer.upgrades.get('/api/rotation-test.mux')!.handler(
      httpRequest({ host, ip, cookie }),
      socket,
      Buffer.alloc(0),
    )
    expect(closed).toBe(false)

    // Simulate the CLI `auth-reset`: credentials rotate while this process is
    // still running. The next ledger sync must clean up in-process state.
    changePassword('supersecret1', 'newsecret1')
    const relogin = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'newsecret1',
    }, ip)
    expect(relogin.statusCode).toBe(200)
    expect(closed).toBe(true)
    expect(auth.authenticate(httpRequest({ host, ip, cookie }))).toBe(false)
    expect(auth.authenticate(httpRequest({ host, ip, cookie: sessionCookieHeader(relogin) }))).toBe(true)

    const redeem = await callRoute(routes, '/api/auth/invite/redeem', jsonRequest('POST', {
      token: invite.token,
    }, { host, ip: '192.0.2.136' }))
    expect(redeem.statusCode).toBe(401)
  })

  it('rejects a pending invitation after an external secret rotation', async () => {
    registerCredentials('admin', 'supersecret1')
    const { routes, auth } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.137'
    const login = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'supersecret1',
    }, ip)
    const cookie = sessionCookieHeader(login)
    const create = await callRoute(routes, '/api/remote/invite', jsonRequest('POST', {}, { host, ip, cookie }))
    const invite = JSON.parse(create.body) as { token: string }

    // A separate CLI process rotates the credentials; this process has not
    // synchronised its ledger yet when the invitation is presented.
    changePassword('supersecret1', 'newsecret1')

    const redeem = await callRoute(routes, '/api/auth/invite/redeem', jsonRequest('POST', {
      token: invite.token,
    }, { host, ip: '192.0.2.138' }))
    expect(redeem.statusCode).toBe(401)
    expect(redeem.setCookies).toBeUndefined()
    expect(auth.authenticate(httpRequest({ host, ip, cookie }))).toBe(false)
  })

  it('returns 500 and keeps the session when logout cannot persist the revocation', async () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    registerCredentials('admin', 'supersecret1')
    const { routes, auth } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.140'
    const login = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'supersecret1',
    }, ip)
    const cookie = sessionCookieHeader(login)
    const originalMode = statSync(authDir).mode & 0o777
    try {
      chmodSync(authDir, 0o500)
      const logout = await callRoute(routes, '/api/auth/logout', httpRequest({
        method: 'POST',
        host,
        ip,
        cookie,
      }))
      expect(logout.statusCode).toBe(500)
      expect(logout.setCookies).toBeUndefined()
      expect(auth.authenticate(httpRequest({ host, ip, cookie }))).toBe(true)
    } finally {
      chmodSync(authDir, originalMode)
    }
    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host,
      ip,
      cookie,
      url: '/api/remote/access',
    }))
    expect(access.statusCode).toBe(200)
    const listed = JSON.parse(access.body) as { devices: unknown[] }
    expect(listed.devices).toHaveLength(1)
    const retry = await callRoute(routes, '/api/auth/logout', httpRequest({
      method: 'POST',
      host,
      ip,
      cookie,
    }))
    expect(retry.statusCode).toBe(200)
    expect(auth.authenticate(httpRequest({ host, ip, cookie }))).toBe(false)
  })

  it('returns 500 and keeps the target session when a device revocation cannot be persisted', async () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    registerCredentials('admin', 'supersecret1')
    const { routes, auth } = fakeWebAuthContext('0.0.0.0')
    const ipA = '192.0.2.141'
    const ipB = '192.0.2.142'
    const loginA = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'supersecret1',
    }, ipA)
    const loginB = await callEndpoint(routes, '/api/auth/login', {
      username: 'admin',
      password: 'supersecret1',
    }, ipB)
    const cookieA = sessionCookieHeader(loginA)
    const cookieB = sessionCookieHeader(loginB)
    const access = await callRoute(routes, '/api/remote/access', httpRequest({
      host,
      ip: ipA,
      cookie: cookieA,
      url: '/api/remote/access',
    }))
    const before = JSON.parse(access.body) as {
      devices: Array<{ id: string; current: boolean }>
    }
    const target = before.devices.find(device => !device.current)
    expect(target).toBeDefined()
    const originalMode = statSync(authDir).mode & 0o777
    try {
      chmodSync(authDir, 0o500)
      const revoke = await callRoute(routes, '/api/remote/devices/revoke', jsonRequest('POST', {
        id: target?.id,
      }, { host, ip: ipA, cookie: cookieA }))
      expect(revoke.statusCode).toBe(500)
      expect(auth.authenticate(httpRequest({ host, ip: ipB, cookie: cookieB }))).toBe(true)
    } finally {
      chmodSync(authDir, originalMode)
    }
    const after = await callRoute(routes, '/api/remote/access', httpRequest({
      host,
      ip: ipA,
      cookie: cookieA,
      url: '/api/remote/access',
    }))
    const listed = JSON.parse(after.body) as { devices: Array<{ id: string }> }
    expect(listed.devices.map(device => device.id)).toContain(target?.id)
  })
})

describe('remote pairing routes', () => {
  const host = 'dsh.example.com:3080'
  const password = 'pairing-test-password'
  const uuid = '11111111-1111-4111-8111-111111111111'
  const secret = 'p'.repeat(43)
  const sleep = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) })

  async function adminCookie(routes: WebRoute[], ip: string): Promise<string> {
    const login = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password }, ip)
    expect(login.statusCode).toBe(200)
    return sessionCookieHeader(login)
  }

  it('declares the applicant routes anonymous and the owner routes required', () => {
    registerCredentials('admin', password)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    expect(findRoute(routes, '/api/auth/pairing/request').auth).toBe('anonymous')
    expect(findRoute(routes, '/api/auth/pairing/status').auth).toBe('anonymous')
    expect(findRoute(routes, '/api/auth/pairing/cancel').auth).toBe('anonymous')
    expect(findRoute(routes, '/api/remote/pairing').auth).toBe('required')
    expect(findRoute(routes, '/api/remote/pairing/decide').auth).toBe('required')
  })

  it('rejects malformed, non-JSON, cross-site and unauthenticated calls', async () => {
    registerCredentials('admin', password)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const ip = '192.0.2.150'
    const bad = await callRoute(routes, '/api/auth/pairing/request', jsonRequest('POST', { id: 'nope', secret }, { host, ip }))
    expect(bad.statusCode).toBe(400)
    expect(bad.cacheControl).toBe('no-store')
    const plain = await callRoute(routes, '/api/auth/pairing/request', httpRequest({
      method: 'POST', host, ip, url: '/api/auth/pairing/request', headers: { 'content-type': 'text/plain' },
    }))
    expect(plain.statusCode).toBe(415)
    const cross = await callRoute(routes, '/api/auth/pairing/request', httpRequest({
      method: 'POST', host, ip, url: '/api/auth/pairing/request',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
    }))
    expect(cross.statusCode).toBe(403)
    const wrongSecret = await callRoute(routes, '/api/auth/pairing/status', jsonRequest('POST', { id: uuid, secret: 'q'.repeat(43) }, { host, ip }))
    expect(wrongSecret.statusCode).toBe(200)
    expect(JSON.parse(wrongSecret.body)).toEqual({ status: 'expired' })

    // Owner routes stay behind the session wall.
    const list = await callRoute(routes, '/api/remote/pairing', httpRequest({ host, ip, url: '/api/remote/pairing' }))
    expect(list.statusCode).toBe(401)
    const decide = await callRoute(routes, '/api/remote/pairing/decide', jsonRequest('POST', { id: uuid, decision: 'allow' }, { host, ip }))
    expect(decide.statusCode).toBe(401)
  })

  it('refuses pairing before an administrator exists', async () => {
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const res = await callRoute(routes, '/api/auth/pairing/request', jsonRequest('POST', { id: uuid, secret }, { host, ip: '192.0.2.151' }))
    expect(res.statusCode).toBe(409)
    expect(JSON.parse(res.body)).toMatchObject({ status: 'unregistered' })
  })

  it('approves a pairing, logs the applicant in once and replays the same cookies', async () => {
    registerCredentials('admin', password)
    const { routes, auth } = fakeWebAuthContext('0.0.0.0')
    const adminIp = '192.0.2.152'
    const applicantIp = '192.0.2.153'
    const admin = await adminCookie(routes, adminIp)

    const createReq = jsonRequest('POST', { id: uuid, secret }, { host, ip: applicantIp })
    createReq.headers['x-forwarded-for'] = '203.0.113.9'
    const create = await callRoute(routes, '/api/auth/pairing/request', createReq)
    expect(create.statusCode).toBe(200)
    const ticket = JSON.parse(create.body) as { id: string; code: string; sourceIp: string; expiresInMs: number; pollIntervalMs: number }
    expect(ticket.id).toBe(uuid)
    expect(ticket.code).toMatch(/^[2-9A-HJ-NP-Z]{8}$/u)
    expect(ticket.sourceIp).toBe(applicantIp)
    expect(ticket.pollIntervalMs).toBe(2000)
    expect(create.body).not.toContain(secret)

    const list = await callRoute(routes, '/api/remote/pairing', httpRequest({ host, ip: adminIp, cookie: admin, url: '/api/remote/pairing' }))
    expect(list.statusCode).toBe(200)
    const listed = JSON.parse(list.body) as { requests: Array<{ id: string; code: string; sourceIp: string }>; pollIntervalMs: number }
    expect(listed.pollIntervalMs).toBe(2000)
    expect(listed.requests).toEqual([{ id: uuid, code: ticket.code, sourceIp: applicantIp, expiresInMs: expect.any(Number) }])
    expect(list.body).not.toContain(secret)

    const badDecide = await callRoute(routes, '/api/remote/pairing/decide', jsonRequest('POST', { id: uuid, decision: 'maybe' }, { host, ip: adminIp, cookie: admin }))
    expect(badDecide.statusCode).toBe(400)

    const decide = await callRoute(routes, '/api/remote/pairing/decide', jsonRequest('POST', { id: uuid, decision: 'allow' }, { host, ip: adminIp, cookie: admin }))
    expect(decide.statusCode).toBe(200)
    expect(JSON.parse(decide.body)).toEqual({ result: 'approved' })
    const secondDecide = await callRoute(routes, '/api/remote/pairing/decide', jsonRequest('POST', { id: uuid, decision: 'deny' }, { host, ip: adminIp, cookie: admin }))
    expect(JSON.parse(secondDecide.body)).toEqual({ result: 'approved' })
    const afterDecision = await callRoute(routes, '/api/remote/pairing', httpRequest({ host, ip: adminIp, cookie: admin, url: '/api/remote/pairing' }))
    expect((JSON.parse(afterDecision.body) as { requests: unknown[] }).requests).toEqual([])

    // A poll inside the interval is throttled; the next one collects the cookies.
    const early = await callRoute(routes, '/api/auth/pairing/status', jsonRequest('POST', { id: uuid, secret }, { host, ip: applicantIp }))
    expect(early.statusCode).toBe(429)
    await sleep(2100)
    const pollReq = jsonRequest('POST', { id: uuid, secret }, { host, ip: applicantIp })
    pollReq.headers['user-agent'] = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
    const poll = await callRoute(routes, '/api/auth/pairing/status', pollReq)
    expect(poll.statusCode).toBe(200)
    expect(JSON.parse(poll.body)).toEqual({ status: 'completed' })
    const applicantCookie = sessionCookieHeader(poll)
    expect(auth.authenticate(httpRequest({ host, ip: applicantIp, cookie: applicantCookie }))).toBe(true)

    const access = await callRoute(routes, '/api/remote/access', httpRequest({ host, ip: adminIp, cookie: admin, url: '/api/remote/access' }))
    const devices = JSON.parse(access.body) as { devices: Array<{ browser?: string; platform?: string; current: boolean }> }
    expect(devices.devices).toHaveLength(2)
    expect(devices.devices.some(device => device.browser === 'Chrome' && device.platform === 'Linux' && !device.current)).toBe(true)

    // Replaying the approved ticket after the interval returns the same cookie
    // without creating another session.
    await sleep(2100)
    const replayReq = jsonRequest('POST', { id: uuid, secret }, { host, ip: applicantIp })
    replayReq.headers['user-agent'] = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
    const replay = await callRoute(routes, '/api/auth/pairing/status', replayReq)
    expect(replay.statusCode).toBe(200)
    expect(JSON.parse(replay.body)).toEqual({ status: 'completed' })
    expect(sessionCookieHeader(replay)).toBe(applicantCookie)
    const afterReplay = await callRoute(routes, '/api/remote/access', httpRequest({ host, ip: adminIp, cookie: admin, url: '/api/remote/access' }))
    expect((JSON.parse(afterReplay.body) as { devices: unknown[] }).devices).toHaveLength(2)
  })

  it('drops an approved pairing when the signing secret rotates', async () => {
    registerCredentials('admin', 'pairing-rotate-old')
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const adminIp = '192.0.2.156'
    const applicantIp = '192.0.2.157'
    const login = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'pairing-rotate-old' }, adminIp)
    expect(login.statusCode).toBe(200)
    const admin = sessionCookieHeader(login)

    const create = await callRoute(routes, '/api/auth/pairing/request', jsonRequest('POST', { id: uuid, secret }, { host, ip: applicantIp }))
    expect(create.statusCode).toBe(200)
    const allow = await callRoute(routes, '/api/remote/pairing/decide', jsonRequest('POST', { id: uuid, decision: 'allow' }, { host, ip: adminIp, cookie: admin }))
    expect(JSON.parse(allow.body)).toEqual({ result: 'approved' })

    // External `auth-reset`: the signing secret changes while the approved
    // request is still waiting for its first collection poll.
    changePassword('pairing-rotate-old', 'pairing-rotate-new')
    await sleep(2100)
    const status = await callRoute(routes, '/api/auth/pairing/status', jsonRequest('POST', { id: uuid, secret }, { host, ip: applicantIp }))
    expect(status.statusCode).toBe(200)
    expect(JSON.parse(status.body)).toEqual({ status: 'expired' })
    expect(status.setCookies ?? []).toEqual([])

    const relogin = await callEndpoint(routes, '/api/auth/login', { username: 'admin', password: 'pairing-rotate-new' }, adminIp)
    expect(relogin.statusCode).toBe(200)
    const list = await callRoute(routes, '/api/remote/pairing', httpRequest({ host, ip: adminIp, cookie: sessionCookieHeader(relogin), url: '/api/remote/pairing' }))
    expect((JSON.parse(list.body) as { requests: unknown[] }).requests).toEqual([])
  })

  it('answers oversized and non-object pairing bodies over a real HTTP socket', async () => {
    registerCredentials('admin', password)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const route = findRoute(routes, '/api/auth/pairing/request')
    const server = createServer((req, res) => { void route.handler(req, res) })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    try {
      const address = server.address()
      if (typeof address !== 'object' || address === null) throw new Error('server address unavailable')
      const url = `http://127.0.0.1:${address.port}/api/auth/pairing/request`
      const oversized = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: uuid, secret, pad: 'x'.repeat(8192) }),
      })
      expect(oversized.status).toBe(413)
      expect(await oversized.json()).toEqual({ status: 'invalid' })
      const nil = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'null',
      })
      expect(nil.status).toBe(400)
      expect(await nil.json()).toEqual({ status: 'invalid' })
    } finally {
      await new Promise<void>((resolve) => { server.close(() => resolve()) })
    }
  })

  it('denies and cancels without issuing sessions', async () => {
    registerCredentials('admin', password)
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const adminIp = '192.0.2.154'
    const applicantIp = '192.0.2.155'
    const admin = await adminCookie(routes, adminIp)

    const create = await callRoute(routes, '/api/auth/pairing/request', jsonRequest('POST', { id: uuid, secret }, { host, ip: applicantIp }))
    expect(create.statusCode).toBe(200)
    const deny = await callRoute(routes, '/api/remote/pairing/decide', jsonRequest('POST', { id: uuid, decision: 'deny' }, { host, ip: adminIp, cookie: admin }))
    expect(JSON.parse(deny.body)).toEqual({ result: 'denied' })
    await sleep(2100)
    const denied = await callRoute(routes, '/api/auth/pairing/status', jsonRequest('POST', { id: uuid, secret }, { host, ip: applicantIp }))
    expect(denied.statusCode).toBe(200)
    expect(JSON.parse(denied.body)).toEqual({ status: 'denied' })
    expect(denied.setCookies ?? []).toEqual([])

    // A different ticket can be cancelled by its applicant before approval.
    await sleep(1100)
    const uuid2 = '11111111-1111-4111-8111-111111111112'
    const second = await callRoute(routes, '/api/auth/pairing/request', jsonRequest('POST', { id: uuid2, secret }, { host, ip: applicantIp }))
    expect(second.statusCode).toBe(200)
    const cancelled = await callRoute(routes, '/api/auth/pairing/cancel', jsonRequest('POST', { id: uuid2, secret }, { host, ip: applicantIp }))
    expect(cancelled.statusCode).toBe(200)
    expect(JSON.parse(cancelled.body)).toEqual({ status: 'cancelled' })
    const decideCancelled = await callRoute(routes, '/api/remote/pairing/decide', jsonRequest('POST', { id: uuid2, decision: 'allow' }, { host, ip: adminIp, cookie: admin }))
    expect(JSON.parse(decideCancelled.body)).toEqual({ result: 'unavailable' })
    const access = await callRoute(routes, '/api/remote/access', httpRequest({ host, ip: adminIp, cookie: admin, url: '/api/remote/access' }))
    expect((JSON.parse(access.body) as { devices: unknown[] }).devices).toHaveLength(1)
  })
})

describe('i18n and Device Hub integration boundaries', () => {
  it('serves /login with Accept-CH and initial <html lang> matching request locale', async () => {
    const { routes } = fakeWebAuthContext('0.0.0.0')
    const loginRoute = routes.find(route => route.path === '/login')
    expect(loginRoute).toBeDefined()

    const run = async (headers: Record<string, string>) => {
      const req = new PassThrough()
      Object.assign(req, { method: 'GET', url: '/login', socket: { remoteAddress: '192.0.2.1' }, headers })
      req.end()
      let statusCode = 0
      let responseHeaders: Record<string, string | string[]> = {}
      let body = ''
      const res = {
        writeHead: (code: number, h?: Record<string, string | string[]>) => {
          statusCode = code
          responseHeaders = h ?? {}
        },
        end: (chunk?: string) => { body = chunk ?? '' },
      } as unknown as ServerResponse
      await loginRoute!.handler(req as unknown as IncomingMessage, res)
      return { statusCode, headers: responseHeaders, body }
    }

    const zh = await run({ 'accept-language': 'zh-CN,zh;q=0.9' })
    expect(zh.statusCode).toBe(200)
    expect(zh.headers['accept-ch']).toContain('Sec-CH-UA-Model')
    expect(String(zh.headers.vary)).toContain('Accept-Language')
    expect(String(zh.headers.vary)).toContain('X-DSH-Locale')
    expect(zh.body).toContain('<html lang="zh-CN">')

    const en = await run({ 'accept-language': 'en-US,en;q=0.9' })
    expect(en.statusCode).toBe(200)
    expect(en.body).toContain('<html lang="en">')

    const fallback = await run({})
    expect(fallback.statusCode).toBe(200)
    expect(fallback.body).toContain('<html lang="zh-CN">')
  })

  it('injects Accept-CH meta case-insensitively without duplicating existing tags', () => {
    const taps: Array<(html: string) => string> = []
    const webServer = {
      host: '0.0.0.0',
      port: 3080,
      exact: new Map<string, WebRoute>(),
      prefixes: new Map<string, WebRoute>(),
      upgrades: new Map(),
      fallback: undefined,
      register: () => () => {},
      registerUpgrade: () => () => {},
      registerFallback: () => () => {},
      tapIndex: (fn: (html: string) => string) => { taps.push(fn) },
    }
    const ctx = {
      get: (key: string) => (key === 'webStartup' ? { trustedHosts: [] } : undefined),
      provide: () => {},
      effect: (fn: () => void) => { fn() },
      on: () => () => {},
      webServer,
      logger: { info: () => {}, warn: () => {} },
    } as unknown as Context
    apply(ctx, {})

    expect(taps.length).toBeGreaterThan(0)
    const tappedUpper = taps[0]!('<html><HEAD><title>t</title></HEAD><body></body></html>')
    expect(tappedUpper).toContain('<meta http-equiv="Accept-CH"')
    expect(tappedUpper).toContain('</HEAD>')

    const already = '<html><head><meta http-equiv="accept-ch" content="Sec-CH-UA-Model"></head><body></body></html>'
    const tappedAgain = taps[0]!(already)
    expect(tappedAgain.match(/http-equiv=["']?accept-ch/gi)).toHaveLength(1)

    const unquoted = '<html><head><meta http-equiv=accept-ch content="Sec-CH-UA-Model"></head><body></body></html>'
    expect(taps[0]!(unquoted).match(/http-equiv=["']?accept-ch/gi)).toHaveLength(1)

    const lifetime = '<html><head><meta http-equiv="accept-ch-lifetime" content="86400"></head><body></body></html>'
    expect(taps[0]!(lifetime)).toContain('<meta http-equiv="Accept-CH"')

    const dataAttr = '<html><head><meta data-http-equiv="accept-ch" content="x"></head><body></body></html>'
    expect(taps[0]!(dataAttr)).toContain('<meta http-equiv="Accept-CH"')
  })

  it('manages deviceHub detach via scope.effect when available and via a single ctx.effect slot otherwise', () => {
    const cleanups: Array<() => unknown> = []
    let bridgeEffectRegistrations = 0
    const unregistered: string[] = []
    let injectCb: ((scope: { deviceHub?: unknown; connection?: unknown; effect?: (cb: () => () => void, label?: string) => void }) => void) | undefined
    const webServer = {
      host: '0.0.0.0',
      port: 3080,
      exact: new Map<string, WebRoute>(),
      prefixes: new Map<string, WebRoute>(),
      upgrades: new Map(),
      fallback: undefined,
      register: () => () => {},
      registerUpgrade: () => () => {},
      registerFallback: () => () => {},
      tapIndex: () => {},
    }
    const ctx = {
      get: (key: string) => (key === 'webStartup' ? { trustedHosts: [] } : undefined),
      provide: () => {},
      effect: (fn: () => unknown, label?: string) => {
        if (label === 'web-auth: deviceHub bridge') bridgeEffectRegistrations += 1
        const result = fn()
        if (typeof result === 'function') cleanups.push(result as () => unknown)
      },
      inject: (deps: readonly string[], cb: (scope: { deviceHub?: unknown; connection?: unknown }) => void) => {
        if (deps.includes('deviceHub') && deps.includes('connection')) injectCb = cb
      },
      on: () => () => {},
      webServer,
      logger: { info: () => {}, warn: () => {} },
    } as unknown as Context
    apply(ctx, {})
    expect(injectCb).toBeDefined()

    const makeHub = (name: string) => ({
      bind: () => () => {},
      pending: () => () => {},
      registerLogoutProvider: () => () => { unregistered.push(name) },
    })
    const connection = {
      createPeer: () => ({ id: 'p1', signal: new AbortController().signal, dispose: () => {} }),
    }

    // Primary path: scope.effect owns detachment directly.
    const scopeCleanups: Array<() => unknown> = []
    injectCb!({
      deviceHub: makeHub('scoped'),
      connection,
      effect: (cb) => {
        const result = cb()
        if (typeof result === 'function') scopeCleanups.push(result)
      },
    })
    expect(scopeCleanups).toHaveLength(1)
    scopeCleanups[0]!()
    expect(unregistered).toEqual(['scoped'])

    // Fallback path: repeated reloads replace the previous hub and keep only one ctx.effect slot.
    injectCb!({ deviceHub: makeHub('hub1'), connection })
    injectCb!({ deviceHub: makeHub('hub2'), connection })
    expect(bridgeEffectRegistrations).toBe(1)
    expect(unregistered).toContain('hub1')
    for (const cleanup of cleanups) cleanup()
    expect(unregistered).toContain('hub2')
  })
})
