/**
 * Persistent journal for one DSH host upgrade.
 *
 * The running server exits before the global install starts, so the upgrade
 * worker is the only writer while the service is down. The new (or restored)
 * server reads this file on startup and serves its outcome through
 * `GET /api/dsh-upgrade/status`, which is also what makes the settings card
 * able to explain a rollback after the page reconnects.
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveRuntimeDir } from './runtime-state.ts'
import { isDshVersion } from './dsh-upgrade-policy.ts'

/** Override for the journal path (`DSH_WEB_UPGRADE_FILE`). */
export const DSH_UPGRADE_FILE_ENV = 'DSH_WEB_UPGRADE_FILE'

/** Override for the worker log path (`DSH_WEB_UPGRADE_LOG_FILE`). */
export const DSH_UPGRADE_LOG_ENV = 'DSH_WEB_UPGRADE_LOG_FILE'

const JOURNAL_BASENAME = 'web-dsh-upgrade.json'
const LOG_BASENAME = 'web-dsh-upgrade.log'

export type DshUpgradePhase =
  | 'prepared'
  | 'backing-up'
  | 'installing'
  | 'verifying'
  | 'restarting'
  | 'rolling-back'
  | 'succeeded'
  | 'rolled-back'
  | 'failed'

/**
 * Machine-readable classification of a final `failed` record, so the UI can
 * say whether the old server is still running or manual recovery may be needed
 * without parsing the technical message.
 */
export type DshUpgradeFailure =
  | 'parent-timeout'
  | 'worker-start'
  | 'target-not-stopped'
  | 'rollback-failed'
  | 'worker-error'
  | 'worker-lost'

const FAILURE_REASONS: ReadonlySet<string> = new Set<DshUpgradeFailure>([
  'parent-timeout', 'worker-start', 'target-not-stopped', 'rollback-failed', 'worker-error', 'worker-lost',
])

export const DSH_UPGRADE_TERMINAL_PHASES: ReadonlySet<DshUpgradePhase> = new Set<DshUpgradePhase>([
  'succeeded',
  'rolled-back',
  'failed',
])

/** Whether a phase is final (no worker is expected to update the journal again). */
export function isDshUpgradeTerminal(phase: DshUpgradePhase): boolean {
  return DSH_UPGRADE_TERMINAL_PHASES.has(phase)
}

export interface DshUpgradeRecord {
  id: string
  phase: DshUpgradePhase
  from: string
  to: string
  startedAt: string
  updatedAt: string
  /** PID of the detached worker that owns the journal while active. */
  workerPid?: number
  /** Bounded explanation for a failure/rollback (technical English text). */
  message?: string
  /** Worker log file, when one was configured. */
  logFile?: string
  finishedAt?: string
  /** Set once the terminal outcome has been written to the structured event log. */
  notified?: boolean
  /** Why a `failed` record ended without a restored service; absent on older records. */
  failure?: DshUpgradeFailure
  /** Number of storage files copied into the pre-upgrade backup before install. */
  storageBackupFiles?: number
  /** True once rollback restored the pre-upgrade storage backup. */
  storageRestored?: boolean
}

const PHASES: ReadonlySet<string> = new Set<DshUpgradePhase>([
  'prepared', 'backing-up', 'installing', 'verifying', 'restarting', 'rolling-back',
  'succeeded', 'rolled-back', 'failed',
])

function nonBlank(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/** Resolve the journal path from `DSH_WEB_UPGRADE_FILE` or the runtime directory. */
export function resolveDshUpgradeFile(env: NodeJS.ProcessEnv = process.env): string {
  return nonBlank(env[DSH_UPGRADE_FILE_ENV]) ?? join(resolveRuntimeDir(env), JOURNAL_BASENAME)
}

/** Resolve the worker log path from `DSH_WEB_UPGRADE_LOG_FILE` or the runtime directory. */
export function resolveDshUpgradeLogFile(env: NodeJS.ProcessEnv = process.env): string {
  return nonBlank(env[DSH_UPGRADE_LOG_ENV]) ?? join(resolveRuntimeDir(env), LOG_BASENAME)
}

/**
 * Directory holding the single retained pre-upgrade storage backup for this
 * journal. Derived from the journal path so worker and server agree without
 * trusting a path field inside the journal JSON.
 */
export function dshUpgradeStorageBackupDir(journalFile: string): string {
  return `${journalFile}.storage-backup`
}

function boundedText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed.length === 0) return undefined
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`
}

/**
 * Defensively parse one journal payload. Returns undefined for anything that is
 * not a structurally valid upgrade record, so a corrupt file never crashes the
 * auth plugin and never invents an outcome.
 */
export function parseDshUpgradeRecord(raw: unknown): DshUpgradeRecord | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const row = raw as Record<string, unknown>
  if (typeof row.id !== 'string' || row.id.trim() === '') return undefined
  if (typeof row.phase !== 'string' || !PHASES.has(row.phase)) return undefined
  if (!isDshVersion(row.from) || !isDshVersion(row.to)) return undefined
  if (typeof row.startedAt !== 'string' || Number.isNaN(Date.parse(row.startedAt))) return undefined
  if (typeof row.updatedAt !== 'string' || Number.isNaN(Date.parse(row.updatedAt))) return undefined
  const workerPid = typeof row.workerPid === 'number' && Number.isSafeInteger(row.workerPid) && row.workerPid > 0
    ? row.workerPid
    : undefined
  const message = boundedText(row.message, 1000)
  const logFile = boundedText(row.logFile, 1024)
  const finishedAt = typeof row.finishedAt === 'string' && !Number.isNaN(Date.parse(row.finishedAt))
    ? row.finishedAt
    : undefined
  const failure = typeof row.failure === 'string' && FAILURE_REASONS.has(row.failure)
    ? row.failure as DshUpgradeFailure
    : undefined
  const storageBackupFiles = typeof row.storageBackupFiles === 'number'
    && Number.isInteger(row.storageBackupFiles) && row.storageBackupFiles >= 0
    ? row.storageBackupFiles
    : undefined
  return {
    id: row.id.slice(0, 128),
    phase: row.phase as DshUpgradePhase,
    from: row.from,
    to: row.to,
    startedAt: row.startedAt,
    updatedAt: row.updatedAt,
    ...(workerPid === undefined ? {} : { workerPid }),
    ...(message === undefined ? {} : { message }),
    ...(logFile === undefined ? {} : { logFile }),
    ...(finishedAt === undefined ? {} : { finishedAt }),
    ...(row.notified === true ? { notified: true } : {}),
    ...(failure === undefined ? {} : { failure }),
    ...(storageBackupFiles === undefined ? {} : { storageBackupFiles }),
    ...(row.storageRestored === true ? { storageRestored: true } : {}),
  }
}

/** Read the journal; any read/parse failure returns undefined. */
export function readDshUpgradeRecord(file: string): DshUpgradeRecord | undefined {
  try {
    return parseDshUpgradeRecord(JSON.parse(readFileSync(file, 'utf8')) as unknown)
  } catch {
    return undefined
  }
}

function atomicWriteFile(targetPath: string, content: string): void {
  mkdirSync(dirname(targetPath), { recursive: true, mode: 0o700 })
  const tmpPath = `${targetPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  try {
    renameSync(tmpPath, targetPath)
  } catch (error) {
    try {
      unlinkSync(tmpPath)
    } catch {
      // Best-effort cleanup of the temp file.
    }
    throw error
  }
}

/** Atomically persist a journal record with owner-only permissions. */
export function writeDshUpgradeRecord(file: string, record: DshUpgradeRecord): void {
  atomicWriteFile(file, `${JSON.stringify(record, null, 2)}\n`)
}

/** Remove the journal; ignores an absent file but rethrows other I/O failures. */
export function clearDshUpgradeRecord(file: string): void {
  try {
    unlinkSync(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error
  }
}
