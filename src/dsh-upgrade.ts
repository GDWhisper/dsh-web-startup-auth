/**
 * DSH host upgrade service ("DeepSeek Harness 升级").
 *
 * Checks the registry for a newer official `@deepseek-ai/dsh` release, runs
 * safety gates (plugin compatibility range, rollback availability, restart
 * capability, plus a non-blocking `engines.node` advisory), and starts a detached worker that
 * performs the global install, launches the replacement server, verifies it
 * through the auth plugin's own public endpoint, and rolls back on failure.
 *
 * The running process never installs the host package itself: doing so under a
 * live server breaks the loader's file watching and leaves the process on a
 * half-replaced package. The server exits first; the worker owns the rest.
 */

import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  buildDshInstallInvocation,
  resolveDshInstallation,
  type DshInstallation,
  type DshInstallationLookup,
} from './dsh-upgrade-installation.ts'
import {
  DSH_PACKAGE,
  assessPluginCandidate,
  evaluateDshTarget,
  isDshVersion,
  pickDshTarget,
  type DshPluginFixAssessment,
  type DshPluginFixKind,
  type DshTarget,
} from './dsh-upgrade-policy.ts'
import {
  clearDshUpgradeRecord,
  dshUpgradeStorageBackupDir,
  isDshUpgradeTerminal,
  readDshUpgradeRecord,
  resolveDshUpgradeFile,
  resolveDshUpgradeLogFile,
  writeDshUpgradeRecord,
  type DshUpgradeRecord,
} from './dsh-upgrade-journal.ts'
import { spawnDshUpgradeWorker } from './dsh-upgrade-spawn.ts'
import type { DshUpgradePayload } from './dsh-upgrade-engine.ts'
import { registryPlan, compareVersions, pickUpdateTarget, UPDATE_PACKAGE, type UpdateManagerLike } from './update.ts'
import { buildRestartArgs } from './restart.ts'
import { DEFAULT_LOG_MAX_BACKUPS, DEFAULT_LOG_MAX_BYTES } from './log-rotation.ts'
import { RESPAWN_ACTIVE_LOG_ENV, isProcessAlive, resolveLogFile, resolveRuntimeDir } from './runtime-state.ts'

/** Path the worker probes after launching the replacement server. */
export const DSH_UPGRADE_HEALTH_PATH = '/api/auth/about'

const PACKUMENT_TIMEOUT_MS = 8000
const PACKUMENT_CACHE_TTL_MS = 10 * 60 * 1000
const HEALTH_TIMEOUT_MS = 60_000
const HEALTH_INTERVAL_MS = 1000
const WORKER_START_GRACE_MS = 5000
/** Longest legitimate silence between two journal writes (install + health windows with margin). */
const WORKER_STALE_AFTER_MS = 10 * 60 * 1000
const WORKER_WAIT_TIMEOUT_MS = 15_000
const WORKER_READY_TIMEOUT_MS = 5000
const WORKER_READY_POLL_MS = 100
const MAX_MESSAGE_CHARS = 700
export const DSH_UPGRADE_WORKER_SCRIPT = 'dsh-upgrade-worker.js'

/** Every refusal/failure reason the UI may localize. */
export type DshUpgradeReason =
  | 'missing_app_exit'
  | 'random_port'
  | 'exit_mode'
  | 'no_install_anchor'
  | 'unreadable_install'
  | 'linked_install'
  | 'unmanaged_install'
  | 'plugin-incompatible'
  | 'rollback-unavailable'
  | 'target-unavailable'
  | 'restart_in_progress'
  | 'plugin_update_in_progress'
  | 'plugin-manifest-unreadable'
  | 'no_plugin_manager'
  | 'no_registry'
  | 'host-version-unavailable'

export type DshUpgradeCheckStatus =
  | 'unsupported'
  | 'current'
  | 'available'
  | 'blocked'
  | 'applying'
  | 'busy'
  | 'failed'

export interface DshUpgradeCapability {
  supported: boolean
  reason?: DshUpgradeReason
  manager?: 'npm' | 'pnpm'
}

/** Answer of `GET /api/dsh-upgrade/check`. */
export interface DshUpgradeCheckState {
  status: DshUpgradeCheckStatus
  /** Version installed on disk (the running CLI before restart). */
  current: string
  capability: DshUpgradeCapability
  upgrade?: DshUpgradeRecord
  latest?: string
  channel?: 'latest' | 'next'
  publishedAt?: string
  reason?: DshUpgradeReason
  message?: string
  /** Effective compatibility ranges declared by this plugin. */
  dshRanges?: string[]
  pluginVersion?: string
  /**
   * Soft, non-blocking advisory (`node-incompatible` = running Node is outside
   * the target's declared `engines.node`). Upgrade remains allowed; UI shows
   * `nodeRange` / `nodeVersion` with an explanation before confirming.
   */
  warning?: 'node-incompatible'
  nodeRange?: string
  nodeVersion?: string
  registries?: string[]
  /** For `plugin-incompatible`: whether npm's offered plugin release resolves it. */
  pluginFix?: DshPluginFixKind
  latestPluginVersion?: string
  latestPluginDshRanges?: string[]
}

/** Answer of `GET /api/dsh-upgrade/status` (no registry traffic). */
export interface DshUpgradeStatusState {
  current: string
  capability: DshUpgradeCapability
  active: boolean
  upgrade?: DshUpgradeRecord
}

export type DshUpgradeApplyResult =
  | { kind: 'accepted'; record: DshUpgradeRecord }
  | { kind: 'refused'; status: number; error: string; reason?: DshUpgradeReason; message?: string }

export type DshUpgradeDismissResult =
  | { ok: true; backupRetained?: boolean }
  | { ok: false; reason: 'active' | 'io'; message?: string }

/** Structural subset of the restart controller status used here. */
export interface DshUpgradeRestartSnapshot {
  mode: 'self-respawn' | 'exit'
  reason?: string
  restarting: boolean
  stopping?: boolean
  canStop?: boolean
}

export interface DshUpgradeHealthSnapshot {
  protocol: 'http' | 'https'
  hosts: string[]
  port: number
  /** The configured port before binding; 0 means the listener chose a random port. */
  configuredPort?: number
}

export type DshUpgradeEvent = {
  level: 'info' | 'warn' | 'error'
  event: string
  message: string
  meta?: Record<string, string | number | boolean>
}

export interface DshUpgradeServiceOptions {
  env?: NodeJS.ProcessEnv
  now?: () => number
  fetchImpl?: typeof fetch
  /** Overrides the journal path (tests). */
  journalFile?: string
  /** Overrides the worker log path (tests). */
  logFile?: string
  /** Overrides the storage root to back up (defaults to `<DSH_HOME>/storages`). */
  storageDir?: string
  installAnchorPath?: string
  argvEntry?: string
  pluginVersion?: string
  /**
   * Host version reported by this server's `/api/auth/about` (`hostVersion`).
   * Upgrades fail closed with `host-version-unavailable` when it is unknown,
   * because the worker's health probes verify `hostVersion` for both target
   * and rollback.
   */
  hostVersion?: string
  pluginDshRanges?: readonly string[]
  nodeVersion?: string
  platform?: NodeJS.Platform
  execPath?: string
  execArgv?: readonly string[]
  argv?: readonly string[]
  cwd?: string
  resolveManager: () => UpdateManagerLike | undefined
  getRestartStatus: () => DshUpgradeRestartSnapshot
  getHealth: () => DshUpgradeHealthSnapshot
  /** Override installation discovery (tests). */
  detectInstallation?: () => Promise<DshInstallationLookup>
  /** Override the detached worker launcher (tests). */
  spawnWorker?: (payload: DshUpgradePayload) => Promise<unknown>
  /** True while the plugin update service is installing into the profile. */
  isPluginUpdateApplying?: () => boolean
  /** Status from UpdateService.onlineIneligibilityStatus() (undefined when online plugin upgrade is supported). */
  getPluginOnlineIneligibility?: () => Promise<string | undefined>
  /** Set when this plugin's own manifest cannot supply its DSH compatibility range. */
  pluginManifestError?: string
  isWorkerAlive?: (pid: number) => boolean
  /** Journal I/O overrides (tests). */
  writeRecord?: (file: string, record: DshUpgradeRecord) => void
  readRecord?: (file: string) => DshUpgradeRecord | undefined
  clearRecord?: (file: string) => void
  onEvent?: (event: DshUpgradeEvent) => void
  workerWaitTimeoutMs?: number
  /** How long apply waits for the worker to write its PID into the journal. */
  workerReadyTimeoutMs?: number
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function bound(text: string, max: number): string {
  const trimmed = text.trim()
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`
}

/** Compute local probe addresses for a bound host; never returns empty. */
export function dshUpgradeHealthHosts(bindHost: string | undefined): string[] {
  const raw = typeof bindHost === 'string' ? bindHost.trim().toLowerCase() : ''
  let host = raw
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  if (host === '' || host === '127.0.0.1') return ['127.0.0.1']
  if (host === 'localhost') return ['127.0.0.1', '::1']
  if (host === '0.0.0.0') return ['127.0.0.1']
  if (host === '::' || host === '::0' || host === '*') return ['::1', '127.0.0.1']
  return [host]
}

/** Structural check of a health snapshot. */
export function isValidDshUpgradeHealth(health: DshUpgradeHealthSnapshot | undefined): health is DshUpgradeHealthSnapshot {
  return health !== undefined
    && (health.protocol === 'http' || health.protocol === 'https')
    && Number.isInteger(health.port) && health.port > 0 && health.port <= 65535
    && (health.configuredPort === undefined
      || (Number.isInteger(health.configuredPort) && health.configuredPort >= 0 && health.configuredPort <= 65535))
    && Array.isArray(health.hosts) && health.hosts.length > 0
    && health.hosts.every(host => typeof host === 'string' && host.trim() !== '')
}

/** Why the current deployment cannot perform a safe self-managed upgrade. */
export function dshUpgradeDeploymentReason(
  status: DshUpgradeRestartSnapshot,
  health: DshUpgradeHealthSnapshot | undefined,
): DshUpgradeReason | undefined {
  if (status.canStop === false || status.reason === 'missing_app_exit') return 'missing_app_exit'
  if (status.mode !== 'self-respawn') return 'exit_mode'
  if (status.reason === 'random_port') return 'random_port'
  if (!isValidDshUpgradeHealth(health)) return 'random_port'
  if (health.configuredPort === 0) return 'random_port'
  return undefined
}

/** On Linux, guard a recorded worker PID against reuse by an unrelated process. */
export function isDshUpgradeWorkerAlive(pid: number): boolean {
  if (!isProcessAlive(pid)) return false
  if (process.platform !== 'linux') return true
  try {
    const cmdline = readFileSync(`/proc/${String(pid)}/cmdline`, 'utf8')
    return cmdline.includes(DSH_UPGRADE_WORKER_SCRIPT)
  } catch {
    return true
  }
}

const ANNOUNCED_KEY = Symbol.for('dsh-web-startup-auth.dsh-upgrade-announced')

function announcedOutcomes(): Set<string> {
  const host = globalThis as Record<PropertyKey, unknown>
  let set = host[ANNOUNCED_KEY] as Set<string> | undefined
  if (set === undefined) {
    set = new Set<string>()
    host[ANNOUNCED_KEY] = set
  }
  return set
}

function rememberAnnouncement(set: Set<string>, id: string): void {
  set.add(id)
  if (set.size > 50) {
    const first = set.values().next().value
    if (first !== undefined) set.delete(first)
  }
}

interface JournalRead {
  record?: DshUpgradeRecord
  active: boolean
}

export class DshUpgradeService {
  private readonly options: DshUpgradeServiceOptions
  private readonly env: NodeJS.ProcessEnv
  private readonly now: () => number
  private readonly fetchImpl: typeof fetch
  private readonly journalFile: string
  private readonly logFile: string
  private readonly storageDir: string
  private readonly readRecordImpl: (file: string) => DshUpgradeRecord | undefined
  private readonly writeRecordImpl: (file: string, record: DshUpgradeRecord) => void
  private readonly clearRecordImpl: (file: string) => void
  private readonly isWorkerAlive: (pid: number) => boolean
  private installation?: DshInstallation
  private installationInflight?: Promise<DshInstallationLookup>
  private checkInflight?: Promise<DshUpgradeCheckState>
  private checkInflightForce = false
  private readonly packuments = new Map<string, { at: number; packument: unknown }>()
  private lastTarget?: { version: string; registry: string; channel: 'latest' | 'next' }
  private applyInFlight = false

  constructor(options: DshUpgradeServiceOptions) {
    this.options = options
    this.env = options.env ?? process.env
    this.now = options.now ?? Date.now
    this.fetchImpl = options.fetchImpl ?? fetch
    this.journalFile = options.journalFile ?? resolveDshUpgradeFile(this.env)
    this.logFile = options.logFile ?? resolveDshUpgradeLogFile(this.env)
    this.storageDir = options.storageDir ?? join(resolveRuntimeDir(this.env), 'storages')
    this.readRecordImpl = options.readRecord ?? readDshUpgradeRecord
    this.writeRecordImpl = options.writeRecord ?? writeDshUpgradeRecord
    this.clearRecordImpl = options.clearRecord ?? clearDshUpgradeRecord
    this.isWorkerAlive = options.isWorkerAlive ?? isDshUpgradeWorkerAlive
  }

  /** Whether a host upgrade is in flight (used to block restart/stop). */
  isInProgress(): boolean {
    return this.applyInFlight || this.readJournalRaw().active
  }

  /** Read the journal without mutating it; an orphaned active worker becomes a failed record. */
  private readJournalRaw(): JournalRead {
    let record: DshUpgradeRecord | undefined
    try {
      record = this.readRecordImpl(this.journalFile)
    } catch {
      record = undefined
    }
    if (record === undefined) return { active: false }
    if (isDshUpgradeTerminal(record.phase)) return { record, active: false }
    const age = this.now() - Date.parse(record.updatedAt)
    const fresh = Number.isFinite(age) && age >= 0 && age < WORKER_STALE_AFTER_MS
    if (fresh && record.workerPid !== undefined && this.isWorkerAlive(record.workerPid)) {
      return { record, active: true }
    }
    if (fresh && record.workerPid === undefined && age < WORKER_START_GRACE_MS) return { record, active: true }
    return {
      active: false,
      record: {
        ...record,
        phase: 'failed',
        finishedAt: record.updatedAt,
        failure: 'worker-lost',
        message: `The upgrade worker exited or stopped reporting before finishing (phase "${record.phase}").`,
        notified: false,
      },
    }
  }

  private readJournalNotifying(): JournalRead {
    const state = this.readJournalRaw()
    if (state.record !== undefined && isDshUpgradeTerminal(state.record.phase)) {
      return { ...state, record: this.announceOutcome(state.record) }
    }
    return state
  }

  private announceOutcome(record: DshUpgradeRecord): DshUpgradeRecord {
    if (record.notified === true) return record
    const set = announcedOutcomes()
    if (set.has(record.id)) return { ...record, notified: true }
    rememberAnnouncement(set, record.id)
    const meta: Record<string, string | number | boolean> = {
      fromVersion: record.from,
      toVersion: record.to,
    }
    if (record.message !== undefined) meta.reason = bound(record.message, 400)
    if (record.phase === 'succeeded') {
      this.emit({
        level: 'info',
        event: 'dsh_upgrade_succeeded',
        message: `DSH 已升级到 v${record.to}`,
        meta,
      })
    } else if (record.phase === 'rolled-back') {
      this.emit({
        level: 'warn',
        event: 'dsh_upgrade_rolled_back',
        message: `DSH 升级到 v${record.to} 失败，已回滚到 v${record.from}`,
        meta,
      })
    } else {
      this.emit({
        level: 'error',
        event: 'dsh_upgrade_failed',
        message: `DSH 升级到 v${record.to} 失败`,
        meta,
      })
    }
    const updated: DshUpgradeRecord = { ...record, notified: true }
    try {
      this.writeRecordImpl(this.journalFile, updated)
    } catch {
      // The announcement already happened; failing to mark the file must not break serving.
    }
    return updated
  }

  private emit(event: DshUpgradeEvent): void {
    try {
      this.options.onEvent?.(event)
    } catch {
      // Event logging must never break the upgrade channel.
    }
  }

  private safeRestartStatus(): DshUpgradeRestartSnapshot {
    try {
      return this.options.getRestartStatus()
    } catch {
      return { mode: 'exit', restarting: false, canStop: false }
    }
  }

  private safeHealth(): DshUpgradeHealthSnapshot | undefined {
    try {
      const health = this.options.getHealth()
      return isValidDshUpgradeHealth(health) ? health : undefined
    } catch {
      return undefined
    }
  }

  private pluginUpdateBusy(): boolean {
    try {
      return this.options.isPluginUpdateApplying?.() === true
    } catch {
      return false
    }
  }

  /** Resolve and cache the running installation; failures are not cached. */
  private async lookupInstallation(): Promise<DshInstallationLookup> {
    if (this.installation !== undefined) return { ok: true, installation: this.installation }
    if (this.installationInflight !== undefined) return this.installationInflight
    const detect = this.options.detectInstallation ?? (() => resolveDshInstallation({
      ...(this.options.installAnchorPath === undefined ? {} : { anchorPath: this.options.installAnchorPath }),
      ...(this.options.argvEntry === undefined ? {} : { argvEntry: this.options.argvEntry }),
      env: this.env,
      ...(this.options.platform === undefined ? {} : { platform: this.options.platform }),
    }))
    const lookup = detect().then((result) => {
      if (result.ok) this.installation = result.installation
      return result
    }).finally(() => {
      this.installationInflight = undefined
    })
    this.installationInflight = lookup
    return lookup
  }

  private capabilityOf(
    lookup: DshInstallationLookup,
    restart: DshUpgradeRestartSnapshot,
    health: DshUpgradeHealthSnapshot | undefined,
  ): DshUpgradeCapability {
    const deployReason = dshUpgradeDeploymentReason(restart, health)
    if (deployReason !== undefined) {
      return {
        supported: false,
        reason: deployReason,
        ...(lookup.ok ? { manager: lookup.installation.manager } : {}),
      }
    }
    if (!this.hasHostVersion()) {
      return {
        supported: false,
        reason: 'host-version-unavailable',
        ...(lookup.ok ? { manager: lookup.installation.manager } : {}),
      }
    }
    if (!lookup.ok) {
      return {
        supported: false,
        reason: lookup.reason,
      }
    }
    return { supported: true, manager: lookup.installation.manager }
  }

  /** Fetch (or reuse) one registry's packument (cached ten minutes per package). */
  private async packumentFor(base: string, force = false, pkg: string = DSH_PACKAGE): Promise<unknown> {
    const key = `${base}\n${pkg}`
    const cached = this.packuments.get(key)
    if (!force && cached !== undefined && this.now() - cached.at < PACKUMENT_CACHE_TTL_MS) return cached.packument
    const response = await this.fetchImpl(`${base}/${pkg}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(PACKUMENT_TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`registry ${base} answered ${String(response.status)}`)
    const packument = await response.json() as unknown
    this.packuments.set(key, { at: this.now(), packument })
    return packument
  }

  /**
   * Predict whether the plugin-update card can offer a plugin release that
   * supports targetVersion. Mirrors UpdateService.check's registry walk
   * (registryPlan order, skip unreachable/no stable version, stop at first
   * version > current) so latestPluginVersion is the exact release the plugin
   * card would pin into apply's lastTarget — never a version another source
   * offers that the plugin card itself would not install.
   */
  private async lookupPluginFix(
    targetVersion: string,
    bases: string[],
    force: boolean,
  ): Promise<DshPluginFixAssessment> {
    if (this.options.getPluginOnlineIneligibility !== undefined) {
      try {
        const status = await this.options.getPluginOnlineIneligibility()
        if (status === 'source-install') return { pluginFix: 'source-install' }
        if (status !== undefined) return { pluginFix: 'unknown' }
      } catch {
        // Ignore verdict lookup failure and fall back to registry precheck.
      }
    }
    const pluginVersion = this.options.pluginVersion ?? '0.0.0'
    let reached = 0
    let best: { version: string; packument: unknown } | undefined
    for (const base of bases) {
      let packument: unknown
      try {
        packument = await this.packumentFor(base, force, UPDATE_PACKAGE)
      } catch {
        // Unreachable registry: the next base in registryPlan order gets its turn.
        continue
      }
      reached += 1
      const latest = pickUpdateTarget(packument, pluginVersion).version
      if (latest === undefined) continue
      if (best === undefined || compareVersions(latest, best.version) > 0) best = { version: latest, packument }
      if (compareVersions(latest, pluginVersion) > 0) {
        return assessPluginCandidate(targetVersion, pluginVersion, latest, packument)
      }
    }
    if (reached === 0 || best === undefined) return { pluginFix: 'unknown' }
    return assessPluginCandidate(targetVersion, pluginVersion, best.version, best.packument)
  }

  private restartBusy(restart: DshUpgradeRestartSnapshot): boolean {
    return restart.restarting || restart.stopping === true
  }

  /**
   * Check for an official DSH upgrade and run all pre-flight safety gates.
   * Registry reads are cached for ten minutes per registry base.
   */
  async check(force = false): Promise<DshUpgradeCheckState> {
    if (this.checkInflight !== undefined) {
      if (!force || this.checkInflightForce) return this.checkInflight
      try {
        await this.checkInflight
      } catch {
        // A failed in-flight check must not prevent the forced re-check.
      }
      return this.check(true)
    }
    const run = this.runCheck(force)
    this.checkInflight = run
    this.checkInflightForce = force
    try {
      return await run
    } finally {
      if (this.checkInflight === run) {
        this.checkInflight = undefined
        this.checkInflightForce = false
      }
    }
  }

  private async runCheck(force = false): Promise<DshUpgradeCheckState> {
    const journal = this.readJournalNotifying()
    const lookup = await this.lookupInstallation()
    const restart = this.safeRestartStatus()
    const health = this.safeHealth()
    const capability = this.capabilityOf(lookup, restart, health)
    const current = lookup.ok ? lookup.installation.version : lookup.current ?? ''
    const upgrade = journal.record === undefined ? {} : { upgrade: journal.record }
    if (journal.active) {
      return { status: 'applying', current, capability, ...upgrade }
    }
    if (!capability.supported) {
      return {
        status: 'unsupported',
        current,
        capability,
        ...(capability.reason === undefined ? {} : { reason: capability.reason }),
        ...upgrade,
      }
    }
    if (this.restartBusy(restart)) {
      return { status: 'busy', current, capability, reason: 'restart_in_progress', ...upgrade }
    }
    if (this.pluginUpdateBusy()) {
      return { status: 'busy', current, capability, reason: 'plugin_update_in_progress', ...upgrade }
    }
    const pluginManifestError = this.options.pluginManifestError
      ?? (this.options.pluginDshRanges === undefined
        ? 'the plugin DSH compatibility range is unavailable'
        : undefined)
    if (pluginManifestError !== undefined) {
      return {
        status: 'blocked',
        current,
        capability,
        reason: 'plugin-manifest-unreadable',
        message: pluginManifestError,
        ...upgrade,
      }
    }
    if (!lookup.ok) {
      // Unreachable when capability is supported, but keeps the types honest.
      return { status: 'unsupported', current, capability: { supported: false, reason: lookup.reason }, reason: lookup.reason, ...upgrade }
    }

    this.lastTarget = undefined
    const manager = (() => {
      try {
        return this.options.resolveManager()
      } catch {
        return undefined
      }
    })()
    if (manager === undefined || typeof manager.registries !== 'function') {
      return {
        status: 'failed',
        current,
        capability,
        reason: 'no_plugin_manager',
        message: 'the host does not expose the plugin manager registry configuration',
        ...upgrade,
      }
    }
    let bases: string[] = []
    try {
      bases = registryPlan(await manager.registries())
    } catch (error) {
      return {
        status: 'failed',
        current,
        capability,
        message: `could not read the host registry configuration: ${messageOf(error)}`,
        ...upgrade,
      }
    }
    if (bases.length === 0) {
      return {
        status: 'failed',
        current,
        capability,
        reason: 'no_registry',
        message: 'no npm registry is configured',
        ...upgrade,
      }
    }

    const tried: string[] = []
    let reached = 0
    let best: { target: DshTarget; registry: string; packument: unknown } | undefined
    for (const base of bases) {
      tried.push(base)
      let packument: unknown
      try {
        packument = await this.packumentFor(base, force)
      } catch {
        continue
      }
      reached += 1
      const target = pickDshTarget(packument)
      if (target === undefined) continue
      if (best === undefined || compareVersions(target.version, best.target.version) > 0) {
        best = { target, registry: base, packument }
      }
    }
    const registries = tried
    if (reached === 0) {
      return {
        status: 'failed',
        current,
        capability,
        message: `could not reach an npm registry (tried ${registries.join(', ')})`,
        registries,
        ...upgrade,
      }
    }
    if (best === undefined) {
      return { status: 'current', current, capability, registries, ...upgrade }
    }
    const target = best.target
    const common = {
      current,
      capability,
      latest: target.version,
      channel: target.channel,
      ...(target.publishedAt === undefined ? {} : { publishedAt: target.publishedAt }),
      registries,
    }
    const comparison = compareVersions(target.version, current)
    if (comparison < 0) {
      const { latest: _latest, channel: _channel, publishedAt: _publishedAt, ...withoutTarget } = common
      return { status: 'current', ...withoutTarget, ...upgrade }
    }
    if (comparison === 0) {
      return { status: 'current', ...common, ...upgrade }
    }

    const evaluation = evaluateDshTarget(best.packument, target.version, current, {
      ...(this.options.pluginDshRanges === undefined ? {} : { dshRanges: this.options.pluginDshRanges }),
      ...(this.options.pluginVersion === undefined ? {} : { pluginVersion: this.options.pluginVersion }),
      ...(this.options.nodeVersion === undefined ? {} : { nodeVersion: this.options.nodeVersion }),
    })
    if (!evaluation.ok) {
      const pluginFix = evaluation.reason === 'plugin-incompatible'
        ? await this.lookupPluginFix(target.version, bases, force)
        : undefined
      return {
        status: 'blocked',
        ...(evaluation.reason === undefined ? {} : { reason: evaluation.reason }),
        message: evaluation.reason === 'plugin-incompatible'
          ? `DSH ${target.version} is outside this plugin's declared compatibility range`
          : evaluation.reason === 'rollback-unavailable'
            ? `the running DSH ${current} is not available in the registry, so automatic rollback cannot be guaranteed`
            : `DSH ${target.version} is not available in the registry`,
        ...common,
        ...(evaluation.dshRanges !== undefined
          ? { dshRanges: evaluation.dshRanges }
          : this.options.pluginDshRanges !== undefined
            ? { dshRanges: [...this.options.pluginDshRanges] }
            : {}),
        ...(evaluation.pluginVersion === undefined ? {} : { pluginVersion: evaluation.pluginVersion }),
        ...(pluginFix ?? {}),
        ...upgrade,
      }
    }
    this.lastTarget = { version: target.version, registry: best.registry, channel: target.channel }
    return {
      status: 'available',
      ...common,
      ...(evaluation.warning === 'node-incompatible'
        ? {
            warning: 'node-incompatible' as const,
            ...(evaluation.nodeRange === undefined ? {} : { nodeRange: evaluation.nodeRange }),
            nodeVersion: this.options.nodeVersion ?? process.version,
          }
        : {}),
      ...upgrade,
    }
  }

  /** Cheap runtime status used while reconnecting after the restart. */
  async status(): Promise<DshUpgradeStatusState> {
    const journal = this.readJournalNotifying()
    const lookup = await this.lookupInstallation()
    const restart = this.safeRestartStatus()
    const health = this.safeHealth()
    const capability = this.capabilityOf(lookup, restart, health)
    const current = lookup.ok ? lookup.installation.version : lookup.current ?? ''
    return {
      current,
      capability,
      active: journal.active,
      ...(journal.record === undefined ? {} : { upgrade: journal.record }),
    }
  }

  private launchSpec(): DshUpgradePayload['launch'] {
    const rawArgv = this.options.argv ?? process.argv.slice(1)
    return {
      execPath: this.options.execPath ?? process.execPath,
      execArgv: [...(this.options.execArgv ?? process.execArgv)],
      args: buildRestartArgs(rawArgv),
      cwd: this.options.cwd ?? process.cwd(),
    }
  }

  /** Poll the journal until the detached worker has acknowledged with its PID. */
  private async waitForWorkerReady(id: string, timeoutMs: number): Promise<boolean> {
    const deadline = this.now() + timeoutMs
    for (;;) {
      let record: DshUpgradeRecord | undefined
      try {
        record = this.readRecordImpl(this.journalFile)
      } catch {
        record = undefined
      }
      if (record !== undefined && record.id === id && record.workerPid !== undefined) return true
      if (this.now() >= deadline) return false
      await new Promise<void>((resolve) => {
        setTimeout(resolve, WORKER_READY_POLL_MS)
      })
    }
  }

  /** Refuse if anything about the deployment changed since the pre-flight. */
  private deploymentIssue(): { reason: DshUpgradeReason; message?: string } | undefined {
    const restart = this.safeRestartStatus()
    const health = this.safeHealth()
    const deployReason = dshUpgradeDeploymentReason(restart, health)
    if (deployReason !== undefined) return { reason: deployReason }
    if (!this.hasHostVersion()) return { reason: 'host-version-unavailable' }
    if (this.restartBusy(restart)) return { reason: 'restart_in_progress' }
    if (this.pluginUpdateBusy()) return { reason: 'plugin_update_in_progress' }
    return undefined
  }

  private hasHostVersion(): boolean {
    return typeof this.options.hostVersion === 'string' && this.options.hostVersion.trim() !== ''
  }

  /**
   * Start the upgrade. On acceptance the caller must schedule process exit
   * after the HTTP response; this method only writes the journal and spawns
   * the worker. A refusal leaves the service untouched.
   */
  async apply(version: string): Promise<DshUpgradeApplyResult> {
    if (!isDshVersion(version)) {
      return { kind: 'refused', status: 400, error: 'invalid_version', message: 'version must be a complete semantic version' }
    }
    if (this.applyInFlight || this.readJournalRaw().active) {
      return { kind: 'refused', status: 409, error: 'upgrade_in_progress' }
    }
    if (this.restartBusy(this.safeRestartStatus())) {
      return { kind: 'refused', status: 409, error: 'restart_in_progress', reason: 'restart_in_progress' }
    }
    if (this.pluginUpdateBusy()) {
      return { kind: 'refused', status: 409, error: 'plugin_update_in_progress', reason: 'plugin_update_in_progress' }
    }
    this.applyInFlight = true
    try {
      const state = await this.check(true)
      if (state.status === 'applying') {
        return { kind: 'refused', status: 409, error: 'upgrade_in_progress' }
      }
      if (state.status === 'unsupported') {
        return {
          kind: 'refused',
          status: 503,
          error: 'unsupported',
          ...(state.reason === undefined ? {} : { reason: state.reason }),
          ...(state.message === undefined ? {} : { message: state.message }),
        }
      }
      if (state.status === 'blocked') {
        return {
          kind: 'refused',
          status: 409,
          error: 'blocked',
          ...(state.reason === undefined ? {} : { reason: state.reason }),
          ...(state.message === undefined ? {} : { message: state.message }),
        }
      }
      if (state.status === 'busy') {
        const reason: DshUpgradeReason = state.reason === 'plugin_update_in_progress'
          ? 'plugin_update_in_progress'
          : 'restart_in_progress'
        return { kind: 'refused', status: 409, error: reason, reason }
      }
      if (state.status === 'failed') {
        return {
          kind: 'refused',
          status: 503,
          error: 'check_failed',
          ...(state.reason === undefined ? {} : { reason: state.reason }),
          ...(state.message === undefined ? {} : { message: state.message }),
        }
      }
      if (state.status === 'current') {
        return {
          kind: 'refused',
          status: 400,
          error: 'version_not_newer',
          message: `v${version} is not newer than the installed DSH v${state.current}`,
        }
      }
      if (state.latest !== version) {
        return {
          kind: 'refused',
          status: 409,
          error: 'version_changed',
          message: `the available DSH version is now v${state.latest ?? 'unknown'}; refresh and try again`,
        }
      }
      const issue = this.deploymentIssue()
      if (issue !== undefined) {
        const busy = issue.reason === 'restart_in_progress' || issue.reason === 'plugin_update_in_progress'
        return {
          kind: 'refused',
          status: busy ? 409 : 503,
          error: busy ? issue.reason : 'unsupported',
          reason: issue.reason,
          ...(issue.message === undefined ? {} : { message: issue.message }),
        }
      }
      const lookup = await this.lookupInstallation()
      if (!lookup.ok) {
        return {
          kind: 'refused',
          status: 503,
          error: 'unsupported',
          reason: lookup.reason,
          ...(lookup.message === undefined ? {} : { message: lookup.message }),
        }
      }
      const installation = lookup.installation
      if (installation.version !== state.current) {
        return {
          kind: 'refused',
          status: 409,
          error: 'version_changed',
          message: `the installed DSH version changed to v${installation.version}; refresh and try again`,
        }
      }
      const health = this.safeHealth()
      if (health === undefined) {
        return { kind: 'refused', status: 503, error: 'unsupported', reason: 'random_port' }
      }
      const registry = this.lastTarget?.version === version ? this.lastTarget.registry : undefined
      let installTarget: DshUpgradePayload['installTarget']
      let installRollback: DshUpgradePayload['installRollback']
      try {
        installTarget = buildDshInstallInvocation(installation, version, registry)
        installRollback = buildDshInstallInvocation(installation, installation.version, registry)
      } catch (error) {
        return { kind: 'refused', status: 500, error: 'install_plan_failed', message: messageOf(error) }
      }
      const startedAt = new Date(this.now()).toISOString()
      const id = randomUUID()
      const record: DshUpgradeRecord = {
        id,
        phase: 'prepared',
        from: installation.version,
        to: version,
        startedAt,
        updatedAt: startedAt,
        logFile: this.logFile,
      }
      const payload: DshUpgradePayload = {
        journalFile: this.journalFile,
        parentPid: process.pid,
        id,
        from: installation.version,
        to: version,
        startedAt,
        installTarget,
        installRollback,
        packageJsonPath: installation.packageJsonPath,
        launch: this.launchSpec(),
        logFile: this.logFile,
        childLogFile: resolveLogFile(this.env),
        activeLogEnvName: RESPAWN_ACTIVE_LOG_ENV,
        storageDir: this.storageDir,
        maxChildLogBytes: DEFAULT_LOG_MAX_BYTES,
        maxChildLogBackups: DEFAULT_LOG_MAX_BACKUPS,
        health: {
          protocol: health.protocol,
          hosts: [...health.hosts],
          port: health.port,
          path: DSH_UPGRADE_HEALTH_PATH,
          timeoutMs: HEALTH_TIMEOUT_MS,
          intervalMs: HEALTH_INTERVAL_MS,
        },
        waitParentTimeoutMs: this.options.workerWaitTimeoutMs ?? WORKER_WAIT_TIMEOUT_MS,
      }
      try {
        this.writeRecordImpl(this.journalFile, record)
      } catch (error) {
        return { kind: 'refused', status: 500, error: 'journal_write_failed', message: messageOf(error) }
      }
      let spawned: unknown
      try {
        const spawn = this.options.spawnWorker ?? ((next: DshUpgradePayload) => spawnDshUpgradeWorker(next))
        spawned = await spawn(payload)
      } catch (error) {
        const failedAt = new Date(this.now()).toISOString()
        const failed: DshUpgradeRecord = {
          ...record,
          phase: 'failed',
          updatedAt: failedAt,
          finishedAt: failedAt,
          failure: 'worker-start',
          message: bound(`could not start the upgrade worker: ${messageOf(error)}`, MAX_MESSAGE_CHARS),
        }
        try {
          this.writeRecordImpl(this.journalFile, failed)
        } catch {
          // Nothing else to persist; the refusal below still tells the caller.
        }
        return { kind: 'refused', status: 500, error: 'worker_spawn_failed', message: messageOf(error) }
      }
      const workerPid = typeof spawned === 'object' && spawned !== null && 'pid' in spawned
        && typeof (spawned as { pid?: unknown }).pid === 'number'
        ? (spawned as { pid: number }).pid
        : undefined
      const ready = await this.waitForWorkerReady(id, this.options.workerReadyTimeoutMs ?? WORKER_READY_TIMEOUT_MS)
      if (!ready) {
        if (workerPid !== undefined) {
          try {
            process.kill(workerPid, 'SIGTERM')
          } catch {
            // The worker may already be gone.
          }
        }
        const failedAt = new Date(this.now()).toISOString()
        const failed: DshUpgradeRecord = {
          ...record,
          phase: 'failed',
          updatedAt: failedAt,
          finishedAt: failedAt,
          failure: 'worker-start',
          message: 'The upgrade worker did not acknowledge startup; the running server was not stopped.',
        }
        try {
          this.writeRecordImpl(this.journalFile, failed)
        } catch {
          // Nothing else to persist; the refusal below still tells the caller.
        }
        return {
          kind: 'refused',
          status: 500,
          error: 'worker_not_ready',
          message: 'the upgrade worker did not start in time',
        }
      }
      this.emit({
        level: 'info',
        event: 'dsh_upgrade_started',
        message: 'DSH 升级已启动',
        meta: { fromVersion: installation.version, toVersion: version },
      })
      return { kind: 'accepted', record }
    } finally {
      this.applyInFlight = false
    }
  }

  /** Clear a terminal outcome banner; an active upgrade cannot be dismissed. */
  dismiss(): DshUpgradeDismissResult {
    const state = this.readJournalRaw()
    if (state.active) return { ok: false, reason: 'active' }
    try {
      this.clearRecordImpl(this.journalFile)
    } catch (error) {
      return { ok: false, reason: 'io', message: messageOf(error) }
    }
    // rollback-failed leaves the service down and instructs the user to copy
    // files back from the backup: keep the backup after ack so dismissing the
    // banner cannot destroy the only manual-recovery copy. A missing/unreadable
    // journal also keeps the backup: a second ack from another tab must not
    // delete what the first ack promised to retain. Only an explicit non-
    // rollback-failed record drops it (failed cleanup is harmless).
    const keepBackup = state.record === undefined
      || (state.record.phase === 'failed' && state.record.failure === 'rollback-failed')
    const backupDir = dshUpgradeStorageBackupDir(this.journalFile)
    if (!keepBackup) {
      try {
        rmSync(backupDir, { recursive: true, force: true })
      } catch {
        // Best-effort cleanup only.
      }
    }
    return { ok: true, ...(keepBackup && existsSync(backupDir) ? { backupRetained: true } : {}) }
  }
}
