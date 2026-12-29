import { describe, expect, it } from 'vitest'
import {
  runDshUpgrade,
  type DshUpgradeChildHandle,
  type DshUpgradeEngineDeps,
  type DshUpgradeInvocation,
  type DshUpgradePayload,
} from '../src/dsh-upgrade-engine.ts'
import type { DshUpgradeRecord } from '../src/dsh-upgrade-journal.ts'

const FROM = '0.3.0-rc.5'
const TO = '0.4.0-rc.1'

function payload(overrides: Partial<DshUpgradePayload> = {}): DshUpgradePayload {
  return {
    journalFile: '/tmp/journal.json',
    parentPid: 42,
    id: 'upgrade-1',
    from: FROM,
    to: TO,
    startedAt: '2026-12-29T00:00:00.000Z',
    workerPid: 99,
    installTarget: { command: 'npm', args: ['install', '-g', '@deepseek-ai/dsh@0.4.0-rc.1'] },
    installRollback: { command: 'npm', args: ['install', '-g', '@deepseek-ai/dsh@0.3.0-rc.5'] },
    packageJsonPath: '/pkg/package.json',
    launch: { execPath: 'node', execArgv: [], args: ['dsh', 'web'], cwd: '/tmp' },
    health: {
      protocol: 'http', hosts: ['127.0.0.1'], port: 3080,
      path: '/api/auth/about', timeoutMs: 1000, intervalMs: 10,
    },
    waitParentTimeoutMs: 1000,
    ...overrides,
  }
}

interface FakeChild extends DshUpgradeChildHandle {
  stopped: boolean
  stopCalls: number
}

interface HarnessOptions {
  parentExits?: boolean
  initialVersion?: string
  targetInstallOk?: boolean
  targetInstallChangesVersion?: boolean
  rollbackInstallOk?: boolean
  rollbackRestoresVersion?: boolean
  health?: boolean[]
  stopSucceeds?: boolean
  launchThrowsOnAttempt?: number
  backupOk?: boolean
  restoreOk?: boolean
}

function harness(options: HarnessOptions = {}) {
  const records: DshUpgradeRecord[] = []
  const phases: string[] = []
  const installs: Array<{ label: string; invocation: DshUpgradeInvocation }> = []
  const children: FakeChild[] = []
  const events: string[] = []
  const probedExpected: string[] = []
  let backupCalls = 0
  let restoreCalls = 0
  let version = options.initialVersion ?? FROM
  let launchAttempts = 0
  let probeCalls = 0
  const parentExits = options.parentExits ?? true
  const health = options.health ?? [true]
  const deps: DshUpgradeEngineDeps = {
    writeRecord(record) {
      records.push(record)
      phases.push(record.phase)
    },
    log() {},
    async waitForParentExit() {
      return parentExits
    },
    async backupStorage() {
      backupCalls += 1
      events.push('backup')
      const ok = options.backupOk ?? true
      return ok ? { ok, files: 2 } : { ok, diagnostic: 'disk full' }
    },
    async restoreStorage() {
      restoreCalls += 1
      events.push('restore')
      const ok = options.restoreOk ?? true
      return ok ? { ok, files: 2 } : { ok, diagnostic: 'restore EACCES' }
    },
    async install(invocation, label) {
      installs.push({ label, invocation })
      events.push(`install:${label}`)
      if (label === 'target') {
        const ok = options.targetInstallOk ?? true
        if (ok && options.targetInstallChangesVersion !== false) version = TO
        return { ok, ...(ok ? {} : { diagnostic: 'registry 500' }) }
      }
      const ok = options.rollbackInstallOk ?? true
      if (options.rollbackRestoresVersion === true || ok) version = FROM
      return { ok, ...(ok ? {} : { diagnostic: 'rollback 500' }) }
    },
    readInstalledVersion() {
      return version
    },
    async launchChild() {
      launchAttempts += 1
      events.push('launch')
      if (options.launchThrowsOnAttempt === launchAttempts) throw new Error('spawn EACCES')
      const child: FakeChild = {
        pid: 1000 + launchAttempts,
        stopped: false,
        stopCalls: 0,
        alive() { return !child.stopped },
        async stop() {
          child.stopCalls += 1
          const stopped = options.stopSucceeds ?? true
          if (stopped) child.stopped = true
          return stopped
        },
      }
      children.push(child)
      return child
    },
    async probeHealth(_target, expectedHostVersion, isChildAlive) {
      probedExpected.push(expectedHostVersion)
      const healthy = health[probeCalls] ?? false
      probeCalls += 1
      return healthy && isChildAlive()
    },
    async sleep() {},
    now: () => Date.parse('2026-12-29T00:00:00.000Z'),
  }
  return {
    deps,
    records,
    phases,
    installs,
    children,
    events,
    probedExpected,
    get backupCalls() { return backupCalls },
    get restoreCalls() { return restoreCalls },
    get version() { return version },
  }
}

describe('runDshUpgrade', () => {
  it('installs, verifies, launches, probes, and records success after backing up storage', async () => {
    const h = harness()
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result).toMatchObject({
      id: 'upgrade-1',
      phase: 'succeeded',
      from: FROM,
      to: TO,
      workerPid: 99,
      storageBackupFiles: 2,
      finishedAt: '2026-12-29T00:00:00.000Z',
    })
    expect(h.phases).toEqual(['prepared', 'backing-up', 'installing', 'verifying', 'restarting', 'succeeded'])
    expect(h.installs.map(entry => entry.label)).toEqual(['target'])
    expect(h.children).toHaveLength(1)
    expect(h.children[0]?.stopCalls).toBe(0)
    expect(h.records.at(-1)).toEqual(result)
    expect(h.backupCalls).toBe(1)
    expect(h.restoreCalls).toBe(0)
    expect(h.probedExpected).toEqual([TO])
  })

  it('fails without touching packages or backing up when the parent never exits', async () => {
    const h = harness({ parentExits: false })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('failed')
    expect(result.message).toContain('timed out')
    expect(result.message).toContain('no files were changed')
    expect(result.failure).toBe('parent-timeout')
    expect(h.installs).toEqual([])
    expect(h.children).toEqual([])
    expect(h.backupCalls).toBe(0)
    expect(h.phases).toEqual(['prepared', 'failed'])
  })

  it('aborts before installing when the storage backup fails and restarts the untouched old server', async () => {
    const h = harness({ backupOk: false, health: [true] })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('rolled-back')
    expect(result.message).toContain('storage backup failed')
    expect(result.message).toContain('disk full')
    expect(result.message).toContain('no packages were changed')
    expect(result.storageRestored).toBeUndefined()
    expect(h.installs).toEqual([])
    expect(h.restoreCalls).toBe(0)
    expect(h.children).toHaveLength(1)
    expect(h.probedExpected).toEqual([FROM])
    expect(h.phases).toEqual(['prepared', 'backing-up', 'rolling-back', 'rolled-back'])
  })

  it('restores the still-present previous version after a failed target install', async () => {
    const h = harness({ targetInstallOk: false, health: [true] })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('rolled-back')
    expect(result.message).toContain('installing 0.4.0-rc.1 failed')
    expect(result.message).toContain('restored 0.3.0-rc.5')
    expect(h.installs.map(entry => entry.label)).toEqual(['target'])
    expect(h.children).toHaveLength(1)
    expect(h.phases).toEqual(['prepared', 'backing-up', 'installing', 'rolling-back', 'rolled-back'])
  })

  it('reinstalls the previous version and restores storage before relaunching when the new version is unhealthy', async () => {
    const h = harness({ health: [false, true] })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('rolled-back')
    expect(result.message).toContain('did not become healthy')
    expect(result.message).toContain('restored 0.3.0-rc.5')
    expect(result.message).toContain('pre-upgrade storage files')
    expect(result.storageBackupFiles).toBe(2)
    expect(result.storageRestored).toBe(true)
    expect(h.installs.map(entry => entry.label)).toEqual(['target', 'rollback'])
    expect(h.restoreCalls).toBe(1)
    expect(h.probedExpected).toEqual([TO, FROM])
    const lastInstallRollback = h.events.lastIndexOf('install:rollback')
    const restoreAt = h.events.indexOf('restore')
    const launches = h.events.map((e, i) => (e === 'launch' ? i : -1)).filter(i => i >= 0)
    expect(restoreAt).toBeGreaterThan(lastInstallRollback)
    expect(restoreAt).toBeLessThan(launches[1] ?? -1)
    expect(h.children).toHaveLength(2)
    expect(h.children[0]?.stopped).toBe(true)
    expect(h.children[1]?.stopCalls).toBe(0)
    expect(h.phases).toEqual(['prepared', 'backing-up', 'installing', 'verifying', 'restarting', 'rolling-back', 'rolled-back'])
  })

  it('reports rollback-failed without launching the old server if storage restore fails', async () => {
    const h = harness({ health: [false], restoreOk: false })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('failed')
    expect(result.failure).toBe('rollback-failed')
    expect(result.message).toContain('restoring the pre-upgrade storage backup failed')
    expect(result.message).toContain('restore EACCES')
    expect(result.storageRestored).toBeUndefined()
    expect(h.restoreCalls).toBe(1)
    expect(h.children).toHaveLength(1)
    expect(h.phases.at(-1)).toBe('failed')
  })

  it('reports failure when rollback cannot restore the package', async () => {
    const h = harness({ health: [false], rollbackInstallOk: false })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('failed')
    expect(result.message).toContain('rollback failed')
    expect(result.message).toContain('rollback 500')
    expect(result.failure).toBe('rollback-failed')
    expect(h.installs.map(entry => entry.label)).toEqual(['target', 'rollback'])
    expect(h.restoreCalls).toBe(0)
    expect(h.children).toHaveLength(1)
    expect(h.version).toBe(TO)
  })

  it('launches the old version even when a failed rollback install left it on disk', async () => {
    const h = harness({ health: [false, true], rollbackInstallOk: false, rollbackRestoresVersion: true })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('rolled-back')
    expect(h.installs.map(entry => entry.label)).toEqual(['target', 'rollback'])
    expect(h.restoreCalls).toBe(1)
    expect(h.children).toHaveLength(2)
  })

  it('skips rollback (and never restores storage while target lives) when the unhealthy target refuses to exit', async () => {
    const h = harness({ health: [false], stopSucceeds: false })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('failed')
    expect(result.message).toContain('did not exit')
    expect(result.message).toContain('skipped')
    expect(result.failure).toBe('target-not-stopped')
    expect(h.installs.map(entry => entry.label)).toEqual(['target'])
    expect(h.restoreCalls).toBe(0)
    expect(h.children).toHaveLength(1)
    expect(h.phases).toEqual(['prepared', 'backing-up', 'installing', 'verifying', 'restarting', 'failed'])
  })

  it('reports failure when the restored version is also unhealthy', async () => {
    const h = harness({ health: [false, false] })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('failed')
    expect(result.message).toContain('rollback failed')
    expect(result.message).toContain('restored version 0.3.0-rc.5 did not become healthy')
    expect(result.message).toContain(`${payload().journalFile}.storage-backup`)
    expect(result.failure).toBe('rollback-failed')
    expect(h.restoreCalls).toBe(1)
    expect(h.children).toHaveLength(2)
    expect(h.children[1]?.stopCalls).toBe(1)
    expect(h.children[1]?.stopped).toBe(true)
  })

  it('rolls back when the replacement process cannot be spawned', async () => {
    const h = harness({ launchThrowsOnAttempt: 1, health: [true] })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('rolled-back')
    expect(result.message).toContain('spawn EACCES')
    expect(result.message).not.toContain('pre-upgrade storage files')
    expect(h.installs.map(entry => entry.label)).toEqual(['target', 'rollback'])
    expect(h.children).toHaveLength(1)
    // Target never spawned, so target code never touched storage: keep user writes.
    expect(h.restoreCalls).toBe(0)
    expect(result.storageRestored).toBeUndefined()
  })

  it('rejects a package manager that reports success without installing the target', async () => {
    const h = harness({ targetInstallChangesVersion: false, health: [true] })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('rolled-back')
    expect(result.message).toContain('installed version mismatch')
    expect(h.installs.map(entry => entry.label)).toEqual(['target'])
    expect(h.children).toHaveLength(1)
  })

  it('records a finished failure if the journal write itself throws unexpectedly', async () => {
    const h = harness()
    let writes = 0
    const deps: DshUpgradeEngineDeps = {
      ...h.deps,
      writeRecord(record) {
        writes += 1
        if (writes > 1) throw new Error('disk full')
        h.records.push(record)
      },
    }
    const result = await runDshUpgrade(payload(), deps)
    expect(result.phase).toBe('failed')
    expect(result.message).toContain('upgrade worker error')
  })
})

describe('storage restore only runs when target launched', () => {
  it('skips storage restore on pure install failure and still relaunches the old version', async () => {
    const h = harness({ targetInstallOk: false, targetInstallChangesVersion: false, health: [true] })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('rolled-back')
    expect(h.backupCalls).toBe(1)
    expect(h.restoreCalls).toBe(0)
    expect(result.storageRestored).toBeUndefined()
    expect(h.probedExpected).toEqual([FROM])
  })

  it('skips storage restore when target version verification fails before launch', async () => {
    const h = harness({ targetInstallOk: true, targetInstallChangesVersion: false, health: [true] })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('rolled-back')
    expect(h.restoreCalls).toBe(0)
    expect(result.storageRestored).toBeUndefined()
  })

  it('never restores storage after a failed backup', async () => {
    const h = harness({ backupOk: false, health: [true] })
    const result = await runDshUpgrade(payload(), h.deps)
    expect(result.phase).toBe('rolled-back')
    expect(result.message).toContain('no packages were changed')
    expect(h.restoreCalls).toBe(0)
    expect(h.installs.map(entry => entry.label)).toEqual([])
  })
})
