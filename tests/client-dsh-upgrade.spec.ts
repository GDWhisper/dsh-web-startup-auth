import { describe, expect, it } from 'vitest'
import {
  DSH_UPGRADE_ACK_PATH,
  DSH_UPGRADE_APPLY_PATH,
  DSH_UPGRADE_CHECK_PATH,
  DshUpgradeClient,
  formatNodeWarning,
  formatPluginIncompatibleReason,
  isDshUpgradeTerminalPhase,
  parseDshUpgradeCheckState,
  parseDshUpgradeStatusState,
  sanitizeDshUpgradeRecord,
} from '../src/client/dsh-upgrade-store.ts'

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

function checkBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    status: 'available',
    current: '0.3.0-rc.5',
    latest: '0.4.0-rc.1',
    channel: 'next',
    capability: { supported: true, manager: 'npm' },
    upgrade: {
      id: 'u1', phase: 'succeeded', from: '0.3.0-rc.5', to: '0.4.0-rc.1',
      startedAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:01:00.000Z',
    },
    ...overrides,
  }
}

describe('DSH upgrade response parsing', () => {
  it('accepts the check contract and rejects missing minimum fields', () => {
    expect(parseDshUpgradeCheckState(checkBody())).toMatchObject({
      status: 'available', current: '0.3.0-rc.5', latest: '0.4.0-rc.1', channel: 'next',
      capability: { supported: true, manager: 'npm' },
      upgrade: { phase: 'succeeded' },
    })
    expect(parseDshUpgradeCheckState(null)).toBeUndefined()
    expect(parseDshUpgradeCheckState({ ...checkBody(), status: 'nope' })).toBeUndefined()
    expect(parseDshUpgradeCheckState({ ...checkBody(), capability: {} })).toBeUndefined()
    expect(parseDshUpgradeCheckState({ ...checkBody(), capability: { supported: true, reason: 'bogus' } }))
      .toMatchObject({ capability: { supported: true } })
    expect(parseDshUpgradeCheckState(checkBody({
      status: 'unsupported',
      reason: 'host-version-unavailable',
      capability: { supported: false, reason: 'host-version-unavailable' },
    }))).toMatchObject({ status: 'unsupported', reason: 'host-version-unavailable' })
    expect(parseDshUpgradeCheckState(checkBody({
      warning: 'node-incompatible',
      nodeRange: '^24.22.3 || >=26.13.1',
      nodeVersion: 'v24.15.0',
    }))).toMatchObject({
      status: 'available', warning: 'node-incompatible',
      nodeRange: '^24.22.3 || >=26.13.1', nodeVersion: 'v24.15.0',
    })
  })

  it('formats the soft Node warning with official range, current version and non-blocking semantics', () => {
    const text = formatNodeWarning({ nodeRange: '^24.22.3 || >=26.13.1', nodeVersion: 'v24.15.0' })
    expect(text).toContain('^24.22.3 || >=26.13.1')
    expect(text).toContain('v24.15.0')
    expect(text).toContain('官方声明')
    expect(text).toContain('仍可升级')
    expect(text.length).toBeLessThan(130)
  })

  it('sanitizes journal records and drops malformed ones', () => {
    expect(sanitizeDshUpgradeRecord(checkBody().upgrade)).toMatchObject({ id: 'u1', phase: 'succeeded' })
    expect(sanitizeDshUpgradeRecord({ ...checkBody().upgrade as object, phase: 'mystery' })).toBeUndefined()
    expect(sanitizeDshUpgradeRecord({ ...checkBody().upgrade as object, from: 7 })).toBeUndefined()
    expect(sanitizeDshUpgradeRecord({ ...checkBody().upgrade as object, phase: 'failed', failure: 'rollback-failed' }))
      .toMatchObject({ phase: 'failed', failure: 'rollback-failed' })
    expect(sanitizeDshUpgradeRecord({ ...checkBody().upgrade as object, failure: 'not-a-failure' }))
      .not.toHaveProperty('failure')
    expect(isDshUpgradeTerminalPhase('failed')).toBe(true)
    expect(isDshUpgradeTerminalPhase('prepared')).toBe(false)
  })

  it('parses the status contract', () => {
    const parsed = parseDshUpgradeStatusState({
      current: '0.4.0-rc.1',
      active: true,
      capability: { supported: true, manager: 'npm' },
      upgrade: { ...checkBody().upgrade as object, phase: 'restarting' },
    })
    expect(parsed).toMatchObject({ current: '0.4.0-rc.1', active: true, upgrade: { phase: 'restarting' } })
    expect(parseDshUpgradeStatusState({ current: 'x', capability: { supported: true } })).toBeUndefined()
    expect(parseDshUpgradeStatusState({ current: 'x', active: true })).toBeUndefined()
  })
})

describe('DshUpgradeClient', () => {
  it('throttles checks, shares in-flight reads and supports forced refresh', async () => {
    let clock = 1000
    const calls: string[] = []
    const client = new DshUpgradeClient({
      fetchImpl: fetchFrom(() => jsonResponse(checkBody()), calls),
      now: () => clock,
    })
    expect(await Promise.all([client.check(), client.check()])).toHaveLength(2)
    expect(calls).toEqual([DSH_UPGRADE_CHECK_PATH])
    clock += 5 * 60 * 1000
    await client.check()
    expect(calls).toHaveLength(1)
    clock += 6 * 60 * 1000
    await client.check()
    expect(calls).toHaveLength(2)
    await client.check(true)
    expect(calls).toHaveLength(3)
  })

  it('keeps an error message when the check cannot be read', async () => {
    const client = new DshUpgradeClient({
      fetchImpl: fetchFrom(() => jsonResponse({ error: 'not found' }, 404)),
    })
    expect(await client.check()).toBeUndefined()
    expect(client.lastError()).toContain('HTTP 404')
    const network = new DshUpgradeClient({
      fetchImpl: fetchFrom(() => { throw new TypeError('Failed to fetch') }),
    })
    expect(await network.check()).toBeUndefined()
    expect(network.lastError()).toBe('Failed to fetch')
    const malformed = new DshUpgradeClient({
      fetchImpl: fetchFrom(() => jsonResponse({ nope: true })),
    })
    expect(await malformed.check()).toBeUndefined()
    expect(malformed.lastError()).toBe('响应格式无效')
  })

  it('accepts a 202, refuses with parsed error details, and treats a cut response as unknown', async () => {
    const accepted = new DshUpgradeClient({
      fetchImpl: fetchFrom(() => jsonResponse({ status: 'accepted' }, 202)),
    })
    expect(await accepted.apply('0.4.0-rc.1')).toEqual({ kind: 'accepted' })
    const refused = new DshUpgradeClient({
      fetchImpl: fetchFrom(() => jsonResponse({ error: 'blocked', reason: 'plugin-incompatible', message: 'nope' }, 409)),
    })
    expect(await refused.apply('0.4.0-rc.1')).toEqual({
      kind: 'refused', status: 409, error: 'blocked', reason: 'plugin-incompatible', message: 'nope',
    })
    const cut = new DshUpgradeClient({
      fetchImpl: fetchFrom(() => { throw new TypeError('Failed to fetch') }),
    })
    expect(await cut.apply('0.4.0-rc.1')).toEqual({ kind: 'unknown', message: 'Failed to fetch' })
  })

  it('rejects a second apply while the first is pending', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let calls = 0
    const client = new DshUpgradeClient({
      fetchImpl: fetchFrom(() => {
        calls += 1
        return gate.then(() => jsonResponse({ status: 'accepted' }, 202))
      }),
    })
    const first = client.apply('0.4.0-rc.1')
    expect(await client.apply('0.4.0-rc.1')).toEqual({ kind: 'refused', status: 0, error: 'apply_in_progress' })
    release()
    expect(await first).toEqual({ kind: 'accepted' })
    expect(calls).toBe(1)
  })

  it('drops a check in flight when apply starts', async () => {
    let releaseCheck!: (response: Response) => void
    const checkGate = new Promise<Response>((resolve) => { releaseCheck = resolve })
    const client = new DshUpgradeClient({
      fetchImpl: fetchFrom((url) => {
        if (url === DSH_UPGRADE_CHECK_PATH) return checkGate
        return jsonResponse({ status: 'accepted' }, 202)
      }),
    })
    const pending = client.check(true)
    await client.apply('0.4.0-rc.1')
    releaseCheck(jsonResponse(checkBody()))
    expect(await pending).toBeUndefined()
    expect(client.currentState()).toBeUndefined()
  })

  it('clears a terminal upgrade banner and reports active/failed dismissals', async () => {
    let dismissResponse = jsonResponse({ cleared: true })
    const calls: string[] = []
    const client = new DshUpgradeClient({
      fetchImpl: fetchFrom((url) => {
        if (url === DSH_UPGRADE_CHECK_PATH) return jsonResponse(checkBody())
        if (url === DSH_UPGRADE_ACK_PATH) return dismissResponse
        throw new Error(`unexpected ${url}`)
      }, calls),
    })
    await client.check()
    expect(client.currentState()?.upgrade?.phase).toBe('succeeded')
    expect(await client.dismiss()).toEqual({ kind: 'cleared' })
    expect(client.currentState()?.upgrade).toBeUndefined()
    expect(calls).toContain(DSH_UPGRADE_ACK_PATH)

    dismissResponse = jsonResponse({ error: 'upgrade_in_progress' }, 409)
    expect(await client.dismiss()).toEqual({ kind: 'active' })
    dismissResponse = jsonResponse({ error: 'dismiss_failed', message: 'EACCES' }, 500)
    expect(await client.dismiss()).toEqual({ kind: 'failed', message: 'EACCES' })
    const network = new DshUpgradeClient({
      fetchImpl: fetchFrom((url) => {
        if (url === DSH_UPGRADE_ACK_PATH) throw new TypeError('Failed to fetch')
        return jsonResponse(checkBody())
      }),
    })
    expect(await network.dismiss()).toEqual({ kind: 'failed', message: 'Failed to fetch' })
  })
})

describe('plugin-incompatible guidance and new journal fields', () => {
  it('parses pluginFix fields and backing-up record fields defensively', () => {
    const parsed = parseDshUpgradeCheckState(checkBody({
      status: 'blocked',
      reason: 'plugin-incompatible',
      pluginFix: 'wait-plugin',
      latestPluginVersion: '0.2.2',
      latestPluginDshRanges: ['>=0.1.7-rc.1 <0.4.0-0'],
      pluginVersion: '0.2.2',
      upgrade: {
        id: 'u2', phase: 'backing-up', from: '0.3.0-rc.5', to: '0.4.0-rc.1',
        startedAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:01:00.000Z',
        storageBackupFiles: 2, storageRestored: true,
      },
    }))
    expect(parsed).toMatchObject({
      pluginFix: 'wait-plugin', latestPluginVersion: '0.2.2',
      upgrade: { phase: 'backing-up', storageBackupFiles: 2, storageRestored: true },
    })
    const bogus = parseDshUpgradeCheckState(checkBody({ pluginFix: 'yolo' }))
    expect(bogus).not.toHaveProperty('pluginFix')
    expect(isDshUpgradeTerminalPhase('backing-up')).toBe(false)
  })

  it('formats plugin-incompatible guidance according to verified npm facts', () => {
    const base = parseDshUpgradeCheckState(checkBody({ status: 'blocked', latest: '0.4.0-rc.1', dshRanges: ['>=0.1.7-rc.1 <0.4.0-0'], pluginVersion: '0.2.2' }))!
    const upgradeFix = formatPluginIncompatibleReason({ ...base, pluginFix: 'upgrade-plugin', latestPluginVersion: '0.2.3' })
    expect(upgradeFix).toContain('npm 上最新插件 v0.2.3 已支持')
    expect(upgradeFix).toContain('请先在本页升级插件并重启')

    const waitFix = formatPluginIncompatibleReason({ ...base, pluginFix: 'wait-plugin', latestPluginVersion: '0.2.2' })
    expect(waitFix).toContain('升级插件暂时无法解决')
    expect(waitFix).not.toContain('请先在本页升级插件')

    const sourceFix = formatPluginIncompatibleReason({ ...base, pluginFix: 'source-install' })
    expect(sourceFix).toContain('link')
    expect(sourceFix).not.toContain('请先在本页升级插件')
    expect(parseDshUpgradeCheckState(checkBody({ pluginFix: 'source-install' })).pluginFix).toBe('source-install')
    const unknownFix = formatPluginIncompatibleReason({ ...base, pluginFix: 'unknown' })
    expect(unknownFix).not.toContain('请先在本页升级插件')
    expect(unknownFix).toContain('0.4.0-rc.1')
    expect(unknownFix).toContain('>=0.1.7-rc.1 <0.4.0-0')
  })
})
