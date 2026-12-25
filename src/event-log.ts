/**
 * Structured JSONL event log storage with bounded rotation and safe querying.
 *
 * Writes append-only UTF-8 JSON lines to `$DSH_HOME/web-auth-events.jsonl`
 * (or `DSH_WEB_EVENT_LOG_FILE`), rotates backups (`.1` .. `.N`) within a fixed
 * byte budget, refuses symlinks, sanitizes sensitive keys and long strings, and
 * never throws from `record()` so logging failures cannot break auth or control
 * plane operations.
 */

import { randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveRuntimeDir } from './runtime-state.ts'

export const EVENT_LOG_PATH = '/api/remote/logs'
export const EVENT_LOG_ENV = 'DSH_WEB_EVENT_LOG_FILE'
export const DEFAULT_EVENT_LOG_MAX_BYTES = 2 * 1024 * 1024
export const DEFAULT_EVENT_LOG_MAX_BACKUPS = 2
export const DEFAULT_EVENT_LOG_LIMIT = 100
export const MAX_EVENT_LOG_LIMIT = 500
export const MAX_EVENT_LOG_OFFSET = 5000
export const EVENT_LOG_LEVELS = ['info', 'warn', 'error'] as const
export const EVENT_LOG_SOURCES = ['auth', 'policy', 'service', 'update', 'rotation'] as const

const COPY_CHUNK_BYTES = 64 * 1024
const MAX_MESSAGE_LENGTH = 1000
const MAX_META_STRING_LENGTH = 500
const SENSITIVE_KEY_PATTERN =
  /password|passwd|pwd|api[-_]?key|secret|token|cookie|authorization|x-auth|bearer|session[-_]?id|\bpass\b/i
const IS_WINDOWS = process.platform === 'win32'

export type EventLogLevel = (typeof EVENT_LOG_LEVELS)[number]
export type EventLogSource = (typeof EVENT_LOG_SOURCES)[number]
export type EventLogMeta = Record<string, string | number | boolean>

export interface EventLogEntry {
  ts: string
  level: EventLogLevel
  source: EventLogSource
  event: string
  message: string
  meta?: EventLogMeta
}

export interface EventLogInput {
  level: EventLogLevel
  source: EventLogSource
  event: string
  message: string
  meta?: EventLogMeta
  ts?: string
}

export interface EventLogQuery {
  levels?: readonly EventLogLevel[]
  sources?: readonly EventLogSource[]
  sinceMs?: number
  untilMs?: number
  limit?: number
  offset?: number
}

export interface EventLogQueryResult {
  items: EventLogEntry[]
  hasMore: boolean
  filePath: string
  retention: {
    maxFileBytes: number
    maxBackups: number
  }
}

export interface EventLogLogger {
  warn?: (...args: unknown[]) => void
}

export interface EventLogWriterOptions {
  filePath?: string
  maxBytes?: number
  maxBackups?: number
  logger?: EventLogLogger
}

export interface EventLogWriter {
  readonly filePath: string
  record(input: EventLogInput): void
  query(query?: EventLogQuery): EventLogQueryResult
}

const VALID_LEVELS = new Set<string>(EVENT_LOG_LEVELS)
const VALID_SOURCES = new Set<string>(EVENT_LOG_SOURCES)

/** Resolve the event log JSONL file path (`DSH_WEB_EVENT_LOG_FILE` or `<runtimeDir>/web-auth-events.jsonl`). */
export function resolveEventLogFile(env: NodeJS.ProcessEnv = process.env): string {
  const override = env[EVENT_LOG_ENV]?.trim()
  if (override && override.length > 0) return override
  return join(resolveRuntimeDir(env), 'web-auth-events.jsonl')
}

function truncateString(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value
  return `${value.slice(0, maxLength - 1)}…`
}

function sanitizeMeta(raw: unknown): EventLogMeta | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: EventLogMeta = {}
  let count = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) continue
    if (typeof value === 'string') {
      out[key] = truncateString(value, MAX_META_STRING_LENGTH)
      count++
    } else if (typeof value === 'number') {
      if (!Number.isFinite(value)) continue
      out[key] = value
      count++
    } else if (typeof value === 'boolean') {
      out[key] = value
      count++
    }
  }
  return count > 0 ? out : undefined
}

function normalizeEntry(input: EventLogInput): EventLogEntry {
  const meta = sanitizeMeta(input.meta)
  return {
    ts: input.ts ?? new Date().toISOString(),
    level: input.level,
    source: input.source,
    event: truncateString(String(input.event), MAX_META_STRING_LENGTH),
    message: truncateString(String(input.message), MAX_MESSAGE_LENGTH),
    ...(meta !== undefined ? { meta } : {}),
  }
}

function errnoCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | undefined)?.code
}

function formatErrorReason(err: unknown): string {
  const code = errnoCode(err)
  if (code) return code
  if (err instanceof Error && err.message) return err.message
  return String(err)
}

function writeAll(fd: number, buffer: Buffer): void {
  let offset = 0
  while (offset < buffer.length) {
    offset += writeSync(fd, buffer, offset, buffer.length - offset)
  }
}

function safeUnlink(path: string): void {
  try {
    unlinkSync(path)
  } catch (err) {
    if (errnoCode(err) !== 'ENOENT') throw err
  }
}

function makeEloopError(path: string): NodeJS.ErrnoException {
  const err = new Error(`Refusing to access non-regular file: ${path}`) as NodeJS.ErrnoException
  err.code = 'ELOOP'
  return err
}

function findTailStartOffset(fd: number, sourceSize: number, maxBytes: number): number {
  if (sourceSize <= maxBytes) return 0
  const initialOffset = sourceSize - maxBytes
  const probeSize = Math.min(COPY_CHUNK_BYTES, sourceSize - initialOffset)
  const buf = Buffer.allocUnsafe(probeSize)
  let pos = initialOffset
  while (pos < sourceSize) {
    const toRead = Math.min(buf.length, sourceSize - pos)
    const bytesRead = readSync(fd, buf, 0, toRead, pos)
    if (bytesRead <= 0) break
    const nlIndex = buf.subarray(0, bytesRead).indexOf(0x0a)
    if (nlIndex !== -1) {
      const candidate = pos + nlIndex + 1
      // Avoid producing a 0-byte .1 backup when the only newline is at EOF.
      return candidate < sourceSize ? candidate : initialOffset
    }
    pos += bytesRead
  }
  return initialOffset
}

function shiftBackups(filePath: string, maxBackups: number): void {
  safeUnlink(`${filePath}.${maxBackups}`)
  for (let i = maxBackups; i >= 2; i--) {
    const src = `${filePath}.${i - 1}`
    const dst = `${filePath}.${i}`
    try {
      renameSync(src, dst)
    } catch (err) {
      if (errnoCode(err) !== 'ENOENT') throw err
    }
  }
}

function rotateLogFile(filePath: string, maxBytes: number, maxBackups: number): void {
  if (maxBackups <= 0) {
    safeUnlink(filePath)
    return
  }

  const openReadFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  const srcFd = openSync(filePath, openReadFlags)
  let tmpPath: string | undefined
  let tmpFd: number | undefined
  try {
    const srcStat = fstatSync(srcFd)
    if (!srcStat.isFile()) {
      throw makeEloopError(filePath)
    }

    const startOffset = findTailStartOffset(srcFd, srcStat.size, maxBytes)
    tmpPath = `${filePath}.1.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
    const openTmpFlags =
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0)
    tmpFd = openSync(tmpPath, openTmpFlags, 0o600)

    const buf = Buffer.allocUnsafe(COPY_CHUNK_BYTES)
    let pos = startOffset
    while (pos < srcStat.size) {
      const toRead = Math.min(buf.length, srcStat.size - pos)
      const bytesRead = readSync(srcFd, buf, 0, toRead, pos)
      if (bytesRead <= 0) break
      writeAll(tmpFd, buf.subarray(0, bytesRead))
      pos += bytesRead
    }

    if (!IS_WINDOWS) {
      fchmodSync(tmpFd, 0o600)
    }
    closeSync(tmpFd)
    tmpFd = undefined

    shiftBackups(filePath, maxBackups)
    renameSync(tmpPath, `${filePath}.1`)
    tmpPath = undefined
    safeUnlink(filePath)
  } catch (err) {
    if (tmpFd !== undefined) {
      try {
        closeSync(tmpFd)
      } catch {
        // Best-effort close.
      }
    }
    if (tmpPath !== undefined) {
      try {
        safeUnlink(tmpPath)
      } catch {
        // Best-effort temp cleanup.
      }
    }
    throw err
  } finally {
    closeSync(srcFd)
  }
}

function appendLine(filePath: string, line: Buffer, maxBytes: number, maxBackups: number): void {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true, mode: 0o700 })

  let existingSize = 0
  try {
    const stat = lstatSync(filePath)
    if (!stat.isFile()) {
      throw makeEloopError(filePath)
    }
    existingSize = stat.size
  } catch (err) {
    if (errnoCode(err) !== 'ENOENT') throw err
  }

  if (existingSize > 0 && existingSize + line.length > maxBytes) {
    rotateLogFile(filePath, maxBytes, maxBackups)
  }

  const openFlags =
    constants.O_WRONLY |
    constants.O_CREAT |
    constants.O_APPEND |
    (constants.O_NOFOLLOW ?? 0) |
    (constants.O_NONBLOCK ?? 0)
  const fd = openSync(filePath, openFlags, 0o600)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) {
      throw makeEloopError(filePath)
    }
    if (!IS_WINDOWS) {
      fchmodSync(fd, 0o600)
    }
    writeAll(fd, line)
  } finally {
    closeSync(fd)
  }
}

function parseEntryLine(rawLine: string): { entry: EventLogEntry; tsMs: number } | undefined {
  const trimmed = rawLine.trim()
  if (trimmed.length === 0) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return undefined
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const obj = parsed as Record<string, unknown>
  if (typeof obj.ts !== 'string') return undefined
  const tsMs = Date.parse(obj.ts)
  if (Number.isNaN(tsMs)) return undefined
  if (typeof obj.level !== 'string' || !VALID_LEVELS.has(obj.level)) return undefined
  if (typeof obj.source !== 'string' || !VALID_SOURCES.has(obj.source)) return undefined
  if (typeof obj.event !== 'string' || typeof obj.message !== 'string') return undefined

  const meta = sanitizeMeta(obj.meta)
  return {
    entry: {
      ts: obj.ts,
      level: obj.level as EventLogLevel,
      source: obj.source as EventLogSource,
      event: truncateString(obj.event, MAX_META_STRING_LENGTH),
      message: truncateString(obj.message, MAX_MESSAGE_LENGTH),
      ...(meta !== undefined ? { meta } : {}),
    },
    tsMs,
  }
}

function readTailText(path: string, maxReadBytes: number): string | undefined {
  let lstat
  try {
    lstat = lstatSync(path)
  } catch {
    return undefined
  }
  if (!lstat.isFile()) return undefined

  const openFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  let fd: number
  try {
    fd = openSync(path, openFlags)
  } catch {
    return undefined
  }

  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size === 0) return undefined

    const truncated = stat.size > maxReadBytes
    const startOffset = truncated ? stat.size - maxReadBytes : 0
    const length = stat.size - startOffset
    const buffer = Buffer.allocUnsafe(length)
    let offset = 0
    while (offset < length) {
      const bytesRead = readSync(fd, buffer, offset, length - offset, startOffset + offset)
      if (bytesRead <= 0) break
      offset += bytesRead
    }
    const content = buffer.subarray(0, offset)
    if (truncated) {
      const nlIndex = content.indexOf(0x0a)
      if (nlIndex === -1) return undefined
      return content.subarray(nlIndex + 1).toString('utf8')
    }
    return content.toString('utf8')
  } catch {
    return undefined
  } finally {
    closeSync(fd)
  }
}

function normalizeLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_EVENT_LOG_LIMIT
  const floored = Math.floor(value)
  if (floored < 1) return 1
  if (floored > MAX_EVENT_LOG_LIMIT) return MAX_EVENT_LOG_LIMIT
  return floored
}

function normalizeOffset(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 0
  const floored = Math.floor(value)
  if (floored < 0) return 0
  if (floored > MAX_EVENT_LOG_OFFSET) return MAX_EVENT_LOG_OFFSET
  return floored
}

/**
 * Read structured event log entries newest-first across the active file and
 * rotated backups (`.1` .. `.maxBackups`). Safely skips missing files,
 * symlinks, non-regular files, and corrupt lines.
 */
export function readEventLog(
  filePath: string,
  query: EventLogQuery = {},
  retention: { maxFileBytes: number; maxBackups: number } = {
    maxFileBytes: DEFAULT_EVENT_LOG_MAX_BYTES,
    maxBackups: DEFAULT_EVENT_LOG_MAX_BACKUPS,
  },
): EventLogQueryResult {
  const maxFileBytes =
    Number.isFinite(retention.maxFileBytes) && retention.maxFileBytes > 0
      ? Math.max(1, retention.maxFileBytes)
      : DEFAULT_EVENT_LOG_MAX_BYTES
  const maxBackups = Number.isFinite(retention.maxBackups)
    ? Math.max(0, Math.floor(retention.maxBackups))
    : DEFAULT_EVENT_LOG_MAX_BACKUPS
  const limit = normalizeLimit(query.limit)
  const offset = normalizeOffset(query.offset)
  const levelSet = query.levels && query.levels.length > 0 ? new Set(query.levels) : undefined
  const sourceSet = query.sources && query.sources.length > 0 ? new Set(query.sources) : undefined
  const sinceMs = query.sinceMs
  const untilMs = query.untilMs
  const maxReadBytes = Math.max(1, maxFileBytes * 2)

  const candidates = [filePath]
  for (let i = 1; i <= maxBackups; i++) {
    candidates.push(`${filePath}.${i}`)
  }

  const collected: EventLogEntry[] = []
  let skipped = 0
  let hasMore = false

  outer: for (const candidate of candidates) {
    const text = readTailText(candidate, maxReadBytes)
    if (text === undefined) continue
    const lines = text.split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      const parsed = parseEntryLine(lines[i]!)
      if (parsed === undefined) continue
      const { entry, tsMs } = parsed
      if (levelSet !== undefined && !levelSet.has(entry.level)) continue
      if (sourceSet !== undefined && !sourceSet.has(entry.source)) continue
      if (sinceMs !== undefined && tsMs < sinceMs) continue
      if (untilMs !== undefined && tsMs > untilMs) continue

      if (skipped < offset) {
        skipped++
        continue
      }
      collected.push(entry)
      if (collected.length > limit) {
        hasMore = true
        break outer
      }
    }
  }

  return {
    items: hasMore ? collected.slice(0, limit) : collected,
    hasMore,
    filePath,
    retention: {
      maxFileBytes,
      maxBackups,
    },
  }
}

/** Create a bounded, non-throwing JSONL event log writer. */
export function createEventLogWriter(options: EventLogWriterOptions = {}): EventLogWriter {
  const filePath = options.filePath ?? resolveEventLogFile()
  const maxBytes =
    options.maxBytes !== undefined && Number.isFinite(options.maxBytes)
      ? Math.max(1, options.maxBytes)
      : DEFAULT_EVENT_LOG_MAX_BYTES
  const maxBackups =
    options.maxBackups !== undefined && Number.isFinite(options.maxBackups)
      ? Math.max(0, Math.floor(options.maxBackups))
      : DEFAULT_EVENT_LOG_MAX_BACKUPS
  const logger = options.logger
  let lastWarnReason: string | undefined

  return {
    get filePath(): string {
      return filePath
    },
    record(input: EventLogInput): void {
      try {
        const entry = normalizeEntry(input)
        const line = Buffer.from(`${JSON.stringify(entry)}\n`, 'utf8')
        appendLine(filePath, line, maxBytes, maxBackups)
        lastWarnReason = undefined
      } catch (err) {
        const reason = formatErrorReason(err)
        if (reason !== lastWarnReason) {
          lastWarnReason = reason
          logger?.warn?.('web-auth: failed to write event log %s: %s', filePath, reason)
        }
      }
    },
    query(query?: EventLogQuery): EventLogQueryResult {
      return readEventLog(filePath, query, { maxFileBytes: maxBytes, maxBackups })
    },
  }
}
