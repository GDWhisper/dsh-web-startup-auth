/**
 * Orchestration engine for one detached DSH host upgrade.
 *
 * The flow is deliberately linear and journaled at every step:
 *
 *   prepared -> installing -> verifying -> restarting -> succeeded
 *                                   \-> rolling-back -> rolled-back
 *                                                      \-> failed
 *
 * The running server exits before this starts, so every decision is made from
 * facts on disk (installed package version, health endpoint) and recorded in
 * the journal the new/restored server reads. All side effects are injected so
 * the tests can exercise failure and rollback paths without touching a real
 * package manager.
 */

import { dshUpgradeStorageBackupDir, type DshUpgradeFailure, type DshUpgradeRecord } from './dsh-upgrade-journal.ts'

export interface DshUpgradeInvocation {
  command: string
  args: string[]
  timeoutMs?: number
  /** Directory to prepend to PATH for this package-manager invocation. */
  pathPrepend?: string
}

export interface DshUpgradeHealthTarget {
  protocol: 'http' | 'https'
  hosts: string[]
  port: number
  path: string
  timeoutMs: number
  intervalMs: number
}

export interface DshUpgradeLaunchSpec {
  execPath: string
  execArgv: string[]
  args: string[]
  cwd: string
}

export interface DshUpgradePayload {
  journalFile: string
  parentPid: number
  id: string
  from: string
  to: string
  startedAt: string
  workerPid?: number
  installTarget: DshUpgradeInvocation
  installRollback: DshUpgradeInvocation
  packageJsonPath: string
  launch: DshUpgradeLaunchSpec
  /** Worker log file recorded in the journal. */
  logFile?: string
  /** Child server stdout/stderr log (`web-server.log`). */
  childLogFile?: string
  /** Env var marking the redirected child log (`DSH_WEB_ACTIVE_LOG_FILE`). */
  activeLogEnvName?: string
  /** Storage backend root to back up/restore (defaults to `<DSH_HOME>/storages`). */
  storageDir?: string
  maxChildLogBytes?: number
  maxChildLogBackups?: number
  health: DshUpgradeHealthTarget
  waitParentTimeoutMs: number
}

export interface DshUpgradeCommandResult {
  ok: boolean
  diagnostic?: string
}

export interface DshUpgradeStorageResult {
  ok: boolean
  diagnostic?: string
  files?: number
}

export interface DshUpgradeChildHandle {
  pid?: number
  alive(): boolean
  /** Stop the child and resolve true once it is gone. */
  stop(): Promise<boolean>
}

export interface DshUpgradeEngineDeps {
  writeRecord(record: DshUpgradeRecord): void
  log(line: string): void
  waitForParentExit(parentPid: number, timeoutMs: number): Promise<boolean>
  backupStorage(): Promise<DshUpgradeStorageResult>
  restoreStorage(): Promise<DshUpgradeStorageResult>
  install(invocation: DshUpgradeInvocation, label: 'target' | 'rollback'): Promise<DshUpgradeCommandResult>
  readInstalledVersion(packageJsonPath: string): string | undefined
  launchChild(launch: DshUpgradeLaunchSpec, payload: DshUpgradePayload): Promise<DshUpgradeChildHandle>
  probeHealth(target: DshUpgradeHealthTarget, expectedHostVersion: string, isChildAlive: () => boolean): Promise<boolean>
  sleep(ms: number): Promise<void>
  now(): number
}

const MAX_MESSAGE_CHARS = 700
const PORT_RELEASE_DELAY_MS = 200

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function bound(text: string, max: number): string {
  const trimmed = text.trim()
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`
}

/**
 * Execute the upgrade worker flow. Never throws for expected upgrade failures;
 * an unexpected deadline/programming error is returned as a terminal `failed`
 * record so the running server can still explain what happened.
 *
 * @param payload - all facts the worker needs; validated by the server before spawn.
 * @param deps - host operations (real in the worker process, faked in tests).
 * @returns the terminal journal record (also written through deps.writeRecord).
 */
export async function runDshUpgrade(
  payload: DshUpgradePayload,
  deps: DshUpgradeEngineDeps,
): Promise<DshUpgradeRecord> {
  let record: DshUpgradeRecord = {
    id: payload.id,
    phase: 'prepared',
    from: payload.from,
    to: payload.to,
    startedAt: payload.startedAt,
    updatedAt: new Date(deps.now()).toISOString(),
    ...(payload.workerPid === undefined ? {} : { workerPid: payload.workerPid }),
    ...(payload.logFile === undefined ? {} : { logFile: payload.logFile }),
  }

  const log = (line: string): void => {
    try {
      deps.log(`${new Date(deps.now()).toISOString()} ${line}`)
    } catch {
      // Logging must never break the upgrade.
    }
  }

  const update = (phase: DshUpgradeRecord['phase'], patch: Partial<DshUpgradeRecord> = {}): void => {
    record = { ...record, ...patch, phase, updatedAt: new Date(deps.now()).toISOString() }
    deps.writeRecord(record)
    log(`[phase] ${phase}${record.message === undefined ? '' : ` — ${record.message}`}`)
  }

  const finish = (
    phase: 'succeeded' | 'rolled-back' | 'failed',
    message?: string,
    failure?: DshUpgradeFailure,
    extra: Partial<DshUpgradeRecord> = {},
  ): DshUpgradeRecord => {
    const finishedAt = new Date(deps.now()).toISOString()
    update(phase, {
      ...extra,
      finishedAt,
      ...(message === undefined ? {} : { message: bound(message, MAX_MESSAGE_CHARS) }),
      ...(failure === undefined ? {} : { failure }),
    })
    return record
  }

  const launchAndProbe = async (expectedHostVersion: string): Promise<{ child?: DshUpgradeChildHandle; error?: string }> => {
    let child: DshUpgradeChildHandle
    try {
      child = await deps.launchChild(payload.launch, payload)
    } catch (error) {
      return { error: `could not start dsh: ${messageOf(error)}` }
    }
    const healthy = await deps.probeHealth(payload.health, expectedHostVersion, () => child.alive())
    if (!healthy) return { child, error: 'the new server did not become healthy before the timeout' }
    return { child }
  }

  try {
    update('prepared')
    log(`waiting for parent ${String(payload.parentPid)} to exit (upgrade ${payload.from} -> ${payload.to})`)
    if (!await deps.waitForParentExit(payload.parentPid, payload.waitParentTimeoutMs)) {
      return finish('failed', `timed out after ${String(payload.waitParentTimeoutMs)} ms waiting for the running dsh process to exit; no files were changed`, 'parent-timeout')
    }

    // Snapshot storage files after the old process has exited and before any
    // target code can migrate them (e.g. workspace/schedule v2 -> v3).
    let storageBackupReady = false
    update('backing-up')
    const backup = await deps.backupStorage()
    let failure: string | undefined
    if (!backup.ok) {
      failure = `storage backup failed: ${backup.diagnostic ?? 'could not back up storage files'} (no packages were changed)`
    } else {
      storageBackupReady = true
      update('installing', { ...(backup.files === undefined ? {} : { storageBackupFiles: backup.files }) })
      const install = await deps.install(payload.installTarget, 'target')
      if (!install.ok) {
        failure = `installing ${payload.to} failed: ${install.diagnostic ?? 'package manager exited with an error'}`
      } else {
        update('verifying')
        const installed = deps.readInstalledVersion(payload.packageJsonPath)
        if (installed !== payload.to) {
          failure = `installed version mismatch: expected ${payload.to}, found ${installed ?? 'nothing'}`
        }
      }
    }

    let targetChild: DshUpgradeChildHandle | undefined
    let targetLaunched = false
    if (failure === undefined) {
      update('restarting')
      const launched = await launchAndProbe(payload.to)
      targetChild = launched.child
      // Only mark the target as launched once spawn actually produced a child:
      // an OS-level spawn error never ran target code, so storage must not be
      // overwritten on rollback.
      targetLaunched = targetChild !== undefined
      failure = launched.error
    }

    if (failure === undefined) {
      return finish('succeeded')
    }

    log(`target failed: ${failure}`)
    if (targetChild !== undefined) {
      const stopped = await targetChild.stop()
      if (!stopped) {
        return finish('failed', `${failure}; the new server process did not exit, so restoring the previous version was skipped`, 'target-not-stopped')
      }
      await deps.sleep(PORT_RELEASE_DELAY_MS)
    }

    update('rolling-back', { message: failure })
    let rollbackError: string | undefined
    const diskBeforeRollback = deps.readInstalledVersion(payload.packageJsonPath)
    if (diskBeforeRollback !== payload.from) {
      const rollback = await deps.install(payload.installRollback, 'rollback')
      if (!rollback.ok) {
        if (deps.readInstalledVersion(payload.packageJsonPath) === payload.from) {
          log('rollback install reported an error, but the previous version is still on disk; trying to launch it')
        } else {
          rollbackError = `reinstalling ${payload.from} failed: ${rollback.diagnostic ?? 'package manager exited with an error'}`
        }
      } else {
        const restored = deps.readInstalledVersion(payload.packageJsonPath)
        if (restored !== payload.from) {
          rollbackError = `rollback version mismatch: expected ${payload.from}, found ${restored ?? 'nothing'}`
        }
      }
    }

    // Restore domain files BEFORE launching the old release: older DSH refuses
    // storage versions migrated by the target (version-mismatch). Only when the
    // target actually launched (pure install failures never ran target code and
    // must not overwrite unrelated writes) and a complete backup exists.
    let storageRestored = false
    if (rollbackError === undefined && storageBackupReady && targetLaunched) {
      const restored = await deps.restoreStorage()
      if (!restored.ok) {
        rollbackError = restored.diagnostic !== undefined
          ? `restoring the pre-upgrade storage backup failed: ${restored.diagnostic}`
          : `restoring the pre-upgrade storage backup failed (backup kept at ${dshUpgradeStorageBackupDir(payload.journalFile)})`
      } else {
        storageRestored = true
      }
    }

    let rollbackChild: DshUpgradeChildHandle | undefined
    if (rollbackError === undefined) {
      try {
        rollbackChild = await deps.launchChild(payload.launch, payload)
      } catch (error) {
        rollbackError = `could not start dsh ${payload.from}: ${messageOf(error)}`
      }
    }
    if (rollbackChild !== undefined && rollbackError === undefined) {
      const healthy = await deps.probeHealth(payload.health, payload.from, () => rollbackChild!.alive())
      if (!healthy) {
        rollbackError = `the restored version ${payload.from} did not become healthy before the timeout`
        const stopped = await rollbackChild.stop()
        if (!stopped) rollbackError = `${rollbackError}; the restored server process did not exit`
      }
    }
    if (rollbackError === undefined) {
      return finish(
        'rolled-back',
        `upgrade to ${payload.to} failed: ${failure}; restored ${payload.from}${storageRestored ? ' and the pre-upgrade storage files' : ''}`,
        undefined,
        storageRestored ? { storageRestored: true } : {},
      )
    }
    // Keep the backup path at the front so MAX_MESSAGE_CHARS truncation cannot cut it off.
    return finish(
      'failed',
      `${storageBackupReady ? `storage backup at ${dshUpgradeStorageBackupDir(payload.journalFile)}; ` : ''}upgrade to ${payload.to} failed: ${failure}; rollback failed: ${rollbackError}`,
      'rollback-failed',
    )
  } catch (error) {
    // Unexpected filesystem/IO error: still try to leave a final, readable record.
    try {
      return finish('failed', `upgrade worker error: ${messageOf(error)}`, 'worker-error')
    } catch {
      return record
    }
  }
}
