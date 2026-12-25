import { describe, expect, it } from 'vitest'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { PassThrough } from 'node:stream'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import {
  PLUGIN_UPDATE_APPLY_PATH,
  PLUGIN_UPDATE_CHECK_PATH,
  PLUGIN_UPDATE_NOTES_PATH,
  createPluginUpdateRoutes,
} from '../src/plugin-update-routes.ts'
import { UpdateService, type UpdateManagerLike } from '../src/update.ts'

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

function routes(
  manager: UpdateManagerLike = {},
  fetchImpl?: typeof fetch,
  installExactVersion: (version: string, registry?: string) => Promise<{ version?: string; error?: string }> = async (version) => ({ version }),
): WebRoute[] {
  const svc = new UpdateService({
    resolveManager: () => manager,
    currentVersion: '0.1.19',
    installExactVersion,
    ...(fetchImpl === undefined ? {} : { fetchImpl }),
  })
  return createPluginUpdateRoutes({ service: svc })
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

describe('plugin update routes', () => {
  it('registers three required-auth exact routes with no-store responses', () => {
    const list = routes()
    expect(list.map(route => route.path)).toEqual([
      PLUGIN_UPDATE_CHECK_PATH,
      PLUGIN_UPDATE_NOTES_PATH,
      PLUGIN_UPDATE_APPLY_PATH,
    ])
    for (const route of list) {
      expect(route.kind).toBe('exact')
      expect(route.auth).toBe('required')
    }
  })

  it('answers the check state and rejects non-GET', async () => {
    const list = routes()
    const ok = await call(list, PLUGIN_UPDATE_CHECK_PATH, mockRequest())
    expect(ok.status).toBe(200)
    expect(ok.cacheControl).toBe('no-store')
    expect(ok.body.status).toBe('unsupported')
    const bad = await call(list, PLUGIN_UPDATE_CHECK_PATH, mockRequest({ method: 'POST' }))
    expect(bad.status).toBe(405)
  })

  it('validates notes version and forwards refresh', async () => {
    const urls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      urls.push(String(input))
      return { ok: true, status: 200, json: async () => ({ body: 'notes', html_url: 'https://github.com/x/y/releases/tag/v0.1.20' }) } as unknown as Response
    }) as typeof fetch
    const list = routes({}, fetchImpl)
    expect((await call(list, PLUGIN_UPDATE_NOTES_PATH, mockRequest({ url: '/api/plugin-update/notes?version=0.1.20-rc.1' }))).status).toBe(400)
    const notes = await call(list, PLUGIN_UPDATE_NOTES_PATH, mockRequest({ url: '/api/plugin-update/notes?version=0.1.20&refresh=1' }))
    expect(notes.status).toBe(200)
    expect(notes.body).toMatchObject({ version: '0.1.20', source: 'github', body: 'notes' })
    expect(urls[0]).toContain('/releases/tags/v0.1.20')
    expect((await call(list, PLUGIN_UPDATE_NOTES_PATH, mockRequest({ method: 'POST' }))).status).toBe(405)
  })

  it('enforces method, content-type, same-origin and version syntax on apply', async () => {
    const base = { method: 'POST', contentType: 'application/json', body: { version: '0.1.20' } }
    const list = routes()
    expect((await call(list, PLUGIN_UPDATE_APPLY_PATH, mockRequest({ ...base, method: 'GET' }))).status).toBe(405)
    expect((await call(list, PLUGIN_UPDATE_APPLY_PATH, mockRequest({ ...base, contentType: 'text/plain' }))).status).toBe(415)
    expect((await call(list, PLUGIN_UPDATE_APPLY_PATH, mockRequest({ ...base, origin: 'https://evil.example', secFetchSite: 'cross-site' }))).status).toBe(403)
    expect((await call(list, PLUGIN_UPDATE_APPLY_PATH, mockRequest({ ...base, secFetchSite: 'cross-site' }))).status).toBe(403)
    expect((await call(list, PLUGIN_UPDATE_APPLY_PATH, mockRequest({ ...base, body: { version: '0.1.18' } }))).status).toBe(400)
    expect((await call(list, PLUGIN_UPDATE_APPLY_PATH, mockRequest({ ...base, body: { version: '0.1.20-rc.1' } }))).status).toBe(400)
    expect((await call(list, PLUGIN_UPDATE_APPLY_PATH, mockRequest({ ...base, rawBody: '{not json' }))).status).toBe(400)
  })

  it('maps service states to 200/409/503 with no-store', async () => {
    const manager: UpdateManagerLike = {
      listBundles: async () => [{ name: 'dsh-web-startup-auth', installed: true, source: 'dsh-web-startup-auth@^0.1.19', version: '0.1.19' }],
      registries: async () => ({ resolved: 'https://registry.npmjs.org' }),
    }
    const applied = await call(routes(manager), PLUGIN_UPDATE_APPLY_PATH, mockRequest({
      method: 'POST',
      contentType: 'application/json',
      body: { version: '0.1.20' },
    }))
    expect(applied.status).toBe(200)
    expect(applied.body).toEqual({ status: 'restart-required', current: '0.1.19', installed: '0.1.20' })
    expect(applied.cacheControl).toBe('no-store')

    const unsupported = await call(routes(), PLUGIN_UPDATE_APPLY_PATH, mockRequest({
      method: 'POST',
      contentType: 'application/json',
      body: { version: '0.1.20' },
    }))
    expect(unsupported.status).toBe(503)
    expect(unsupported.body.status).toBe('unsupported')
  })

  it('reports source-install and accepts a same-origin JSON POST', async () => {
    const list = routes({
      listBundles: async () => [{
        name: 'dsh-web-startup-auth',
        installed: true,
        source: 'link:../dsh-web-startup-auth',
        version: '0.1.19',
      }],
      registries: async () => ({ resolved: 'https://registry.npmjs.org' }),
    })
    const check = await call(list, PLUGIN_UPDATE_CHECK_PATH, mockRequest())
    expect(check.body.status).toBe('source-install')
    const apply = await call(list, PLUGIN_UPDATE_APPLY_PATH, mockRequest({
      method: 'POST',
      contentType: 'application/json; charset=utf-8',
      body: { version: '0.1.20' },
      origin: 'http://127.0.0.1:3080',
      secFetchSite: 'same-origin',
    }))
    expect(apply.status).toBe(200)
    expect(apply.body.status).toBe('source-install')
  })

  it('answers 409 applying while an install is in flight', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const list = routes({
      listBundles: async () => [{
        name: 'dsh-web-startup-auth',
        installed: true,
        source: 'dsh-web-startup-auth@^0.1.19',
        version: '0.1.19',
      }],
      registries: async () => ({ resolved: 'https://registry.npmjs.org' }),
    }, undefined, async (version) => {
      await gate
      return { version }
    })
    const req = () => mockRequest({
      method: 'POST',
      contentType: 'application/json',
      body: { version: '0.1.20' },
    })
    const first = call(list, PLUGIN_UPDATE_APPLY_PATH, req())
    const second = await call(list, PLUGIN_UPDATE_APPLY_PATH, req())
    expect(second.status).toBe(409)
    expect(second.body.status).toBe('applying')
    release()
    expect((await first).status).toBe(200)
  })

  it('emits update_applied and update_failed events and ignores throwing onEvent callbacks', async () => {
    const events: Array<{ level: string; event: string; meta?: Record<string, string | number | boolean> }> = []
    const onEvent = (event: { level: 'info' | 'error'; event: string; message: string; meta?: Record<string, string | number | boolean> }) => {
      events.push({ level: event.level, event: event.event, meta: event.meta })
      throw new Error('event sink boom')
    }
    const manager: UpdateManagerLike = {
      listBundles: async () => [{ name: 'dsh-web-startup-auth', installed: true, source: 'dsh-web-startup-auth@^0.1.19', version: '0.1.19' }],
      registries: async () => ({ resolved: 'https://registry.npmjs.org' }),
    }
    const okService = new UpdateService({
      resolveManager: () => manager,
      currentVersion: '0.1.19',
      installExactVersion: async (version) => ({ version }),
    })
    const okRoutes = createPluginUpdateRoutes({ service: okService, onEvent })
    const applied = await call(okRoutes, PLUGIN_UPDATE_APPLY_PATH, mockRequest({
      method: 'POST',
      contentType: 'application/json',
      body: { version: '0.1.20' },
    }))
    expect(applied.status).toBe(200)
    expect(events[0]).toEqual({
      level: 'info',
      event: 'update_applied',
      meta: { fromVersion: '0.1.19', toVersion: '0.1.20' },
    })

    const failService = new UpdateService({
      resolveManager: () => manager,
      currentVersion: '0.1.19',
      installExactVersion: async () => ({ error: 'pnpm failed' }),
    })
    const failRoutes = createPluginUpdateRoutes({ service: failService, onEvent })
    const failed = await call(failRoutes, PLUGIN_UPDATE_APPLY_PATH, mockRequest({
      method: 'POST',
      contentType: 'application/json',
      body: { version: '0.1.20' },
    }))
    expect(failed.status).toBe(200)
    expect(failed.body.status).toBe('failed')
    expect(events[1]).toEqual({
      level: 'error',
      event: 'update_failed',
      meta: { reason: 'pnpm failed' },
    })
  })
})
