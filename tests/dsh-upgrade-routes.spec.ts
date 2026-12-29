import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { PassThrough } from 'node:stream'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import {
  DSH_UPGRADE_ACK_PATH,
  DSH_UPGRADE_APPLY_PATH,
  DSH_UPGRADE_CHECK_PATH,
  DSH_UPGRADE_STATUS_PATH,
  createDshUpgradeRoutes,
  scheduleExitAfterResponse,
  type DshUpgradeRouteDeps,
} from '../src/dsh-upgrade-routes.ts'
import type { DshUpgradeApplyResult, DshUpgradeService } from '../src/dsh-upgrade.ts'
import type { DshUpgradeRecord } from '../src/dsh-upgrade-journal.ts'

type Captured = { status: number; body: Record<string, unknown>; cacheControl?: string }

function mockResponse(): { captured: Captured; res: ServerResponse } {
  const captured: Captured = { status: 0, body: {} }
  const res = {
    writeHead: (status: number, headers?: Record<string, string>) => {
      captured.status = status
      if (headers !== undefined) captured.cacheControl = headers['cache-control']
    },
    end: (body?: string) => {
      captured.body = body === undefined || body === '' ? {} : JSON.parse(body) as Record<string, unknown>
    },
  } as unknown as ServerResponse
  return { captured, res }
}

function mockRequest(options: {
  method?: string
  url?: string
  body?: unknown
  contentType?: string
  origin?: string
  secFetchSite?: string
  host?: string
  rawBody?: string
} = {}): IncomingMessage {
  const req = new PassThrough()
  Object.assign(req, {
    method: options.method ?? 'GET',
    url: options.url ?? '/',
    headers: {
      host: options.host ?? '127.0.0.1:3080',
      ...(options.contentType !== undefined ? { 'content-type': options.contentType } : {}),
      ...(options.origin !== undefined ? { origin: options.origin } : {}),
      ...(options.secFetchSite !== undefined ? { 'sec-fetch-site': options.secFetchSite } : {}),
    },
  })
  const payload = options.rawBody ?? (options.body === undefined ? '' : JSON.stringify(options.body))
  req.end(Buffer.from(payload, 'utf8'))
  return req as unknown as IncomingMessage
}

function record(): DshUpgradeRecord {
  const now = '2026-12-29T00:00:00.000Z'
  return { id: 'u1', phase: 'prepared', from: '0.3.0-rc.5', to: '0.4.0-rc.1', startedAt: now, updatedAt: now }
}

function setup(overrides: {
  apply?: (version: string) => Promise<DshUpgradeApplyResult>
  dismiss?: () => { ok: true; backupRetained?: boolean } | { ok: false; reason: 'active' | 'io'; message?: string }
} = {}) {
  const calls: { check: number; status: number; apply: string[]; dismiss: number; exited: number } = {
    check: 0, status: 0, apply: [], dismiss: 0, exited: 0,
  }
  const checkState = { status: 'available', current: '0.3.0-rc.5', latest: '0.4.0-rc.1', capability: { supported: true } }
  const statusState = { current: '0.3.0-rc.5', capability: { supported: true }, active: false }
  const acceptedRecord = record()
  const service = {
    async check() { calls.check += 1; return checkState },
    async status() { calls.status += 1; return statusState },
    async apply(version: string): Promise<DshUpgradeApplyResult> {
      calls.apply.push(version)
      return overrides.apply === undefined ? { kind: 'accepted', record: acceptedRecord } : overrides.apply(version)
    },
    dismiss() {
      calls.dismiss += 1
      return overrides.dismiss === undefined ? { ok: true as const } : overrides.dismiss()
    },
  } as unknown as DshUpgradeService
  const deps: DshUpgradeRouteDeps = {
    service,
    requestExit: () => { calls.exited += 1 },
  }
  const routes = createDshUpgradeRoutes(deps)
  return { routes, calls, acceptedRecord }
}

function findRoute(list: WebRoute[], path: string): WebRoute {
  const route = list.find(entry => entry.path === path)
  if (route === undefined) throw new Error(`missing route ${path}`)
  return route
}

async function call(list: WebRoute[], path: string, req: IncomingMessage): Promise<Captured> {
  const { captured, res } = mockResponse()
  await findRoute(list, path).handler(req, res)
  return captured
}

describe('DSH upgrade routes', () => {
  it('registers four required-auth exact routes with no-store responses', async () => {
    const { routes } = setup()
    expect(routes.map(route => route.path)).toEqual([
      DSH_UPGRADE_CHECK_PATH,
      DSH_UPGRADE_STATUS_PATH,
      DSH_UPGRADE_APPLY_PATH,
      DSH_UPGRADE_ACK_PATH,
    ])
    for (const route of routes) {
      expect(route.kind).toBe('exact')
      expect(route.auth).toBe('required')
    }
    const check = await call(routes, DSH_UPGRADE_CHECK_PATH, mockRequest())
    expect(check.status).toBe(200)
    expect(check.cacheControl).toBe('no-store')
    expect(check.body.status).toBe('available')
    const status = await call(routes, DSH_UPGRADE_STATUS_PATH, mockRequest())
    expect(status.status).toBe(200)
    expect(status.cacheControl).toBe('no-store')
    expect(status.body.active).toBe(false)
  })

  it('rejects the wrong method on every route', async () => {
    const { routes } = setup()
    for (const path of [DSH_UPGRADE_CHECK_PATH, DSH_UPGRADE_STATUS_PATH]) {
      expect((await call(routes, path, mockRequest({ method: 'POST' }))).status).toBe(405)
    }
    for (const path of [DSH_UPGRADE_APPLY_PATH, DSH_UPGRADE_ACK_PATH]) {
      expect((await call(routes, path, mockRequest({ method: 'GET' }))).status).toBe(405)
    }
  })

  it('enforces JSON content type and same-origin on POST routes', async () => {
    const { routes, calls } = setup()
    const applyBody = { version: '0.4.0-rc.1' }
    expect((await call(routes, DSH_UPGRADE_APPLY_PATH, mockRequest({ method: 'POST', body: applyBody }))).status).toBe(415)
    expect((await call(routes, DSH_UPGRADE_APPLY_PATH, mockRequest({
      method: 'POST', body: applyBody, contentType: 'application/json', origin: 'http://evil.example',
    }))).status).toBe(403)
    expect((await call(routes, DSH_UPGRADE_APPLY_PATH, mockRequest({
      method: 'POST', body: applyBody, contentType: 'application/json', secFetchSite: 'cross-site',
    }))).status).toBe(403)
    expect(calls.apply).toEqual([])
    expect((await call(routes, DSH_UPGRADE_ACK_PATH, mockRequest({ method: 'POST', body: {} }))).status).toBe(415)
    expect((await call(routes, DSH_UPGRADE_ACK_PATH, mockRequest({
      method: 'POST', body: {}, contentType: 'application/json', origin: 'http://evil.example',
    }))).status).toBe(403)
    expect(calls.dismiss).toBe(0)
  })

  it('parses the apply body, returns 202 and requests exit after response', async () => {
    const { routes, calls, acceptedRecord } = setup()
    const captured = await call(routes, DSH_UPGRADE_APPLY_PATH, mockRequest({
      method: 'POST',
      body: { version: ' 0.4.0-rc.1 ' },
      contentType: 'application/json',
      origin: 'http://127.0.0.1:3080',
      secFetchSite: 'same-origin',
    }))
    expect(calls.apply).toEqual(['0.4.0-rc.1'])
    expect(captured.status).toBe(202)
    expect(captured.body).toEqual({ status: 'accepted', upgrade: acceptedRecord, current: '0.3.0-rc.5' })
    expect(calls.exited).toBe(1)
  })

  it('rejects malformed JSON and lets the service answer refusals', async () => {
    const { routes, calls } = setup({
      apply: async () => ({ kind: 'refused', status: 409, error: 'blocked', reason: 'plugin-incompatible', message: 'nope' }),
    })
    const bad = await call(routes, DSH_UPGRADE_APPLY_PATH, mockRequest({
      method: 'POST', rawBody: '{not json', contentType: 'application/json',
    }))
    expect(bad.status).toBe(400)
    expect(calls.apply).toEqual([])
    const refused = await call(routes, DSH_UPGRADE_APPLY_PATH, mockRequest({
      method: 'POST', body: { version: '0.4.0-rc.1' }, contentType: 'application/json',
    }))
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({ error: 'blocked', reason: 'plugin-incompatible', message: 'nope' })
    expect(calls.exited).toBe(0)
  })

  it('turns service exceptions into 500 responses', async () => {
    const { routes } = setup({ apply: async () => { throw new Error('boom') } })
    const failed = await call(routes, DSH_UPGRADE_APPLY_PATH, mockRequest({
      method: 'POST', body: { version: '0.4.0-rc.1' }, contentType: 'application/json',
    }))
    expect(failed.status).toBe(500)
    expect(failed.body).toEqual({ error: 'boom' })
  })

  it('maps dismiss outcomes', async () => {
    const cleared = setup()
    const ok = await call(cleared.routes, DSH_UPGRADE_ACK_PATH, mockRequest({
      method: 'POST', body: {}, contentType: 'application/json',
    }))
    expect(ok.status).toBe(200)
    expect(ok.body).toEqual({ cleared: true })

    const retained = setup({ dismiss: () => ({ ok: true, backupRetained: true }) })
    const retainedOk = await call(retained.routes, DSH_UPGRADE_ACK_PATH, mockRequest({
      method: 'POST', body: {}, contentType: 'application/json',
    }))
    expect(retainedOk.status).toBe(200)
    expect(retainedOk.body).toEqual({ cleared: true, backupRetained: true })

    const active = setup({ dismiss: () => ({ ok: false, reason: 'active' }) })
    const conflict = await call(active.routes, DSH_UPGRADE_ACK_PATH, mockRequest({
      method: 'POST', body: {}, contentType: 'application/json',
    }))
    expect(conflict.status).toBe(409)
    expect(conflict.body).toEqual({ error: 'upgrade_in_progress' })

    const io = setup({ dismiss: () => ({ ok: false, reason: 'io', message: 'EACCES' }) })
    const failed = await call(io.routes, DSH_UPGRADE_ACK_PATH, mockRequest({
      method: 'POST', body: {}, contentType: 'application/json',
    }))
    expect(failed.status).toBe(500)
    expect(failed.body).toEqual({ error: 'dismiss_failed', message: 'EACCES' })
  })
})

describe('scheduleExitAfterResponse', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs the exit trigger once after finish, after the configured delay', () => {
    vi.useFakeTimers()
    const res = new EventEmitter() as unknown as ServerResponse
    const triggered: number[] = []
    scheduleExitAfterResponse(res, () => { triggered.push(Date.now()) }, 100, 5000)
    expect(triggered).toEqual([])
    res.emit('finish')
    res.emit('close')
    vi.advanceTimersByTime(99)
    expect(triggered).toEqual([])
    vi.advanceTimersByTime(1)
    expect(triggered).toHaveLength(1)
    vi.advanceTimersByTime(10_000)
    expect(triggered).toHaveLength(1)
  })

  it('uses the fallback when the response never signals completion', () => {
    vi.useFakeTimers()
    const res = new EventEmitter() as unknown as ServerResponse
    let triggered = 0
    scheduleExitAfterResponse(res, () => { triggered += 1 }, 10, 500)
    vi.advanceTimersByTime(499)
    expect(triggered).toBe(0)
    vi.advanceTimersByTime(510)
    expect(triggered).toBe(1)
  })
})
