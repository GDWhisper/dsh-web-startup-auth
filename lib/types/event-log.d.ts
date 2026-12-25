/**
 * Structured JSONL event log storage with bounded rotation and safe querying.
 *
 * Writes append-only UTF-8 JSON lines to `$DSH_HOME/web-auth-events.jsonl`
 * (or `DSH_WEB_EVENT_LOG_FILE`), rotates backups (`.1` .. `.N`) within a fixed
 * byte budget, refuses symlinks, sanitizes sensitive keys and long strings, and
 * never throws from `record()` so logging failures cannot break auth or control
 * plane operations.
 */
export declare const EVENT_LOG_PATH = "/api/remote/logs";
export declare const EVENT_LOG_ENV = "DSH_WEB_EVENT_LOG_FILE";
export declare const DEFAULT_EVENT_LOG_MAX_BYTES: number;
export declare const DEFAULT_EVENT_LOG_MAX_BACKUPS = 2;
export declare const DEFAULT_EVENT_LOG_LIMIT = 100;
export declare const MAX_EVENT_LOG_LIMIT = 500;
export declare const MAX_EVENT_LOG_OFFSET = 5000;
export declare const EVENT_LOG_LEVELS: readonly ["info", "warn", "error"];
export declare const EVENT_LOG_SOURCES: readonly ["auth", "policy", "service", "update", "rotation"];
export type EventLogLevel = (typeof EVENT_LOG_LEVELS)[number];
export type EventLogSource = (typeof EVENT_LOG_SOURCES)[number];
export type EventLogMeta = Record<string, string | number | boolean>;
export interface EventLogEntry {
    ts: string;
    level: EventLogLevel;
    source: EventLogSource;
    event: string;
    message: string;
    meta?: EventLogMeta;
}
export interface EventLogInput {
    level: EventLogLevel;
    source: EventLogSource;
    event: string;
    message: string;
    meta?: EventLogMeta;
    ts?: string;
}
export interface EventLogQuery {
    levels?: readonly EventLogLevel[];
    sources?: readonly EventLogSource[];
    sinceMs?: number;
    untilMs?: number;
    limit?: number;
    offset?: number;
}
export interface EventLogQueryResult {
    items: EventLogEntry[];
    hasMore: boolean;
    filePath: string;
    retention: {
        maxFileBytes: number;
        maxBackups: number;
    };
}
export interface EventLogLogger {
    warn?: (...args: unknown[]) => void;
}
export interface EventLogWriterOptions {
    filePath?: string;
    maxBytes?: number;
    maxBackups?: number;
    logger?: EventLogLogger;
}
export interface EventLogWriter {
    readonly filePath: string;
    record(input: EventLogInput): void;
    query(query?: EventLogQuery): EventLogQueryResult;
}
/** Resolve the event log JSONL file path (`DSH_WEB_EVENT_LOG_FILE` or `<runtimeDir>/web-auth-events.jsonl`). */
export declare function resolveEventLogFile(env?: NodeJS.ProcessEnv): string;
/**
 * Read structured event log entries newest-first across the active file and
 * rotated backups (`.1` .. `.maxBackups`). Safely skips missing files,
 * symlinks, non-regular files, and corrupt lines.
 */
export declare function readEventLog(filePath: string, query?: EventLogQuery, retention?: {
    maxFileBytes: number;
    maxBackups: number;
}): EventLogQueryResult;
/** Create a bounded, non-throwing JSONL event log writer. */
export declare function createEventLogWriter(options?: EventLogWriterOptions): EventLogWriter;
