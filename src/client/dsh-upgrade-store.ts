/**
 * Browser half of the DSH host upgrade channel (pure TS, no React).
 *
 * Wraps `/api/dsh-upgrade/{check,status,apply,ack}` with a ten-minute check
 * throttle, shared in-flight reads, an apply re-entry guard, and defensive
 * parsing of every response shape so a partially upgraded server cannot make
 * the settings card render an unfounded claim.
 */

import type {
  DshUpgradeCapability,
  DshUpgradeCheckState,
  DshUpgradeReason,
  DshUpgradeStatusState,
} from '../dsh-upgrade.ts'
import type { DshUpgradeFailure, DshUpgradeRecord, DshUpgradePhase } from '../dsh-upgrade-journal.ts'

export const DSH_UPGRADE_CHECK_PATH = '/api/dsh-upgrade/check'
export const DSH_UPGRADE_STATUS_PATH = '/api/dsh-upgrade/status'
export const DSH_UPGRADE_APPLY_PATH = '/api/dsh-upgrade/apply'
export const DSH_UPGRADE_ACK_PATH = '/api/dsh-upgrade/ack'

const CHECK_TTL_MS = 10 * 60 * 1000

const CHECK_STATUSES = new Set([
  'unsupported', 'current', 'available', 'blocked', 'applying', 'busy', 'failed',
])

const REASONS = new Set<DshUpgradeReason>([
  'missing_app_exit', 'random_port', 'exit_mode',
  'no_install_anchor', 'unreadable_install', 'linked_install', 'unmanaged_install',
  'plugin-incompatible', 'rollback-unavailable', 'target-unavailable',
  'restart_in_progress', 'plugin_update_in_progress', 'plugin-manifest-unreadable',
  'no_plugin_manager', 'no_registry',
  'host-version-unavailable',
])

const FAILURE_REASONS = new Set<DshUpgradeFailure>([
  'parent-timeout', 'worker-start', 'target-not-stopped', 'rollback-failed', 'worker-error', 'worker-lost',
])

const PHASES = new Set<DshUpgradePhase>([
  'prepared', 'backing-up', 'installing', 'verifying', 'restarting', 'rolling-back',
  'succeeded', 'rolled-back', 'failed',
])

const PLUGIN_FIX_KINDS = new Set(['upgrade-plugin', 'wait-plugin', 'source-install', 'unknown'])

const TERMINAL_PHASES = new Set<DshUpgradePhase>(['succeeded', 'rolled-back', 'failed'])

export function isDshUpgradeTerminalPhase(phase: DshUpgradePhase): boolean {
  return TERMINAL_PHASES.has(phase)
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function asReason(value: unknown): DshUpgradeReason | undefined {
  return typeof value === 'string' && REASONS.has(value as DshUpgradeReason)
    ? value as DshUpgradeReason
    : undefined
}

function asCapability(value: unknown): DshUpgradeCapability | undefined {
  const row = asRecord(value)
  if (typeof row.supported !== 'boolean') return undefined
  const reason = asReason(row.reason)
  return {
    supported: row.supported,
    ...(reason === undefined ? {} : { reason }),
    ...(row.manager === 'npm' || row.manager === 'pnpm' ? { manager: row.manager } : {}),
  }
}

/** Parse one journal record from a JSON answer; undefined when malformed. */
export function sanitizeDshUpgradeRecord(value: unknown): DshUpgradeRecord | undefined {
  const row = asRecord(value)
  if (typeof row.id !== 'string' || row.id === '') return undefined
  if (typeof row.phase !== 'string' || !PHASES.has(row.phase as DshUpgradePhase)) return undefined
  if (typeof row.from !== 'string' || typeof row.to !== 'string') return undefined
  if (typeof row.startedAt !== 'string' || typeof row.updatedAt !== 'string') return undefined
  return {
    id: row.id,
    phase: row.phase as DshUpgradePhase,
    from: row.from,
    to: row.to,
    startedAt: row.startedAt,
    updatedAt: row.updatedAt,
    ...(typeof row.workerPid === 'number' ? { workerPid: row.workerPid } : {}),
    ...(typeof row.message === 'string' ? { message: row.message } : {}),
    ...(typeof row.logFile === 'string' ? { logFile: row.logFile } : {}),
    ...(typeof row.finishedAt === 'string' ? { finishedAt: row.finishedAt } : {}),
    ...(row.notified === true ? { notified: true } : {}),
    ...(typeof row.failure === 'string' && FAILURE_REASONS.has(row.failure as DshUpgradeFailure)
      ? { failure: row.failure as DshUpgradeFailure }
      : {}),
    ...(typeof row.storageBackupFiles === 'number' && Number.isInteger(row.storageBackupFiles) && row.storageBackupFiles >= 0
      ? { storageBackupFiles: row.storageBackupFiles }
      : {}),
    ...(row.storageRestored === true ? { storageRestored: true } : {}),
  }
}

/** Parse the check answer; undefined when the minimum contract is missing. */
export function parseDshUpgradeCheckState(value: unknown): DshUpgradeCheckState | undefined {
  const row = asRecord(value)
  if (typeof row.status !== 'string' || !CHECK_STATUSES.has(row.status)) return undefined
  if (typeof row.current !== 'string') return undefined
  const capability = asCapability(row.capability)
  if (capability === undefined) return undefined
  const upgrade = row.upgrade === undefined ? undefined : sanitizeDshUpgradeRecord(row.upgrade)
  const reason = asReason(row.reason)
  const dshRanges = Array.isArray(row.dshRanges)
    ? row.dshRanges.filter((range): range is string => typeof range === 'string')
    : undefined
  const registries = Array.isArray(row.registries)
    ? row.registries.filter((registry): registry is string => typeof registry === 'string')
    : undefined
  const pluginFix = typeof row.pluginFix === 'string' && PLUGIN_FIX_KINDS.has(row.pluginFix)
    ? row.pluginFix as NonNullable<DshUpgradeCheckState['pluginFix']>
    : undefined
  const latestPluginDshRanges = Array.isArray(row.latestPluginDshRanges)
    ? row.latestPluginDshRanges.filter((range): range is string => typeof range === 'string')
    : undefined
  return {
    status: row.status as DshUpgradeCheckState['status'],
    current: row.current,
    capability,
    ...(upgrade === undefined ? {} : { upgrade }),
    ...(typeof row.latest === 'string' ? { latest: row.latest } : {}),
    ...(row.channel === 'latest' || row.channel === 'next' ? { channel: row.channel } : {}),
    ...(typeof row.publishedAt === 'string' ? { publishedAt: row.publishedAt } : {}),
    ...(reason === undefined ? {} : { reason }),
    ...(typeof row.message === 'string' ? { message: row.message } : {}),
    ...(dshRanges === undefined ? {} : { dshRanges }),
    ...(typeof row.pluginVersion === 'string' ? { pluginVersion: row.pluginVersion } : {}),
    ...(typeof row.nodeRange === 'string' ? { nodeRange: row.nodeRange } : {}),
    ...(typeof row.nodeVersion === 'string' ? { nodeVersion: row.nodeVersion } : {}),
    ...(row.warning === 'node-incompatible' ? { warning: 'node-incompatible' as const } : {}),
    ...(registries === undefined ? {} : { registries }),
    ...(pluginFix === undefined ? {} : { pluginFix }),
    ...(typeof row.latestPluginVersion === 'string' ? { latestPluginVersion: row.latestPluginVersion } : {}),
    ...(latestPluginDshRanges === undefined ? {} : { latestPluginDshRanges }),
  }
}

/** Parse the cheap polling answer; undefined when malformed. */
export function parseDshUpgradeStatusState(value: unknown): DshUpgradeStatusState | undefined {
  const row = asRecord(value)
  if (typeof row.current !== 'string') return undefined
  if (typeof row.active !== 'boolean') return undefined
  const capability = asCapability(row.capability)
  if (capability === undefined) return undefined
  const upgrade = row.upgrade === undefined ? undefined : sanitizeDshUpgradeRecord(row.upgrade)
  return {
    current: row.current,
    capability,
    active: row.active,
    ...(upgrade === undefined ? {} : { upgrade }),
  }
}

/**
 * User-facing explanation for plugin-incompatible. Only tells the user to
 * upgrade the plugin when the registry pre-flight actually confirmed that
 * npm's offered plugin release supports the target DSH version.
 */
export function formatPluginIncompatibleReason(state: DshUpgradeCheckState | undefined): string {
  const ranges = state?.dshRanges
  const rangeText = ranges !== undefined && ranges.length > 0 ? `（${ranges.join(' && ')}）` : ''
  const currentText = state?.pluginVersion !== undefined ? `（v${state.pluginVersion}）` : ''
  const targetText = state?.latest === undefined ? '目标版本' : `目标版本 v${state.latest}`
  const head = `${targetText} 超出当前插件${currentText}的兼容范围${rangeText}。`
  if (state?.pluginFix === 'upgrade-plugin' && state.latestPluginVersion !== undefined) {
    return `${head}npm 上最新插件 v${state.latestPluginVersion} 已支持该版本，请先在本页升级插件并重启，再升级 DSH。`
  }
  if (state?.pluginFix === 'source-install') {
    return `${head}本插件为本地源码 / link 安装（非 npm registry 安装），本页插件升级不适用；请先更新插件代码并重新构建重启（或将插件改用 npm 安装新版），再升级 DSH；也可在终端手动升级 DSH。`
  }
  if (state?.pluginFix === 'wait-plugin') {
    const verText = state.latestPluginVersion !== undefined ? `（v${state.latestPluginVersion}）` : ''
    return `${head}npm 上最新插件${verText}也尚未声明支持该 DSH 版本，升级插件暂时无法解决；请等待插件发布适配版本，或在终端手动升级。`
  }
  return `${head}请先查看本页插件更新是否有支持该版本的新版插件；若暂无适配版本，需等待插件发布或在终端手动升级。`
}

/**
 * Soft advisory for a target whose declared `engines.node` excludes the
 * running Node. Never blocks upgrade; explains official declared range, that
 * npm does not hard-enforce it, and that the worker reuses current Node binary.
 */
export function formatNodeWarning(state: Pick<DshUpgradeCheckState, 'nodeRange' | 'nodeVersion'>): string {
  return `官方声明需 Node ${state.nodeRange ?? '更高版本'}（当前 ${state.nodeVersion ?? '未知'}），不在声明范围内但官方未强制限制，仍可升级。注意：升级沿用当前 Node 二进制，nvm 切版本须先重启本服务才生效。`
}

export type DshUpgradeApplyOutcome =
  | { kind: 'accepted' }
  | { kind: 'refused'; status: number; error?: string; reason?: DshUpgradeReason; message?: string }
  /** Transport interruption: the upgrade may already be running. */
  | { kind: 'unknown'; message: string }

export type DshUpgradeDismissOutcome =
  | { kind: 'cleared' }
  | { kind: 'active' }
  | { kind: 'failed'; message?: string }

export interface DshUpgradeClientOptions {
  fetchImpl?: typeof fetch
  now?: () => number
}

export class DshUpgradeClient {
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private state?: DshUpgradeCheckState
  private fetchedAt = 0
  private inflight?: Promise<DshUpgradeCheckState | undefined>
  private lastCheckError?: string
  private applying = false
  private generation = 0

  constructor(options: DshUpgradeClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
    this.now = options.now ?? Date.now
  }

  currentState(): DshUpgradeCheckState | undefined {
    return this.state
  }

  lastError(): string | undefined {
    return this.lastCheckError
  }

  /** Read the check state, throttled to ten minutes unless `force`. */
  async check(force = false): Promise<DshUpgradeCheckState | undefined> {
    if (this.inflight !== undefined) return this.inflight
    if (!force && this.state !== undefined && this.now() - this.fetchedAt < CHECK_TTL_MS) {
      return this.state
    }
    this.lastCheckError = undefined
    const generation = this.generation
    const read = (async (): Promise<DshUpgradeCheckState | undefined> => {
      try {
        const response = await this.fetchImpl(DSH_UPGRADE_CHECK_PATH, {
          credentials: 'same-origin',
          cache: 'no-store',
        })
        if (!response.ok) {
          let detail = ''
          try {
            const body = asRecord(await response.json())
            if (typeof body.error === 'string' && body.error.trim() !== '') detail = `：${body.error.trim()}`
          } catch {
            // Non-JSON error body; keep the status alone.
          }
          this.lastCheckError = `HTTP ${String(response.status)}${detail}`
          return undefined
        }
        const state = parseDshUpgradeCheckState(await response.json())
        if (generation !== this.generation) return undefined
        if (state === undefined) {
          this.lastCheckError = '响应格式无效'
          return undefined
        }
        this.state = state
        this.fetchedAt = this.now()
        return state
      } catch (error) {
        this.lastCheckError = error instanceof Error && error.message.trim() !== ''
          ? error.message.trim()
          : '网络请求失败'
        return undefined
      }
    })()
    this.inflight = read
    try {
      return await read
    } finally {
      if (this.inflight === read) this.inflight = undefined
    }
  }

  /** Request the host upgrade; only `accepted` starts the worker. */
  async apply(version: string): Promise<DshUpgradeApplyOutcome> {
    if (this.applying) return { kind: 'refused', status: 0, error: 'apply_in_progress' }
    this.applying = true
    this.generation += 1
    try {
      const response = await this.fetchImpl(DSH_UPGRADE_APPLY_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version }),
      })
      if (response.status === 202) {
        this.state = undefined
        this.fetchedAt = 0
        return { kind: 'accepted' }
      }
      const body = asRecord(await response.json().catch(() => ({})))
      return {
        kind: 'refused',
        status: response.status,
        ...(typeof body.error === 'string' ? { error: body.error } : {}),
        ...(asReason(body.reason) === undefined ? {} : { reason: asReason(body.reason) as DshUpgradeReason }),
        ...(typeof body.message === 'string' ? { message: body.message } : {}),
      }
    } catch (error) {
      // The response never arrived; the server may already have exited and the
      // worker may be running, so the card treats this as "possibly accepted".
      return { kind: 'unknown', message: error instanceof Error ? error.message : String(error) }
    } finally {
      this.generation += 1
      this.applying = false
    }
  }

  /** Clear a terminal outcome banner. */
  async dismiss(): Promise<DshUpgradeDismissOutcome> {
    try {
      const response = await this.fetchImpl(DSH_UPGRADE_ACK_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      if (response.ok) {
        this.state = this.state === undefined ? undefined : { ...this.state, upgrade: undefined }
        return { kind: 'cleared' }
      }
      if (response.status === 409) return { kind: 'active' }
      const body = asRecord(await response.json().catch(() => ({})))
      return { kind: 'failed', ...(typeof body.message === 'string' ? { message: body.message } : {}) }
    } catch (error) {
      return { kind: 'failed', message: error instanceof Error ? error.message : String(error) }
    }
  }
}
