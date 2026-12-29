import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DshInstallation, DshInstallationLookup } from '../src/dsh-upgrade-installation.ts'
import type { DshUpgradePayload } from '../src/dsh-upgrade-engine.ts'
import {
  DshUpgradeService,
  dshUpgradeDeploymentReason,
  dshUpgradeHealthHosts,
  isValidDshUpgradeHealth,
  type DshUpgradeEvent,
  type DshUpgradeHealthSnapshot,
  type DshUpgradeRestartSnapshot,
  type DshUpgradeServiceOptions,
} from '../src/dsh-upgrade.ts'
import {
  readDshUpgradeRecord,
  writeDshUpgradeRecord,
  type DshUpgradeRecord,
} from '../src/dsh-upgrade-journal.ts'
import { resolveLogFile } from '../src/runtime-state.ts'

const FROM = '0.3.0-rc.5'
const TARGET = '0.3.0'
const NEXT = '0.4.0-rc.1'
const RANGE = ['>=0.1.7-rc.1 <0.4.0-0']
let capturedPayload: DshUpgradePayload | undefined

let dir: string
let journalFile: string
let logFile: string
let idCounter = 0

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-upgrade-service-'))
  journalFile = join(dir, 'web-dsh-upgrade.json')
  logFile = join(dir, 'web-dsh-upgrade.log')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function uniqueId(): string {
  idCounter += 1
  return `upgrade-test-${String(idCounter)}-${String(Date.now())}`
}

function installation(overrides: Partial<DshInstallation> = {}): DshInstallation {
  return {
    packageJsonPath: join(dir, 'prefix', 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
    packageRoot: join(dir, 'prefix', 'lib', 'node_modules', '@deepseek-ai', 'dsh'),
    version: FROM,
    manager: 'npm',
    managerCommand: '/usr/bin/node',
    managerPrefixArgs: ['/usr/lib/node_modules/npm/bin/npm-cli.js'],
    installPrefix: join(dir, 'prefix'),
    globalRoot: join(dir, 'prefix', 'lib', 'node_modules'),
    ...overrides,
  }
}

function packument(input: {
  versions: string[]
  tags?: Record<string, string>
  engines?: Record<string, { node?: string } | undefined>
}): unknown {
  return {
    'dist-tags': input.tags ?? { next: TARGET, latest: TARGET },
    versions: Object.fromEntries(input.versions.map(version => [
      version,
      input.engines?.[version] === undefined ? {} : { engines: input.engines[version] },
    ])),
    time: Object.fromEntries(input.versions.map(version => [version, '2026-12-28T00:00:00.000Z'])),
  }
}

function record(overrides: Partial<DshUpgradeRecord> = {}): DshUpgradeRecord {
  const now = '2026-12-29T00:00:00.000Z'
  return {
    id: uniqueId(),
    phase: 'installing',
    from: FROM,
    to: NEXT,
    startedAt: now,
    updatedAt: new Date().toISOString(),
    ...overrides,
  }
}

interface BuildOptions {
  packument?: unknown
  lookup?: DshInstallationLookup | (() => Promise<DshInstallationLookup>)
  restart?: Partial<DshUpgradeRestartSnapshot>
  health?: DshUpgradeHealthSnapshot
  pluginDshRanges?: string[] | undefined
  nodeVersion?: string
  manager?: DshUpgradeServiceOptions['resolveManager']
  fetchImpl?: typeof fetch
  spawnWorker?: DshUpgradeServiceOptions['spawnWorker']
  isWorkerAlive?: (pid: number) => boolean
  events?: DshUpgradeEvent[]
  now?: () => number
  workerReadyTimeoutMs?: number
  isPluginUpdateApplying?: () => boolean
  getPluginOnlineIneligibility?: () => Promise<string | undefined>
  pluginManifestError?: string
  omitPluginDshRanges?: boolean
  omitHostVersion?: boolean
  hostVersion?: string
}

function service(options: BuildOptions = {}): DshUpgradeService {
  const fetchCalls: string[] = []
  const defaultPackument = options.packument ?? packument({ versions: [FROM, TARGET] })
  const fetchImpl = options.fetchImpl ?? (async (input: RequestInfo | URL) => {
    fetchCalls.push(String(input))
    return { ok: true, status: 200, json: async () => defaultPackument } as unknown as Response
  })
  if (options.fetchImpl === undefined) {
    ;(fetchImpl as unknown as { calls?: string[] }).calls = fetchCalls
  }
  const lookupOption = options.lookup ?? { ok: true, installation: installation() }
  const events = options.events ?? []
  const serviceOptions: DshUpgradeServiceOptions = {
    env: { ...process.env },
    journalFile,
    logFile,
    execPath: '/usr/bin/node',
    execArgv: [],
    argv: ['/usr/bin/dsh', 'web', '--host', '0.0.0.0'],
    cwd: dir,
    pluginVersion: '0.2.2',
    ...(options.omitPluginDshRanges === true
      ? {}
      : options.pluginDshRanges === undefined
        ? { pluginDshRanges: RANGE }
        : { pluginDshRanges: options.pluginDshRanges }),
    nodeVersion: options.nodeVersion ?? 'v26.20.0',
    ...(options.omitHostVersion === true ? {} : { hostVersion: options.hostVersion ?? FROM }),
    resolveManager: options.manager ?? (() => ({
      registries: async () => ({ registry: 'https://registry.npmjs.org' }),
    })),
    getRestartStatus: () => ({
      mode: 'self-respawn',
      canStop: true,
      restarting: false,
      stopping: false,
      ...options.restart,
    }),
    getHealth: () => options.health ?? { protocol: 'http', hosts: ['127.0.0.1'], port: 3080 },
    detectInstallation: async () => (typeof lookupOption === 'function' ? lookupOption() : lookupOption),
    fetchImpl,
    ...(options.spawnWorker === undefined ? {} : { spawnWorker: options.spawnWorker }),
    ...(options.isWorkerAlive === undefined ? {} : { isWorkerAlive: options.isWorkerAlive }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.workerReadyTimeoutMs === undefined ? {} : { workerReadyTimeoutMs: options.workerReadyTimeoutMs }),
    ...(options.isPluginUpdateApplying === undefined ? {} : { isPluginUpdateApplying: options.isPluginUpdateApplying }),
    ...(options.getPluginOnlineIneligibility === undefined ? {} : { getPluginOnlineIneligibility: options.getPluginOnlineIneligibility }),
    ...(options.pluginManifestError === undefined ? {} : { pluginManifestError: options.pluginManifestError }),
    onEvent: (event) => { events.push(event) },
  }
  const created = new DshUpgradeService(serviceOptions)
  ;(created as unknown as { fetchCalls?: string[] }).fetchCalls = fetchCalls
  return created
}

function acknowledgeWorker(payload: DshUpgradePayload, pid = 4242): void {
  writeDshUpgradeRecord(journalFile, {
    id: payload.id,
    phase: 'prepared',
    from: payload.from,
    to: payload.to,
    startedAt: payload.startedAt,
    updatedAt: new Date().toISOString(),
    workerPid: pid,
    ...(payload.logFile === undefined ? {} : { logFile: payload.logFile }),
  })
}

describe('DSH upgrade helpers', () => {
  it('maps bind hosts to local probe addresses', () => {
    expect(dshUpgradeHealthHosts('0.0.0.0')).toEqual(['127.0.0.1'])
    expect(dshUpgradeHealthHosts('::')).toEqual(['::1', '127.0.0.1'])
    expect(dshUpgradeHealthHosts('[::1]')).toEqual(['::1'])
    expect(dshUpgradeHealthHosts('192.168.1.5')).toEqual(['192.168.1.5'])
    expect(dshUpgradeHealthHosts(undefined)).toEqual(['127.0.0.1'])
  })

  it('validates health snapshots and deployment eligibility', () => {
    const good = { protocol: 'http' as const, hosts: ['127.0.0.1'], port: 3080 }
    expect(isValidDshUpgradeHealth(good)).toBe(true)
    expect(isValidDshUpgradeHealth({ ...good, port: 0 })).toBe(false)
    expect(isValidDshUpgradeHealth({ ...good, hosts: [] })).toBe(false)
    expect(dshUpgradeDeploymentReason({ mode: 'self-respawn', restarting: false, canStop: true }, good)).toBeUndefined()
    expect(dshUpgradeDeploymentReason({ mode: 'self-respawn', restarting: false, canStop: false }, good)).toBe('missing_app_exit')
    expect(dshUpgradeDeploymentReason({ mode: 'exit', restarting: false, canStop: true }, good)).toBe('exit_mode')
    expect(dshUpgradeDeploymentReason({ mode: 'self-respawn', restarting: false, canStop: true, reason: 'random_port' }, good)).toBe('random_port')
    expect(dshUpgradeDeploymentReason({ mode: 'self-respawn', restarting: false, canStop: true }, { ...good, port: 0 })).toBe('random_port')
    expect(isValidDshUpgradeHealth({ ...good, configuredPort: 0 })).toBe(true)
    expect(dshUpgradeDeploymentReason({ mode: 'self-respawn', restarting: false, canStop: true }, { ...good, configuredPort: 0 })).toBe('random_port')
    expect(dshUpgradeDeploymentReason({ mode: 'self-respawn', restarting: false, canStop: true }, { ...good, configuredPort: 3080 })).toBeUndefined()
  })

  it('fails closed with host-version-unavailable when the running host version cannot be read', async () => {
    const svc = service({ omitHostVersion: true })
    const state = await svc.check(true)
    expect(state).toMatchObject({
      status: 'unsupported',
      reason: 'host-version-unavailable',
      capability: { supported: false, reason: 'host-version-unavailable' },
    })
    expect((svc as unknown as { fetchCalls: string[] }).fetchCalls).toEqual([])
    expect((await svc.status()).capability.reason).toBe('host-version-unavailable')
    expect(await svc.apply(TARGET)).toMatchObject({
      kind: 'refused',
      status: 503,
      error: 'unsupported',
      reason: 'host-version-unavailable',
    })
    expect(await service({ hostVersion: '   ' }).check(true)).toMatchObject({
      status: 'unsupported',
      reason: 'host-version-unavailable',
    })
  })
})

describe('DshUpgradeService.check', () => {
  it('offers an official target and caches the registry answer', async () => {
    const svc = service()
    const first = await svc.check()
    expect(first).toMatchObject({
      status: 'available',
      current: FROM,
      latest: TARGET,
      channel: 'next',
      capability: { supported: true, manager: 'npm' },
      registries: ['https://registry.npmjs.org'],
    })
    expect(first.upgrade).toBeUndefined()
    expect(first).not.toHaveProperty('warning')
    expect(first).not.toHaveProperty('nodeRange')
    expect((svc as unknown as { fetchCalls: string[] }).fetchCalls).toEqual([
      'https://registry.npmjs.org/@deepseek-ai/dsh',
    ])
    const second = await svc.check()
    expect(second.status).toBe('available')
    expect((svc as unknown as { fetchCalls: string[] }).fetchCalls).toHaveLength(1)
  })

  it('re-fetches once after a cached in-flight check when force is requested', async () => {
    let calls = 0
    let signalStarted!: () => void
    const started = new Promise<void>((resolve) => { signalStarted = resolve })
    let releaseFirst!: () => void
    const gate = new Promise<void>((resolve) => { releaseFirst = resolve })
    const response = (): Response => ({
      ok: true,
      status: 200,
      json: async () => packument({ versions: [FROM, TARGET] }),
    }) as unknown as Response
    const svc = service({
      fetchImpl: (async () => {
        calls += 1
        if (calls === 1) {
          signalStarted()
          await gate
          return response()
        }
        return response()
      }) as unknown as typeof fetch,
    })

    const first = svc.check()
    await started
    const forced = svc.check(true)
    const forcedAgain = svc.check(true)
    await Promise.resolve()
    expect(calls).toBe(1)

    releaseFirst()
    const [firstState, forcedState, forcedAgainState] = await Promise.all([first, forced, forcedAgain])
    expect(calls).toBe(2)
    expect(firstState.status).toBe('available')
    expect(forcedState.status).toBe('available')
    expect(forcedAgainState).toBe(forcedState)
  })

  it('blocks a target outside the plugin compatibility range', async () => {
    const svc = service({
      packument: packument({ versions: [FROM, NEXT], tags: { next: NEXT } }),
      pluginDshRanges: RANGE,
      nodeVersion: 'v26.20.0',
    })
    const state = await svc.check()
    expect(state).toMatchObject({
      status: 'blocked',
      latest: NEXT,
      reason: 'plugin-incompatible',
      pluginVersion: '0.2.2',
      dshRanges: RANGE,
    })
  })

  it('offers and applies a target with a soft Node warning when engines.node excludes running Node', async () => {
    const svc = service({
      packument: packument({
        versions: [FROM, NEXT],
        tags: { next: NEXT },
        engines: { [NEXT]: { node: '^24.22.3 || >=26.13.1' } },
      }),
      pluginDshRanges: ['>=0.1.7-rc.1 <0.5.0-0'],
      nodeVersion: 'v24.15.0',
      isWorkerAlive: pid => pid === 4242,
      spawnWorker: async (payload) => {
        acknowledgeWorker(payload)
        return { pid: 4242 }
      },
    })
    const state = await svc.check()
    expect(state).toMatchObject({
      status: 'available',
      latest: NEXT,
      warning: 'node-incompatible',
      nodeRange: '^24.22.3 || >=26.13.1',
      nodeVersion: 'v24.15.0',
      capability: { supported: true },
    })
    expect(state.reason).toBeUndefined()
    expect(await svc.apply(NEXT)).toMatchObject({ kind: 'accepted' })
  })

  it('blocks when the current version is missing from the registry (no rollback)', async () => {
    const svc = service({ packument: packument({ versions: [TARGET], tags: { next: TARGET } }) })
    const state = await svc.check()
    expect(state).toMatchObject({ status: 'blocked', reason: 'rollback-unavailable' })
  })

  it('reports current when the newest official version is not newer', async () => {
    const same = service({ packument: packument({ versions: [FROM], tags: { next: FROM, latest: FROM } }) })
    await expect(same.check()).resolves.toMatchObject({ status: 'current', current: FROM, latest: FROM })
    const older = service({ packument: packument({ versions: [FROM, '0.2.0-rc.1'], tags: { next: '0.2.0-rc.1' } }) })
    const state = await older.check()
    expect(state.status).toBe('current')
    expect(state.latest).toBeUndefined()
  })

  it('reports unsupported deployment shapes without touching the registry', async () => {
    for (const [restart, health, reason] of [
      [{ mode: 'exit' as const, canStop: true }, { protocol: 'http' as const, hosts: ['127.0.0.1'], port: 3080 }, 'exit_mode'],
      [{ mode: 'self-respawn' as const, canStop: false }, { protocol: 'http' as const, hosts: ['127.0.0.1'], port: 3080 }, 'missing_app_exit'],
      [{ mode: 'self-respawn' as const, canStop: true }, { protocol: 'http' as const, hosts: ['127.0.0.1'], port: 0 }, 'random_port'],
    ] as const) {
      let fetched = 0
      const svc = service({
        restart,
        health,
        fetchImpl: (async () => { fetched += 1; throw new Error('should not fetch') }) as unknown as typeof fetch,
      })
      const state = await svc.check()
      expect(state.status).toBe('unsupported')
      expect(state.reason).toBe(reason)
      expect(state.capability.supported).toBe(false)
      expect(fetched).toBe(0)
      expect(state.upgrade).toBeUndefined()
    }
  })

  it('reports an unrecognized installation as unsupported', async () => {
    const svc = service({
      lookup: { ok: false, reason: 'unmanaged_install', current: FROM, message: 'not global' },
    })
    const state = await svc.check()
    expect(state).toMatchObject({
      status: 'unsupported',
      current: FROM,
      reason: 'unmanaged_install',
      capability: { supported: false, reason: 'unmanaged_install' },
    })
  })

  it('reports a missing plugin manager or registry as a failed check', async () => {
    const noManager = service({ manager: () => undefined })
    await expect(noManager.check()).resolves.toMatchObject({ status: 'failed', reason: 'no_plugin_manager' })
    const noRegistry = service({ manager: () => ({ registries: async () => ({}) }) })
    await expect(noRegistry.check()).resolves.toMatchObject({ status: 'failed', reason: 'no_registry' })
    const throwingManager = service({
      manager: () => ({ registries: async () => { throw new Error('pnpm config broke') } }),
    })
    const thrown = await throwingManager.check()
    expect(thrown.status).toBe('failed')
    expect(thrown.message).toContain('pnpm config broke')
  })

  it('reports unreachable registries with the tried list', async () => {
    const svc = service({
      fetchImpl: (async () => { throw new Error('offline') }) as unknown as typeof fetch,
    })
    const state = await svc.check()
    expect(state.status).toBe('failed')
    expect(state.message).toContain('could not reach an npm registry')
    expect(state.registries).toEqual(['https://registry.npmjs.org'])
  })

  it('reports busy while a restart is in progress', async () => {
    const svc = service({ restart: { restarting: true } })
    await expect(svc.check()).resolves.toMatchObject({ status: 'busy', reason: 'restart_in_progress' })
  })

  it('reports busy while a plugin update is applying and uses the matching reason', async () => {
    let fetched = 0
    const svc = service({
      isPluginUpdateApplying: () => true,
      fetchImpl: (async () => { fetched += 1; throw new Error('should not fetch') }) as unknown as typeof fetch,
    })
    await expect(svc.check()).resolves.toMatchObject({ status: 'busy', reason: 'plugin_update_in_progress' })
    expect(fetched).toBe(0)
    await expect(svc.apply(TARGET)).resolves.toMatchObject({
      kind: 'refused', status: 409, error: 'plugin_update_in_progress', reason: 'plugin_update_in_progress',
    })
  })

  it('blocks the channel when this plugin cannot supply its DSH range', async () => {
    let fetched = 0
    const svc = service({
      pluginManifestError: 'the plugin manifest is not valid JSON',
      fetchImpl: (async () => { fetched += 1; throw new Error('should not fetch') }) as unknown as typeof fetch,
    })
    await expect(svc.check()).resolves.toMatchObject({
      status: 'blocked', reason: 'plugin-manifest-unreadable', message: 'the plugin manifest is not valid JSON',
    })
    expect(fetched).toBe(0)
  })

  it('fails closed when the service is built without any DSH range', async () => {
    let fetched = 0
    const svc = service({
      omitPluginDshRanges: true,
      fetchImpl: (async () => { fetched += 1; throw new Error('should not fetch') }) as unknown as typeof fetch,
    })
    await expect(svc.check()).resolves.toMatchObject({
      status: 'blocked', reason: 'plugin-manifest-unreadable', message: 'the plugin DSH compatibility range is unavailable',
    })
    expect(fetched).toBe(0)
  })

  it('reports applying while a live worker owns the journal', async () => {
    writeDshUpgradeRecord(journalFile, record({ phase: 'installing', workerPid: 1234 }))
    let fetched = 0
    const svc = service({
      isWorkerAlive: pid => pid === 1234,
      fetchImpl: (async () => { fetched += 1; throw new Error('should not fetch') }) as unknown as typeof fetch,
    })
    const state = await svc.check()
    expect(state.status).toBe('applying')
    expect(state.upgrade).toMatchObject({ phase: 'installing', workerPid: 1234 })
    expect(fetched).toBe(0)
  })

  it('treats a dead worker as a failed outcome and announces it once', async () => {
    const dead = record({ phase: 'installing', workerPid: 4321, id: uniqueId() })
    writeDshUpgradeRecord(journalFile, dead)
    const events: DshUpgradeEvent[] = []
    const svc = service({ isWorkerAlive: () => false, events })
    const state = await svc.check()
    expect(state.status).toBe('available')
    expect(state.upgrade).toMatchObject({ phase: 'failed', failure: 'worker-lost', message: expect.stringContaining('worker exited') })
    expect(events.map(event => event.event)).toEqual(['dsh_upgrade_failed'])
    expect(readDshUpgradeRecord(journalFile)?.notified).toBe(true)
    await svc.check()
    expect(events).toHaveLength(1)
  })

  it('turns an old active record with a live-looking PID into a lost-worker failure', async () => {
    const stale = record({
      phase: 'installing',
      workerPid: 4321,
      updatedAt: '2026-12-29T01:00:00.000Z',
      id: uniqueId(),
    })
    writeDshUpgradeRecord(journalFile, stale)
    const svc = service({ isWorkerAlive: () => true, now: () => Date.parse('2026-12-29T02:00:00.000Z') })
    const status = await svc.status()
    expect(status).toMatchObject({ active: false, upgrade: { phase: 'failed', failure: 'worker-lost' } })
    expect(svc.isInProgress()).toBe(false)
  })
})

describe('DshUpgradeService.apply', () => {
  it('writes the journal, spawns the worker and returns accepted', async () => {
    const payloads: DshUpgradePayload[] = []
    const events: DshUpgradeEvent[] = []
    const svc = service({
      events,
      isWorkerAlive: pid => pid === 4242,
      spawnWorker: async (payload) => {
        payloads.push(payload)
        acknowledgeWorker(payload)
        return { pid: 4242 }
      },
    })
    expect((await svc.check()).status).toBe('available')
    const fetchesBeforeApply = (svc as unknown as { fetchCalls: string[] }).fetchCalls.length
    expect(fetchesBeforeApply).toBe(1)
    const result = await svc.apply(TARGET)
    expect(result.kind).toBe('accepted')
    if (result.kind !== 'accepted') throw new Error('expected acceptance')
    expect(result.record).toMatchObject({ phase: 'prepared', from: FROM, to: TARGET, logFile })
    expect(readDshUpgradeRecord(journalFile)).toMatchObject({
      id: result.record.id, phase: 'prepared', from: FROM, to: TARGET, logFile,
    })
    expect(payloads).toHaveLength(1)
    const payload = payloads[0]
    expect(payload).toMatchObject({
      parentPid: process.pid,
      from: FROM,
      to: TARGET,
      packageJsonPath: installation().packageJsonPath,
      logFile,
      childLogFile: resolveLogFile({ ...process.env }),
      activeLogEnvName: 'DSH_WEB_ACTIVE_LOG_FILE',
      health: {
        protocol: 'http', hosts: ['127.0.0.1'], port: 3080,
        path: '/api/auth/about',
      },
    })
    expect(payload?.installTarget.args).toContain(`--prefix=${join(dir, 'prefix')}`)
    expect(payload?.installTarget.args).toContain(`--registry=https://registry.npmjs.org`)
    expect(payload?.installTarget.args).toContain(`@deepseek-ai/dsh@${TARGET}`)
    expect(payload?.installRollback.args).toContain(`@deepseek-ai/dsh@${FROM}`)
    expect(payload?.launch.args).toContain('--no-open')
    expect(events).toEqual([{ level: 'info', event: 'dsh_upgrade_started', message: 'DSH 升级已启动', meta: { fromVersion: FROM, toVersion: TARGET } }])
    expect(svc.isInProgress()).toBe(true)
    expect((svc as unknown as { fetchCalls: string[] }).fetchCalls.length).toBe(fetchesBeforeApply + 1)
  })

  it('rejects invalid, non-newer and mismatched versions before spawning', async () => {
    const spawnWorker = async (): Promise<void> => { throw new Error('must not spawn') }
    const svc = service({ spawnWorker })
    expect(await svc.apply('v0.3.0')).toMatchObject({ kind: 'refused', status: 400, error: 'invalid_version' })
    expect(await svc.apply('0.3.1')).toMatchObject({ kind: 'refused', status: 409, error: 'version_changed' })
    const current = service({
      packument: packument({ versions: [FROM], tags: { next: FROM, latest: FROM } }),
      spawnWorker,
    })
    expect(await current.apply(FROM)).toMatchObject({ kind: 'refused', status: 400, error: 'version_not_newer' })
  })

  it('refuses while a journal is active, a restart is running or the target is blocked', async () => {
    writeDshUpgradeRecord(journalFile, record({ phase: 'installing', workerPid: 77 }))
    const blockedByJournal = new DshUpgradeService({
      journalFile, logFile, env: { ...process.env },
      resolveManager: () => ({ registries: async () => ({ registry: 'https://registry.npmjs.org' }) }),
      getRestartStatus: () => ({ mode: 'self-respawn', restarting: false, canStop: true }),
      getHealth: () => ({ protocol: 'http', hosts: ['127.0.0.1'], port: 3080 }),
      detectInstallation: async () => ({ ok: true, installation: installation() }),
      isWorkerAlive: (pid) => pid === 77,
    })
    expect(await blockedByJournal.apply(TARGET)).toMatchObject({ kind: 'refused', status: 409, error: 'upgrade_in_progress' })

    const restarting = service({ restart: { restarting: true } })
    expect(await restarting.apply(TARGET)).toMatchObject({ kind: 'refused', status: 409, error: 'restart_in_progress' })

    const blocked = service({
      packument: packument({ versions: [FROM, NEXT], tags: { next: NEXT } }),
    })
    expect(await blocked.apply(NEXT)).toMatchObject({
      kind: 'refused', status: 409, error: 'blocked', reason: 'plugin-incompatible',
    })
  })

  it('refuses unsupported deployments with 503', async () => {
    const svc = service({ restart: { mode: 'exit' } })
    expect(await svc.apply(NEXT)).toMatchObject({ kind: 'refused', status: 503, error: 'unsupported', reason: 'exit_mode' })
  })

  it('records a failed journal and reports 500 when the worker cannot start', async () => {
    const events: DshUpgradeEvent[] = []
    const svc = service({
      events,
      spawnWorker: async () => { throw new Error('spawn ENOENT') },
    })
    const result = await svc.apply(TARGET)
    expect(result).toMatchObject({ kind: 'refused', status: 500, error: 'worker_spawn_failed', message: 'spawn ENOENT' })
    const failed = readDshUpgradeRecord(journalFile)
    expect(failed).toMatchObject({ phase: 'failed', failure: 'worker-start', from: FROM, to: TARGET })
    expect(failed?.message).toContain('could not start the upgrade worker')
    expect(events).toEqual([])
    expect(svc.isInProgress()).toBe(false)
    // A failed attempt does not leave the upgrade channel locked.
    const retry = service({
      spawnWorker: async (payload) => {
        acknowledgeWorker(payload)
        return { pid: 4242 }
      },
    })
    expect((await retry.apply(TARGET)).kind).toBe('accepted')
  })

  it('refuses and keeps the server running when the worker never acknowledges', async () => {
    const svc = service({ spawnWorker: async () => undefined, workerReadyTimeoutMs: 30 })
    const result = await svc.apply(TARGET)
    expect(result).toMatchObject({ kind: 'refused', status: 500, error: 'worker_not_ready' })
    const failed = readDshUpgradeRecord(journalFile)
    expect(failed).toMatchObject({ phase: 'failed', failure: 'worker-start' })
    expect(failed?.message).toContain('did not acknowledge')
    expect(svc.isInProgress()).toBe(false)
  })
})

describe('DshUpgradeService status and dismiss', () => {
  it('returns active status and clears a terminal banner', async () => {
    const active = record({ phase: 'restarting', workerPid: 55, id: uniqueId() })
    writeDshUpgradeRecord(journalFile, active)
    const svc = service({ isWorkerAlive: () => true })
    const status = await svc.status()
    expect(status).toMatchObject({ active: true, current: FROM, upgrade: { phase: 'restarting' } })
    expect(svc.dismiss()).toEqual({ ok: false, reason: 'active' })

    const terminal = record({ phase: 'succeeded', id: uniqueId(), finishedAt: new Date().toISOString() })
    writeDshUpgradeRecord(journalFile, terminal)
    const events: DshUpgradeEvent[] = []
    const after = service({ isWorkerAlive: () => false, events })
    const finished = await after.status()
    expect(finished).toMatchObject({ active: false, upgrade: { phase: 'succeeded', notified: true } })
    expect(events.map(event => event.event)).toEqual(['dsh_upgrade_succeeded'])
    expect(after.dismiss()).toEqual({ ok: true })
    expect(readDshUpgradeRecord(journalFile)).toBeUndefined()
    expect(after.dismiss()).toEqual({ ok: true })
  })

  it('keeps the storage backup on rollback-failed ack so manual recovery files survive', () => {
    const backupDir = `${journalFile}.storage-backup`
    mkdirSync(join(backupDir, 'files'), { recursive: true })
    writeFileSync(join(backupDir, 'files', 'workspace.json'), '{"version":2}')

    writeDshUpgradeRecord(journalFile, record({
      phase: 'failed',
      failure: 'rollback-failed',
      finishedAt: new Date().toISOString(),
    }))
    expect(service().dismiss()).toEqual({ ok: true, backupRetained: true })
    expect(readDshUpgradeRecord(journalFile)).toBeUndefined()
    expect(existsSync(join(backupDir, 'files', 'workspace.json'))).toBe(true)

    // A second ack from another tab (journal already cleared) must not delete it.
    expect(service().dismiss()).toEqual({ ok: true, backupRetained: true })
    expect(existsSync(join(backupDir, 'files', 'workspace.json'))).toBe(true)

    // Nor may an unreadable/corrupt journal cause the retained backup to be dropped.
    writeFileSync(journalFile, '{broken json')
    expect(service().dismiss()).toEqual({ ok: true, backupRetained: true })
    expect(existsSync(join(backupDir, 'files', 'workspace.json'))).toBe(true)
    rmSync(journalFile, { force: true })

    // Other failed outcomes have already relaunched the old server: ack cleans up.
    writeDshUpgradeRecord(journalFile, record({
      phase: 'failed',
      failure: 'target-not-stopped',
      finishedAt: new Date().toISOString(),
    }))
    expect(service().dismiss()).toEqual({ ok: true })
    expect(existsSync(backupDir)).toBe(false)
  })

  it('announces rolled-back and failed outcomes at the right levels', async () => {
    for (const [phase, level, event] of [
      ['rolled-back', 'warn', 'dsh_upgrade_rolled_back'],
      ['failed', 'error', 'dsh_upgrade_failed'],
    ] as const) {
      writeDshUpgradeRecord(journalFile, record({
        phase, id: uniqueId(), message: 'target failed', finishedAt: new Date().toISOString(),
      }))
      const events: DshUpgradeEvent[] = []
      const svc = service({ isWorkerAlive: () => false, events })
      await svc.status()
      await svc.status()
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({ level, event })
    }
  })
})

function pluginPackumentFor(version: string, range: string): unknown {
  return {
    'dist-tags': { latest: version },
    versions: { [version]: { peerDependencies: { '@deepseek-ai/dsh': range } } },
  }
}

describe('DshUpgradeService plugin-incompatible guidance and storage backup lifecycle', () => {
  it('tells the user to upgrade the plugin only when npm latest plugin supports the target', async () => {
    const dshPack = packument({ versions: [FROM, NEXT], tags: { next: NEXT, latest: NEXT }, engines: { [NEXT]: { node: '^24.22.3' } } })
    const pluginPack = pluginPackumentFor('0.2.3', '>=0.1.7-rc.1 <0.5.0-0')
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input)
      const body = url.includes('dsh-web-startup-auth') ? pluginPack : dshPack
      return { ok: true, status: 200, json: async () => body } as unknown as Response
    }) as typeof fetch
    const state = await service({ packument: dshPack, pluginDshRanges: ['>=0.1.7-rc.1 <0.4.0-0'], nodeVersion: 'v24.24.0', fetchImpl }).check(true)
    expect(state).toMatchObject({
      status: 'blocked',
      reason: 'plugin-incompatible',
      pluginFix: 'upgrade-plugin',
      latestPluginVersion: '0.2.3',
      latestPluginDshRanges: ['>=0.1.7-rc.1 <0.5.0-0'],
    })
  })

  it('marks wait-plugin when npm latest plugin also refuses the target, and unknown when lookup fails', async () => {
    const dshPack = packument({ versions: [FROM, NEXT], tags: { next: NEXT, latest: NEXT }, engines: { [NEXT]: { node: '^24.22.3' } } })
    const stalePlugin = pluginPackumentFor('0.2.2', '>=0.1.7-rc.1 <0.4.0-0')
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input)
      const body = url.includes('dsh-web-startup-auth') ? stalePlugin : dshPack
      return { ok: true, status: 200, json: async () => body } as unknown as Response
    }) as typeof fetch
    const blocked = await service({ packument: dshPack, pluginDshRanges: RANGE, nodeVersion: 'v24.24.0', fetchImpl }).check(true)
    expect(blocked).toMatchObject({ status: 'blocked', pluginFix: 'wait-plugin', latestPluginVersion: '0.2.2' })

    const failPluginFetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('dsh-web-startup-auth')) return { ok: false, status: 500, json: async () => ({}) } as unknown as Response
      return { ok: true, status: 200, json: async () => dshPack } as unknown as Response
    }) as typeof fetch
    const unknown = await service({ packument: dshPack, pluginDshRanges: RANGE, nodeVersion: 'v24.24.0', fetchImpl: failPluginFetch }).check(true)
    expect(unknown).toMatchObject({ status: 'blocked', pluginFix: 'unknown' })
  })

  it('walks plugin registries in registryPlan order, skipping empty/unreachable sources like UpdateService.check', async () => {
    const A = 'https://registry-a.example.com'
    const B = 'https://registry-b.example.com'
    const dshPack = packument({ versions: [FROM, NEXT], tags: { next: NEXT, latest: NEXT }, engines: { [NEXT]: { node: '^24.22.3' } } })
    const manager = () => ({ registries: async () => ({ registry: A, fallbackRegistries: [B] }) })
    const baseOpts = { packument: dshPack, pluginDshRanges: ['>=0.1.7-rc.1 <0.4.0-0'], nodeVersion: 'v24.24.0', manager }

    const emptyFirst = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (!url.includes('dsh-web-startup-auth')) return { ok: true, status: 200, json: async () => dshPack } as unknown as Response
      const body = url.startsWith(A + '/') ? {} : pluginPackumentFor('0.2.4', '>=0.1.7-rc.1 <0.5.0-0')
      return { ok: true, status: 200, json: async () => body } as unknown as Response
    }) as typeof fetch
    expect(await service({ ...baseOpts, fetchImpl: emptyFirst }).check(true)).toMatchObject({ pluginFix: 'upgrade-plugin', latestPluginVersion: '0.2.4' })

    const unreachableFirst = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith(A + '/')) return { ok: false, status: 502, json: async () => ({}) } as unknown as Response
      const body = url.includes('dsh-web-startup-auth') ? pluginPackumentFor('0.2.4', '>=0.1.7-rc.1 <0.5.0-0') : dshPack
      return { ok: true, status: 200, json: async () => body } as unknown as Response
    }) as typeof fetch
    expect(await service({ ...baseOpts, fetchImpl: unreachableFirst }).check(true)).toMatchObject({ pluginFix: 'upgrade-plugin', latestPluginVersion: '0.2.4' })
  })

  it('evaluates the exact plugin version UpdateService.check would offer, not a different registry pick', async () => {
    const A = 'https://registry-a.example.com'
    const B = 'https://registry-b.example.com'
    const dshPack = packument({ versions: [FROM, NEXT], tags: { next: NEXT, latest: NEXT }, engines: { [NEXT]: { node: '^24.22.3' } } })
    const manager = () => ({ registries: async () => ({ registry: A, fallbackRegistries: [B] }) })
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (!url.includes('dsh-web-startup-auth')) return { ok: true, status: 200, json: async () => dshPack } as unknown as Response
      const body = url.startsWith(A + '/')
        ? pluginPackumentFor('0.2.3', '>=0.1.7-rc.1 <0.4.0-0')
        : pluginPackumentFor('0.2.5', '>=0.1.7-rc.1 <0.5.0-0')
      return { ok: true, status: 200, json: async () => body } as unknown as Response
    }) as typeof fetch
    const state = await service({ packument: dshPack, pluginDshRanges: ['>=0.1.7-rc.1 <0.4.0-0'], nodeVersion: 'v24.24.0', manager, fetchImpl }).check(true)
    expect(state).toMatchObject({ pluginFix: 'wait-plugin', latestPluginVersion: '0.2.3' })

    const staleFirst = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (!url.includes('dsh-web-startup-auth')) return { ok: true, status: 200, json: async () => dshPack } as unknown as Response
      const body = url.startsWith(A + '/')
        ? pluginPackumentFor('0.2.2', '>=0.1.7-rc.1 <0.4.0-0')
        : pluginPackumentFor('0.2.4', '>=0.1.7-rc.1 <0.5.0-0')
      return { ok: true, status: 200, json: async () => body } as unknown as Response
    }) as typeof fetch
    expect(await service({ packument: dshPack, pluginDshRanges: ['>=0.1.7-rc.1 <0.4.0-0'], nodeVersion: 'v24.24.0', manager, fetchImpl: staleFirst }).check(true))
      .toMatchObject({ pluginFix: 'upgrade-plugin', latestPluginVersion: '0.2.4' })
  })

  it('uses source-install / unknown pluginFix when online plugin upgrade is not supported', async () => {
    const dshPack = packument({ versions: [FROM, NEXT], tags: { next: NEXT, latest: NEXT }, engines: { [NEXT]: { node: '^24.22.3' } } })
    const pluginUrls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('dsh-web-startup-auth')) pluginUrls.push(url)
      return { ok: true, status: 200, json: async () => dshPack } as unknown as Response
    }) as typeof fetch
    const opts = { packument: dshPack, pluginDshRanges: ['>=0.1.7-rc.1 <0.4.0-0'], nodeVersion: 'v24.24.0', fetchImpl }
    const sourceInstall = await service({ ...opts, getPluginOnlineIneligibility: async () => 'source-install' }).check(true)
    expect(sourceInstall).toMatchObject({ pluginFix: 'source-install' })
    expect(pluginUrls).toEqual([])
    const restartRequired = await service({ ...opts, getPluginOnlineIneligibility: async () => 'restart-required' }).check(true)
    expect(restartRequired).toMatchObject({ pluginFix: 'unknown' })
  })
  it('passes storageDir in the worker payload and removes backup dir on dismiss (not while active)', async () => {
    const storageDir = join(dir, 'storages')
    const backupDir = journalFile + '.storage-backup'
    mkdirSync(backupDir, { recursive: true })
    writeFileSync(join(backupDir, 'manifest.json'), '{}')

    writeDshUpgradeRecord(journalFile, record({ phase: 'restarting', workerPid: 55, id: uniqueId() }))
    const activeSvc = service({ isWorkerAlive: () => true })
    expect(activeSvc.dismiss()).toEqual({ ok: false, reason: 'active' })
    expect(existsSync(backupDir)).toBe(true)

    writeDshUpgradeRecord(journalFile, record({ phase: 'succeeded', finishedAt: new Date().toISOString() }))
    const doneSvc = new DshUpgradeService({
      env: { ...process.env },
      journalFile,
      storageDir,
      pluginDshRanges: ['>=0.1.7-rc.1 <0.5.0-0'],
      detectInstallation: async () => ({ ok: true, installation: installation() }),
      getRestartStatus: () => ({ mode: 'self-respawn', restarting: false }),
      getHealth: () => ({ protocol: 'http', hosts: ['127.0.0.1'], port: 3080 }),
      resolveManager: () => ({ registries: async () => ({ registry: 'https://registry.npmjs.org' }) }),
      spawnWorker: async (payload: DshUpgradePayload) => {
        capturedPayload = payload
        acknowledgeWorker(payload, 4243)
      },
    })
    expect(doneSvc.dismiss()).toEqual({ ok: true })
    expect(existsSync(backupDir)).toBe(false)

    const applySvc = new DshUpgradeService({
      env: { ...process.env },
      journalFile,
      storageDir,
      hostVersion: FROM,
      pluginVersion: '0.2.2',
      pluginDshRanges: ['>=0.1.7-rc.1 <0.5.0-0'],
      nodeVersion: 'v24.24.0',
      detectInstallation: async () => ({ ok: true, installation: installation() }),
      getRestartStatus: () => ({ mode: 'self-respawn', restarting: false }),
      getHealth: () => ({ protocol: 'http', hosts: ['127.0.0.1'], port: 3080 }),
      resolveManager: () => ({ registries: async () => ({ registry: 'https://registry.npmjs.org' }) }),
      fetchImpl: (async () => ({
        ok: true, status: 200,
        json: async () => packument({ versions: [FROM, TARGET], tags: { next: TARGET, latest: TARGET } }),
      })) as typeof fetch,
      spawnWorker: async (payload: DshUpgradePayload) => {
        capturedPayload = payload
        acknowledgeWorker(payload, 4244)
      },
    })
    const applied = await applySvc.apply(TARGET)
    expect(applied.kind).toBe('accepted')
    expect(capturedPayload?.storageDir).toBe(storageDir)
  })
})
