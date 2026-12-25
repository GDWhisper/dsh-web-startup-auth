/**
 * Browser half of the plugin event log viewer (pure TS, no React).
 *
 * Wraps the protected `GET /api/remote/logs` endpoint and provides pure
 * formatting / filter helpers so every decision is directly unit-testable.
 */

export const EVENT_LOG_API_PATH = '/api/remote/logs'
export const EVENT_LOG_PAGE_SIZE = 100
export const MAX_EVENT_LOG_OFFSET = 5000

export type EventLogLevel = 'info' | 'warn' | 'error'
export type EventLogSource = 'auth' | 'policy' | 'service' | 'update' | 'rotation'
export type EventLogMeta = Record<string, string | number | boolean>

export interface EventLogEntry {
  ts: string
  level: EventLogLevel
  source: EventLogSource
  event: string
  message: string
  meta?: EventLogMeta
}

export interface EventLogRetention {
  maxFileBytes: number
  maxBackups: number
}

export interface EventLogQueryResult {
  items: EventLogEntry[]
  hasMore: boolean
  filePath: string
  retention: EventLogRetention
}

export type LevelFilter = 'all' | EventLogLevel
export type SourceFilter = 'all' | EventLogSource
export type TimeRangePreset = 'all' | '1h' | '24h' | '7d' | '30d' | 'custom'

export interface LogsFilterParams {
  level?: LevelFilter | EventLogLevel[]
  source?: SourceFilter | EventLogSource[]
  since?: string | number
  until?: string | number
  limit?: number
  offset?: number
}

export type TimeRangeResult =
  | { ok: true; sinceMs?: number; untilMs?: number }
  | { ok: false; error: string }

export interface MetaDisplayEntry {
  key: string
  label: string
  value: string
}

export interface SelectOption<T extends string> {
  value: T
  label: string
}

export const LEVEL_LABELS: Record<EventLogLevel, string> = {
  info: '信息',
  warn: '警告',
  error: '错误',
}

export const SOURCE_LABELS: Record<EventLogSource, string> = {
  auth: '认证',
  policy: '策略',
  service: '服务',
  update: '更新',
  rotation: '轮转',
}

export const LEVEL_OPTIONS: ReadonlyArray<SelectOption<LevelFilter>> = [
  { value: 'all', label: '全部级别' },
  { value: 'info', label: LEVEL_LABELS.info },
  { value: 'warn', label: LEVEL_LABELS.warn },
  { value: 'error', label: LEVEL_LABELS.error },
]

export const SOURCE_OPTIONS: ReadonlyArray<SelectOption<SourceFilter>> = [
  { value: 'all', label: '全部来源' },
  { value: 'auth', label: SOURCE_LABELS.auth },
  { value: 'policy', label: SOURCE_LABELS.policy },
  { value: 'service', label: SOURCE_LABELS.service },
  { value: 'update', label: SOURCE_LABELS.update },
  { value: 'rotation', label: SOURCE_LABELS.rotation },
]

export const TIME_RANGE_OPTIONS: ReadonlyArray<SelectOption<TimeRangePreset>> = [
  { value: 'all', label: '全部时间' },
  { value: '1h', label: '近 1 小时' },
  { value: '24h', label: '近 24 小时' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'custom', label: '自定义' },
]

const PRESET_DURATION_MS: Record<Exclude<TimeRangePreset, 'all' | 'custom'>, number> = {
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
}

export const META_KEY_LABELS: Record<string, string> = {
  ip: 'IP',
  username: '用户',
  oldUsername: '原用户',
  newUsername: '新用户',
  days: '天数',
  enabled: '状态',
  previousSize: '原大小',
  reason: '原因',
  bindHost: '绑定',
  tls: 'TLS',
  credentials: '凭据',
  fromVersion: '原版本',
  toVersion: '新版本',
  mode: '模式',
  logFile: '日志',
}

/**
 * Build a deterministic deduplication signature for a log entry.
 * Sorts `meta` keys so entries with the same metadata in different insertion
 * order collapse together while same-millisecond entries with different
 * metadata stay distinct.
 */
export function getEventLogEntrySignature(entry: EventLogEntry): string {
  let canonicalMeta = ''
  if (entry.meta !== undefined && typeof entry.meta === 'object') {
    const sortedKeys = Object.keys(entry.meta).sort()
    const pairs = sortedKeys.map((key) => [key, entry.meta![key]] as const)
    canonicalMeta = JSON.stringify(pairs)
  }
  return `${entry.ts}|${entry.level}|${entry.source}|${entry.event}|${entry.message}|${canonicalMeta}`
}

const VALID_LEVELS = new Set<string>(['info', 'warn', 'error'])
const VALID_SOURCES = new Set<string>(['auth', 'policy', 'service', 'update', 'rotation'])

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function formatDecimal(value: number, fractionDigits: number): string {
  return value.toFixed(fractionDigits).replace(/\.?0+$/, '')
}

function formatSizeBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return String(bytes)
  if (bytes < 1024) return `${Math.round(bytes)} bytes`
  if (bytes < 1024 * 1024) return `${formatDecimal(bytes / 1024, 1)} KB`
  return `${formatDecimal(bytes / (1024 * 1024), 2)} MB`
}

function formatRetentionSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${formatDecimal(bytes / (1024 * 1024), 1)} MiB`
  if (bytes >= 1024) return `${formatDecimal(bytes / 1024, 1)} KiB`
  return `${Math.round(bytes)} B`
}

function parseLocalDateTime(raw: string): number | undefined {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return undefined
  const parsed = new Date(trimmed).getTime()
  return Number.isNaN(parsed) ? Number.NaN : parsed
}

/**
 * Resolve a preset or `datetime-local` custom pair into epoch milliseconds.
 * `datetime-local` strings have no timezone suffix and are parsed as local time.
 */
export function resolveTimeRange(
  preset: TimeRangePreset,
  customSince: string,
  customUntil: string,
  nowMs = Date.now(),
): TimeRangeResult {
  if (preset === 'all') return { ok: true }
  if (preset !== 'custom') {
    const duration = PRESET_DURATION_MS[preset]
    return { ok: true, sinceMs: nowMs - duration }
  }
  const sinceMs = parseLocalDateTime(customSince)
  if (sinceMs !== undefined && Number.isNaN(sinceMs)) {
    return { ok: false, error: '开始时间格式无效' }
  }
  const untilMs = parseLocalDateTime(customUntil)
  if (untilMs !== undefined && Number.isNaN(untilMs)) {
    return { ok: false, error: '结束时间格式无效' }
  }
  if (sinceMs !== undefined && untilMs !== undefined && sinceMs > untilMs) {
    return { ok: false, error: '开始时间不能晚于结束时间' }
  }
  return {
    ok: true,
    ...(sinceMs !== undefined ? { sinceMs } : {}),
    ...(untilMs !== undefined ? { untilMs } : {}),
  }
}

function serializeFilterList(
  value: string | string[] | undefined,
  allowed: Set<string>,
): string | undefined {
  if (value === undefined) return undefined
  if (Array.isArray(value)) {
    const kept = value.filter((item) => allowed.has(item))
    return kept.length > 0 ? kept.join(',') : undefined
  }
  if (value === 'all' || !allowed.has(value)) return undefined
  return value
}

/** Build the `/api/remote/logs` request URL, omitting `all` and empty parameters. */
export function buildLogsQueryUrl(filter: LogsFilterParams = {}): string {
  const params = new URLSearchParams()
  const level = serializeFilterList(filter.level, VALID_LEVELS)
  if (level !== undefined) params.set('level', level)
  const source = serializeFilterList(filter.source, VALID_SOURCES)
  if (source !== undefined) params.set('source', source)

  if (typeof filter.since === 'number' && Number.isFinite(filter.since)) {
    params.set('since', String(filter.since))
  } else if (typeof filter.since === 'string' && filter.since.trim().length > 0) {
    params.set('since', filter.since.trim())
  }

  if (typeof filter.until === 'number' && Number.isFinite(filter.until)) {
    params.set('until', String(filter.until))
  } else if (typeof filter.until === 'string' && filter.until.trim().length > 0) {
    params.set('until', filter.until.trim())
  }

  if (typeof filter.limit === 'number' && Number.isFinite(filter.limit) && filter.limit > 0) {
    params.set('limit', String(Math.floor(filter.limit)))
  }
  if (typeof filter.offset === 'number' && Number.isFinite(filter.offset) && filter.offset >= 0) {
    params.set('offset', String(Math.floor(filter.offset)))
  }

  const query = params.toString()
  return query.length > 0 ? `${EVENT_LOG_API_PATH}?${query}` : EVENT_LOG_API_PATH
}

/** Format an ISO timestamp in local time as `MM-DD HH:mm:ss`; invalid strings pass through. */
export function formatLogTime(isoTs: string): string {
  const date = new Date(isoTs)
  if (Number.isNaN(date.getTime())) return isoTs
  const month = pad2(date.getMonth() + 1)
  const day = pad2(date.getDate())
  const hours = pad2(date.getHours())
  const minutes = pad2(date.getMinutes())
  const seconds = pad2(date.getSeconds())
  return `${month}-${day} ${hours}:${minutes}:${seconds}`
}

/** Map structured event metadata into compact localized chip descriptors. */
export function formatMetaEntries(meta?: EventLogMeta): MetaDisplayEntry[] {
  if (meta === undefined || typeof meta !== 'object') return []
  const result: MetaDisplayEntry[] = []
  for (const [key, raw] of Object.entries(meta)) {
    if (raw === undefined || raw === null) continue
    const label = META_KEY_LABELS[key] ?? key
    let value: string
    if (typeof raw === 'boolean') {
      value = raw ? '是' : '否'
    } else if (key === 'previousSize' && typeof raw === 'number') {
      value = formatSizeBytes(raw)
    } else {
      value = String(raw)
    }
    result.push({ key, label, value })
  }
  return result
}

/** Build a short retention summary such as `单文件 2 MiB，保留 2 份备份`. */
export function formatRetentionHint(retention?: EventLogRetention): string {
  if (retention === undefined) return ''
  if (!Number.isFinite(retention.maxFileBytes) || retention.maxFileBytes <= 0) return ''
  if (!Number.isFinite(retention.maxBackups) || retention.maxBackups < 0) return ''
  return `单文件 ${formatRetentionSize(retention.maxFileBytes)}，保留 ${Math.floor(retention.maxBackups)} 份备份`
}

export class LogsRequestError extends Error {
  readonly status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'LogsRequestError'
    this.status = status
  }
}

export interface LogsClientOptions {
  fetchImpl?: typeof fetch
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function sanitizeMeta(value: unknown): EventLogMeta | undefined {
  const row = asRecord(value)
  if (row === undefined) return undefined
  const out: EventLogMeta = {}
  let count = 0
  for (const [key, raw] of Object.entries(row)) {
    if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
      out[key] = raw
      count += 1
    }
  }
  return count > 0 ? out : undefined
}

function sanitizeEntry(value: unknown): EventLogEntry | undefined {
  const row = asRecord(value)
  if (row === undefined) return undefined
  if (typeof row.ts !== 'string' || typeof row.event !== 'string' || typeof row.message !== 'string') {
    return undefined
  }
  if (typeof row.level !== 'string' || !VALID_LEVELS.has(row.level)) return undefined
  if (typeof row.source !== 'string' || !VALID_SOURCES.has(row.source)) return undefined
  const meta = sanitizeMeta(row.meta)
  return {
    ts: row.ts,
    level: row.level as EventLogLevel,
    source: row.source as EventLogSource,
    event: row.event,
    message: row.message,
    ...(meta !== undefined ? { meta } : {}),
  }
}

function sanitizeQueryResult(value: unknown): EventLogQueryResult | undefined {
  const row = asRecord(value)
  if (row === undefined || !Array.isArray(row.items)) return undefined
  const items: EventLogEntry[] = []
  for (const rawItem of row.items) {
    const entry = sanitizeEntry(rawItem)
    if (entry !== undefined) items.push(entry)
  }
  const retentionRow = asRecord(row.retention)
  const retention: EventLogRetention = {
    maxFileBytes: typeof retentionRow?.maxFileBytes === 'number' ? retentionRow.maxFileBytes : 0,
    maxBackups: typeof retentionRow?.maxBackups === 'number' ? retentionRow.maxBackups : 0,
  }
  return {
    items,
    hasMore: row.hasMore === true,
    filePath: typeof row.filePath === 'string' ? row.filePath : '',
    retention,
  }
}

export class LogsClient {
  private readonly fetchImpl: typeof fetch

  constructor(options: LogsClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  }

  /** Fetch one page of structured plugin event logs. */
  async fetchLogs(filter: LogsFilterParams = {}, signal?: AbortSignal): Promise<EventLogQueryResult> {
    const url = buildLogsQueryUrl(filter)
    const response = await this.fetchImpl(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...(signal !== undefined ? { signal } : {}),
    })
    if (!response.ok) {
      let detail = ''
      if (typeof response.json === 'function') {
        try {
          const body = await response.json() as { error?: unknown }
          if (typeof body?.error === 'string' && body.error.trim().length > 0) {
            detail = body.error.trim()
          }
        } catch {
          // Non-JSON error body; keep the HTTP status alone.
        }
      }
      const message = detail.length > 0
        ? detail
        : typeof response.status === 'number'
          ? `HTTP ${response.status}`
          : '请求失败'
      throw new LogsRequestError(message, typeof response.status === 'number' ? response.status : undefined)
    }
    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new LogsRequestError('响应格式无效', typeof response.status === 'number' ? response.status : undefined)
    }
    const parsed = sanitizeQueryResult(payload)
    if (parsed === undefined) {
      throw new LogsRequestError('响应格式无效', typeof response.status === 'number' ? response.status : undefined)
    }
    return parsed
  }
}
