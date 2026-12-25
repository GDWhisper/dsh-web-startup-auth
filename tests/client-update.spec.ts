import { describe, expect, it } from 'vitest'
import {
  PluginUpdateClient,
  UPDATE_APPLY_PATH,
  UPDATE_CHECK_PATH,
  UPDATE_NOTES_PATH,
  isSafeHttpUrl,
  pickReleaseLanguage,
} from '../src/client/update-store.ts'

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

function fetchFrom(handler: (url: string, init?: RequestInit) => Response | Promise<Response>, calls: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push(url)
    return handler(url, init)
  }) as typeof fetch
}

describe('release note helpers', () => {
  it('picks the Chinese or English half of a bilingual body', () => {
    const body = '中文第一行\n---\nEnglish first line'
    expect(pickReleaseLanguage(body, 'zh')).toBe('中文第一行')
    expect(pickReleaseLanguage(body, 'en')).toBe('English first line')
    expect(pickReleaseLanguage('only one half', 'en')).toBe('only one half')
    expect(pickReleaseLanguage('a\n---\nb\n---\nc', 'zh')).toBe('a\n---\nb\n---\nc')
  })

  it('allows only http(s) links', () => {
    expect(isSafeHttpUrl('https://github.com/GDWhisper/dsh-web-startup-auth')).toBe(true)
    expect(isSafeHttpUrl('http://127.0.0.1:3080/')).toBe(true)
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeHttpUrl('data:text/html,<script>')).toBe(false)
    expect(isSafeHttpUrl('/relative')).toBe(false)
  })
})

describe('PluginUpdateClient', () => {
  it('throttles checks and shares in-flight reads', async () => {
    let clock = 1000
    const calls: string[] = []
    const fetchImpl = fetchFrom(() => jsonResponse({ status: 'available', current: '0.1.19', latest: '0.1.20' }), calls)
    const client = new PluginUpdateClient({ fetchImpl, now: () => clock })
    expect(await Promise.all([client.check(), client.check()])).toHaveLength(2)
    expect(calls).toEqual([UPDATE_CHECK_PATH])
    clock += 5 * 60 * 1000
    await client.check()
    expect(calls).toHaveLength(1)
    clock += 6 * 60 * 1000
    await client.check()
    expect(calls).toHaveLength(2)
    await client.check(true)
    expect(calls).toHaveLength(3)
  })

  it('rejects double apply and treats pre-install rejections as failed', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let calls = 0
    const fetchImpl = fetchFrom(() => {
      calls += 1
      return gate.then(() => jsonResponse({ error: 'version must be newer' }, 400))
    })
    const client = new PluginUpdateClient({ fetchImpl })
    const first = client.apply('0.1.20')
    expect(await client.apply('0.1.20')).toBeUndefined()
    release()
    expect(await first).toMatchObject({ status: 'failed', message: 'version must be newer' })
    expect(calls).toBe(1)
  })

  it('lands on restart-required when the response is cut mid-install', async () => {
    const client = new PluginUpdateClient({
      fetchImpl: fetchFrom(() => { throw new TypeError('Failed to fetch') }),
    })
    const state = await client.apply('0.1.20')
    expect(state).toMatchObject({ status: 'restart-required' })
    expect(state?.installed).toBeUndefined()
  })

  it('drops a check that was in flight when apply starts', async () => {
    let releaseCheck!: (response: Response) => void
    const checkGate = new Promise<Response>((resolve) => { releaseCheck = resolve })
    const fetchImpl = fetchFrom((url) => {
      if (url === UPDATE_CHECK_PATH) return checkGate
      return jsonResponse({ status: 'restart-required', current: '0.1.19', installed: '0.1.20' })
    })
    const client = new PluginUpdateClient({ fetchImpl })
    const pendingCheck = client.check(true)
    await client.apply('0.1.20')
    releaseCheck(jsonResponse({ status: 'available', current: '0.1.19', latest: '0.1.20' }))
    expect(await pendingCheck).toBeUndefined()
    expect(client.currentState()?.status).toBe('restart-required')
  })

  it('caches release notes per version and forwards refresh', async () => {
    let clock = 1000
    const calls: string[] = []
    const fetchImpl = fetchFrom((url) => {
      calls.push(url)
      return jsonResponse({ version: '0.1.20', url: 'https://github.com/x/y/releases/tag/v0.1.20', body: 'notes', source: 'github' })
    })
    const client = new PluginUpdateClient({ fetchImpl, now: () => clock })
    expect((await client.releaseNotes('0.1.20')).body).toBe('notes')
    clock += 5 * 60 * 1000
    await client.releaseNotes('0.1.20')
    expect(calls).toHaveLength(1)
    await client.releaseNotes('0.1.20', true)
    expect(calls).toEqual([
      `${UPDATE_NOTES_PATH}?version=0.1.20`,
      `${UPDATE_NOTES_PATH}?version=0.1.20&refresh=1`,
    ])
  })
})
