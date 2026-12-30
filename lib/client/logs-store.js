/**
 * Browser half of the plugin event log viewer (pure TS, no React).
 *
 * Wraps the protected `GET /api/remote/logs` endpoint and provides pure
 * formatting / filter helpers so every decision is directly unit-testable.
 */
import { localeFetchHeaders, t as translate } from "./i18n.js";
export const EVENT_LOG_API_PATH = '/api/remote/logs';
export const EVENT_LOG_PAGE_SIZE = 100;
export const MAX_EVENT_LOG_OFFSET = 5000;
export const LEVEL_LABELS = {
    info: '信息',
    warn: '警告',
    error: '错误',
};
export function getLevelLabel(level, locale) {
    return translate(`logs.level.${level}`, undefined, locale);
}
export const SOURCE_LABELS = {
    auth: '认证',
    policy: '策略',
    service: '服务',
    update: '更新',
    rotation: '轮转',
};
export function getSourceLabel(source, locale) {
    return translate(`logs.source.${source}`, undefined, locale);
}
export const LEVEL_OPTIONS = [
    { value: 'all', label: '全部级别' },
    { value: 'info', label: LEVEL_LABELS.info },
    { value: 'warn', label: LEVEL_LABELS.warn },
    { value: 'error', label: LEVEL_LABELS.error },
];
export function getLevelOptions(locale) {
    return [
        { value: 'all', label: translate('logs.level.all', undefined, locale) },
        { value: 'info', label: getLevelLabel('info', locale) },
        { value: 'warn', label: getLevelLabel('warn', locale) },
        { value: 'error', label: getLevelLabel('error', locale) },
    ];
}
export const SOURCE_OPTIONS = [
    { value: 'all', label: '全部来源' },
    { value: 'auth', label: SOURCE_LABELS.auth },
    { value: 'policy', label: SOURCE_LABELS.policy },
    { value: 'service', label: SOURCE_LABELS.service },
    { value: 'update', label: SOURCE_LABELS.update },
    { value: 'rotation', label: SOURCE_LABELS.rotation },
];
export function getSourceOptions(locale) {
    return [
        { value: 'all', label: translate('logs.source.all', undefined, locale) },
        { value: 'auth', label: getSourceLabel('auth', locale) },
        { value: 'policy', label: getSourceLabel('policy', locale) },
        { value: 'service', label: getSourceLabel('service', locale) },
        { value: 'update', label: getSourceLabel('update', locale) },
        { value: 'rotation', label: getSourceLabel('rotation', locale) },
    ];
}
export const TIME_RANGE_OPTIONS = [
    { value: 'all', label: '全部时间' },
    { value: '1h', label: '近 1 小时' },
    { value: '24h', label: '近 24 小时' },
    { value: '7d', label: '近 7 天' },
    { value: '30d', label: '近 30 天' },
    { value: 'custom', label: '自定义' },
];
export function getTimeRangeOptions(locale) {
    return [
        { value: 'all', label: translate('logs.range.all', undefined, locale) },
        { value: '1h', label: translate('logs.range.1h', undefined, locale) },
        { value: '24h', label: translate('logs.range.24h', undefined, locale) },
        { value: '7d', label: translate('logs.range.7d', undefined, locale) },
        { value: '30d', label: translate('logs.range.30d', undefined, locale) },
        { value: 'custom', label: translate('logs.range.custom', undefined, locale) },
    ];
}
const PRESET_DURATION_MS = {
    '1h': 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
};
export const META_KEY_LABELS = {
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
};
const META_LABEL_MESSAGE_KEYS = {
    username: 'logs.meta.username',
    oldUsername: 'logs.meta.oldUsername',
    newUsername: 'logs.meta.newUsername',
    days: 'logs.meta.days',
    enabled: 'logs.meta.enabled',
    previousSize: 'logs.meta.previousSize',
    reason: 'logs.meta.reason',
    bindHost: 'logs.meta.bindHost',
    credentials: 'logs.meta.credentials',
    fromVersion: 'logs.meta.fromVersion',
    toVersion: 'logs.meta.toVersion',
    mode: 'logs.meta.mode',
    logFile: 'logs.meta.logFile',
};
/**
 * Build a deterministic deduplication signature for a log entry.
 * Sorts `meta` keys so entries with the same metadata in different insertion
 * order collapse together while same-millisecond entries with different
 * metadata stay distinct.
 */
export function getEventLogEntrySignature(entry) {
    let canonicalMeta = '';
    if (entry.meta !== undefined && typeof entry.meta === 'object') {
        const sortedKeys = Object.keys(entry.meta).sort();
        const pairs = sortedKeys.map((key) => [key, entry.meta[key]]);
        canonicalMeta = JSON.stringify(pairs);
    }
    return `${entry.ts}|${entry.level}|${entry.source}|${entry.event}|${entry.message}|${canonicalMeta}`;
}
const VALID_LEVELS = new Set(['info', 'warn', 'error']);
const VALID_SOURCES = new Set(['auth', 'policy', 'service', 'update', 'rotation']);
function pad2(value) {
    return String(value).padStart(2, '0');
}
function formatDecimal(value, fractionDigits) {
    return value.toFixed(fractionDigits).replace(/\.?0+$/, '');
}
function formatSizeBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0)
        return String(bytes);
    if (bytes < 1024)
        return `${Math.round(bytes)} bytes`;
    if (bytes < 1024 * 1024)
        return `${formatDecimal(bytes / 1024, 1)} KB`;
    return `${formatDecimal(bytes / (1024 * 1024), 2)} MB`;
}
function formatRetentionSize(bytes) {
    if (bytes >= 1024 * 1024)
        return `${formatDecimal(bytes / (1024 * 1024), 1)} MiB`;
    if (bytes >= 1024)
        return `${formatDecimal(bytes / 1024, 1)} KiB`;
    return `${Math.round(bytes)} B`;
}
function parseLocalDateTime(raw) {
    const trimmed = raw.trim();
    if (trimmed.length === 0)
        return undefined;
    const parsed = new Date(trimmed).getTime();
    return Number.isNaN(parsed) ? Number.NaN : parsed;
}
/**
 * Resolve a preset or `datetime-local` custom pair into epoch milliseconds.
 * `datetime-local` strings have no timezone suffix and are parsed as local time.
 */
export function resolveTimeRange(preset, customSince, customUntil, nowMs = Date.now(), locale) {
    if (preset === 'all')
        return { ok: true };
    if (preset !== 'custom') {
        const duration = PRESET_DURATION_MS[preset];
        return { ok: true, sinceMs: nowMs - duration };
    }
    const sinceMs = parseLocalDateTime(customSince);
    if (sinceMs !== undefined && Number.isNaN(sinceMs)) {
        return { ok: false, error: translate('logs.errInvalidStart', undefined, locale) };
    }
    const untilMs = parseLocalDateTime(customUntil);
    if (untilMs !== undefined && Number.isNaN(untilMs)) {
        return { ok: false, error: translate('logs.errInvalidEnd', undefined, locale) };
    }
    if (sinceMs !== undefined && untilMs !== undefined && sinceMs > untilMs) {
        return { ok: false, error: translate('logs.errStartAfterEnd', undefined, locale) };
    }
    return {
        ok: true,
        ...(sinceMs !== undefined ? { sinceMs } : {}),
        ...(untilMs !== undefined ? { untilMs } : {}),
    };
}
function serializeFilterList(value, allowed) {
    if (value === undefined)
        return undefined;
    if (Array.isArray(value)) {
        const kept = value.filter((item) => allowed.has(item));
        return kept.length > 0 ? kept.join(',') : undefined;
    }
    if (value === 'all' || !allowed.has(value))
        return undefined;
    return value;
}
/** Build the `/api/remote/logs` request URL, omitting `all` and empty parameters. */
export function buildLogsQueryUrl(filter = {}) {
    const params = new URLSearchParams();
    const level = serializeFilterList(filter.level, VALID_LEVELS);
    if (level !== undefined)
        params.set('level', level);
    const source = serializeFilterList(filter.source, VALID_SOURCES);
    if (source !== undefined)
        params.set('source', source);
    if (typeof filter.since === 'number' && Number.isFinite(filter.since)) {
        params.set('since', String(filter.since));
    }
    else if (typeof filter.since === 'string' && filter.since.trim().length > 0) {
        params.set('since', filter.since.trim());
    }
    if (typeof filter.until === 'number' && Number.isFinite(filter.until)) {
        params.set('until', String(filter.until));
    }
    else if (typeof filter.until === 'string' && filter.until.trim().length > 0) {
        params.set('until', filter.until.trim());
    }
    if (typeof filter.limit === 'number' && Number.isFinite(filter.limit) && filter.limit > 0) {
        params.set('limit', String(Math.floor(filter.limit)));
    }
    if (typeof filter.offset === 'number' && Number.isFinite(filter.offset) && filter.offset >= 0) {
        params.set('offset', String(Math.floor(filter.offset)));
    }
    const query = params.toString();
    return query.length > 0 ? `${EVENT_LOG_API_PATH}?${query}` : EVENT_LOG_API_PATH;
}
/** Format an ISO timestamp in local time as `MM-DD HH:mm:ss`; invalid strings pass through. */
export function formatLogTime(isoTs) {
    const date = new Date(isoTs);
    if (Number.isNaN(date.getTime()))
        return isoTs;
    const month = pad2(date.getMonth() + 1);
    const day = pad2(date.getDate());
    const hours = pad2(date.getHours());
    const minutes = pad2(date.getMinutes());
    const seconds = pad2(date.getSeconds());
    return `${month}-${day} ${hours}:${minutes}:${seconds}`;
}
/** Map structured event metadata into compact localized chip descriptors. */
export function formatMetaEntries(meta, locale) {
    if (meta === undefined || typeof meta !== 'object')
        return [];
    const result = [];
    for (const [key, raw] of Object.entries(meta)) {
        if (raw === undefined || raw === null)
            continue;
        const labelKey = Object.prototype.hasOwnProperty.call(META_LABEL_MESSAGE_KEYS, key)
            ? META_LABEL_MESSAGE_KEYS[key]
            : undefined;
        const fallbackLabel = Object.prototype.hasOwnProperty.call(META_KEY_LABELS, key)
            ? META_KEY_LABELS[key]
            : key;
        const label = labelKey !== undefined ? translate(labelKey, undefined, locale) : (fallbackLabel ?? key);
        let value;
        if (typeof raw === 'boolean') {
            value = translate(raw ? 'logs.meta.boolTrue' : 'logs.meta.boolFalse', undefined, locale);
        }
        else if (key === 'previousSize' && typeof raw === 'number') {
            value = formatSizeBytes(raw);
        }
        else {
            value = String(raw);
        }
        result.push({ key, label, value });
    }
    return result;
}
/** Build a short retention summary such as `单文件 2 MiB，保留 2 份备份`. */
export function formatRetentionHint(retention, locale) {
    if (retention === undefined)
        return '';
    if (!Number.isFinite(retention.maxFileBytes) || retention.maxFileBytes <= 0)
        return '';
    if (!Number.isFinite(retention.maxBackups) || retention.maxBackups < 0)
        return '';
    return translate('logs.retentionHint', {
        size: formatRetentionSize(retention.maxFileBytes),
        backups: Math.floor(retention.maxBackups),
    }, locale);
}
export class LogsRequestError extends Error {
    status;
    constructor(message, status) {
        super(message);
        this.name = 'LogsRequestError';
        this.status = status;
    }
}
function asRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : undefined;
}
function sanitizeMeta(value) {
    const row = asRecord(value);
    if (row === undefined)
        return undefined;
    const out = {};
    let count = 0;
    for (const [key, raw] of Object.entries(row)) {
        if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
            out[key] = raw;
            count += 1;
        }
    }
    return count > 0 ? out : undefined;
}
function sanitizeEntry(value) {
    const row = asRecord(value);
    if (row === undefined)
        return undefined;
    if (typeof row.ts !== 'string' || typeof row.event !== 'string' || typeof row.message !== 'string') {
        return undefined;
    }
    if (typeof row.level !== 'string' || !VALID_LEVELS.has(row.level))
        return undefined;
    if (typeof row.source !== 'string' || !VALID_SOURCES.has(row.source))
        return undefined;
    const meta = sanitizeMeta(row.meta);
    return {
        ts: row.ts,
        level: row.level,
        source: row.source,
        event: row.event,
        message: row.message,
        ...(meta !== undefined ? { meta } : {}),
    };
}
function sanitizeQueryResult(value) {
    const row = asRecord(value);
    if (row === undefined || !Array.isArray(row.items))
        return undefined;
    const items = [];
    for (const rawItem of row.items) {
        const entry = sanitizeEntry(rawItem);
        if (entry !== undefined)
            items.push(entry);
    }
    const retentionRow = asRecord(row.retention);
    const retention = {
        maxFileBytes: typeof retentionRow?.maxFileBytes === 'number' ? retentionRow.maxFileBytes : 0,
        maxBackups: typeof retentionRow?.maxBackups === 'number' ? retentionRow.maxBackups : 0,
    };
    return {
        items,
        hasMore: row.hasMore === true,
        filePath: typeof row.filePath === 'string' ? row.filePath : '',
        retention,
    };
}
export class LogsClient {
    fetchImpl;
    constructor(options = {}) {
        this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    }
    /** Fetch one page of structured plugin event logs. */
    async fetchLogs(filter = {}, signal) {
        const url = buildLogsQueryUrl(filter);
        const response = await this.fetchImpl(url, {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: localeFetchHeaders(),
            ...(signal !== undefined ? { signal } : {}),
        });
        if (!response.ok) {
            let detail = '';
            if (typeof response.json === 'function') {
                try {
                    const body = await response.json();
                    if (typeof body?.error === 'string' && body.error.trim().length > 0) {
                        detail = body.error.trim();
                    }
                }
                catch {
                    // Non-JSON error body; keep the HTTP status alone.
                }
            }
            const message = detail.length > 0
                ? detail
                : typeof response.status === 'number'
                    ? `HTTP ${response.status}`
                    : translate('update.requestFailed');
            throw new LogsRequestError(message, typeof response.status === 'number' ? response.status : undefined);
        }
        let payload;
        try {
            payload = await response.json();
        }
        catch {
            throw new LogsRequestError(translate('update.invalidResponse'), typeof response.status === 'number' ? response.status : undefined);
        }
        const parsed = sanitizeQueryResult(payload);
        if (parsed === undefined) {
            throw new LogsRequestError(translate('update.invalidResponse'), typeof response.status === 'number' ? response.status : undefined);
        }
        return parsed;
    }
}
