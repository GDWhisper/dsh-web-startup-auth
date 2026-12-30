/**
 * Browser half of the plugin event log viewer (pure TS, no React).
 *
 * Wraps the protected `GET /api/remote/logs` endpoint and provides pure
 * formatting / filter helpers so every decision is directly unit-testable.
 */
import { type UiLocale } from './i18n.ts';
export declare const EVENT_LOG_API_PATH = "/api/remote/logs";
export declare const EVENT_LOG_PAGE_SIZE = 100;
export declare const MAX_EVENT_LOG_OFFSET = 5000;
export type EventLogLevel = 'info' | 'warn' | 'error';
export type EventLogSource = 'auth' | 'policy' | 'service' | 'update' | 'rotation';
export type EventLogMeta = Record<string, string | number | boolean>;
export interface EventLogEntry {
    ts: string;
    level: EventLogLevel;
    source: EventLogSource;
    event: string;
    message: string;
    meta?: EventLogMeta;
}
export interface EventLogRetention {
    maxFileBytes: number;
    maxBackups: number;
}
export interface EventLogQueryResult {
    items: EventLogEntry[];
    hasMore: boolean;
    filePath: string;
    retention: EventLogRetention;
}
export type LevelFilter = 'all' | EventLogLevel;
export type SourceFilter = 'all' | EventLogSource;
export type TimeRangePreset = 'all' | '1h' | '24h' | '7d' | '30d' | 'custom';
export interface LogsFilterParams {
    level?: LevelFilter | EventLogLevel[];
    source?: SourceFilter | EventLogSource[];
    since?: string | number;
    until?: string | number;
    limit?: number;
    offset?: number;
}
export type TimeRangeResult = {
    ok: true;
    sinceMs?: number;
    untilMs?: number;
} | {
    ok: false;
    error: string;
};
export interface MetaDisplayEntry {
    key: string;
    label: string;
    value: string;
}
export interface SelectOption<T extends string> {
    value: T;
    label: string;
}
export declare const LEVEL_LABELS: Record<EventLogLevel, string>;
export declare function getLevelLabel(level: EventLogLevel, locale?: UiLocale): string;
export declare const SOURCE_LABELS: Record<EventLogSource, string>;
export declare function getSourceLabel(source: EventLogSource, locale?: UiLocale): string;
export declare const LEVEL_OPTIONS: ReadonlyArray<SelectOption<LevelFilter>>;
export declare function getLevelOptions(locale?: UiLocale): ReadonlyArray<SelectOption<LevelFilter>>;
export declare const SOURCE_OPTIONS: ReadonlyArray<SelectOption<SourceFilter>>;
export declare function getSourceOptions(locale?: UiLocale): ReadonlyArray<SelectOption<SourceFilter>>;
export declare const TIME_RANGE_OPTIONS: ReadonlyArray<SelectOption<TimeRangePreset>>;
export declare function getTimeRangeOptions(locale?: UiLocale): ReadonlyArray<SelectOption<TimeRangePreset>>;
export declare const META_KEY_LABELS: Record<string, string>;
/**
 * Build a deterministic deduplication signature for a log entry.
 * Sorts `meta` keys so entries with the same metadata in different insertion
 * order collapse together while same-millisecond entries with different
 * metadata stay distinct.
 */
export declare function getEventLogEntrySignature(entry: EventLogEntry): string;
/**
 * Resolve a preset or `datetime-local` custom pair into epoch milliseconds.
 * `datetime-local` strings have no timezone suffix and are parsed as local time.
 */
export declare function resolveTimeRange(preset: TimeRangePreset, customSince: string, customUntil: string, nowMs?: number, locale?: UiLocale): TimeRangeResult;
/** Build the `/api/remote/logs` request URL, omitting `all` and empty parameters. */
export declare function buildLogsQueryUrl(filter?: LogsFilterParams): string;
/** Format an ISO timestamp in local time as `MM-DD HH:mm:ss`; invalid strings pass through. */
export declare function formatLogTime(isoTs: string): string;
/** Map structured event metadata into compact localized chip descriptors. */
export declare function formatMetaEntries(meta?: EventLogMeta, locale?: UiLocale): MetaDisplayEntry[];
/** Build a short retention summary such as `单文件 2 MiB，保留 2 份备份`. */
export declare function formatRetentionHint(retention?: EventLogRetention, locale?: UiLocale): string;
export declare class LogsRequestError extends Error {
    readonly status?: number;
    constructor(message: string, status?: number);
}
export interface LogsClientOptions {
    fetchImpl?: typeof fetch;
}
export declare class LogsClient {
    private readonly fetchImpl;
    constructor(options?: LogsClientOptions);
    /** Fetch one page of structured plugin event logs. */
    fetchLogs(filter?: LogsFilterParams, signal?: AbortSignal): Promise<EventLogQueryResult>;
}
