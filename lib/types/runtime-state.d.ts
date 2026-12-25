/**
 * Runtime state persistence and process management for `dsh web`.
 *
 * Writes the running server's PID file (`web-server.pid`) and metadata JSON
 * (`web-server.json`) under `$DSH_HOME` (`~/.dsh` by default) so the
 * `dsh web status` and `dsh web stop` CLI commands can inspect and terminate
 * a backgrounded instance (including one restarted via `self-respawn`).
 */
/**
 * Env var set exclusively on a child spawned by `self-respawn` so it records
 * the active redirected log path in `web-server.json`.
 */
export declare const RESPAWN_ACTIVE_LOG_ENV = "DSH_WEB_ACTIVE_LOG_FILE";
/** Persisted metadata describing a running `dsh web` instance. */
export interface WebRuntimeMeta {
    pid: number;
    host?: string;
    port?: number;
    protocol?: string;
    startedAt: string;
    logFile?: string;
}
/** Snapshot returned by {@link readRuntimeState}. */
export interface RuntimeStateSnapshot {
    pid?: number;
    alive: boolean;
    stale: boolean;
    meta?: WebRuntimeMeta;
    pidFile: string;
    metaFile: string;
    logFile: string;
}
/** Status payload returned by {@link getRuntimeStatus}. */
export interface RuntimeStatus {
    running: boolean;
    stale: boolean;
    pid?: number;
    host?: string;
    port?: number;
    protocol?: string;
    startedAt?: string;
    logFile?: string;
    pidFile: string;
    metaFile: string;
}
/** Injectable dependencies for {@link getRuntimeStatus}. */
export interface RuntimeStatusDeps {
    env?: NodeJS.ProcessEnv;
    isAlive?: (pid: number) => boolean;
}
export type StopRuntimeReason = 'not_running' | 'stale_pid' | 'pid_mismatch' | 'timeout';
/** Injectable dependencies for {@link stopRuntimeProcess}. */
export interface StopRuntimeProcessDeps {
    env?: NodeJS.ProcessEnv;
    force?: boolean;
    timeoutMs?: number;
    killTimeoutMs?: number;
    pollIntervalMs?: number;
    isAlive?: (pid: number) => boolean;
    verifyPid?: (pid: number) => boolean;
    killFn?: (pid: number, signal: NodeJS.Signals | number) => void;
    sleep?: (ms: number) => Promise<void>;
}
/** Result returned by {@link stopRuntimeProcess}. */
export interface StopRuntimeProcessResult {
    ok: boolean;
    stopped: boolean;
    cleanedStale: boolean;
    pid?: number;
    forced?: boolean;
    reason?: StopRuntimeReason;
    message: string;
}
/**
 * Resolve the dsh runtime directory: `$DSH_HOME` when non-blank, else `~/.dsh`.
 * Matches `src/credential-store.ts` so custom deployments and tests stay isolated.
 */
export declare function resolveRuntimeDir(env?: NodeJS.ProcessEnv): string;
/** Resolve the PID file path (`DSH_WEB_PID_FILE` or `<runtimeDir>/web-server.pid`). */
export declare function resolvePidFile(env?: NodeJS.ProcessEnv): string;
/** Resolve the metadata JSON path (`DSH_WEB_META_FILE` or `<runtimeDir>/web-server.json`). */
export declare function resolveMetaFile(env?: NodeJS.ProcessEnv): string;
/** Resolve the respawn log path (`DSH_WEB_LOG_FILE` or `<runtimeDir>/web-server.log`). */
export declare function resolveLogFile(env?: NodeJS.ProcessEnv): string;
/** Read the active redirected log path injected by the respawn helper, if any. */
export declare function readActiveLogFile(env?: NodeJS.ProcessEnv): string | undefined;
/** Check whether a PID refers to an existing process (`EPERM` still counts as alive). */
export declare function isProcessAlive(pid: number): boolean;
/**
 * Check whether a NUL-delimited `/proc/<pid>/cmdline` string belongs to a `dsh`
 * process (a `dsh*` executable directly, or `node`/`node.exe`/`nodejs` running
 * a `dsh*` script or an entry under `/@deepseek-ai/dsh/` or `/deepseek-harness/`).
 */
export declare function matchesDshCmdline(raw: string): boolean;
/**
 * Best-effort check that a PID belongs to a `dsh` process.
 * Returns `false` for non-positive or non-integer PIDs. On Linux, inspects
 * `/proc/<pid>/cmdline` via {@link matchesDshCmdline}; when unreadable
 * (non-Linux, `ENOENT`, `EACCES`, etc.), returns `true` to avoid blocking
 * legitimate stops.
 */
export declare function isLikelyDshProcess(pid: number): boolean;
/**
 * Atomically write `web-server.json` and `web-server.pid` with owner-only
 * permissions. Writes `metaFile` first so metadata is already in place when
 * `pidFile` appears.
 */
export declare function writeRuntimeState(meta: WebRuntimeMeta, env?: NodeJS.ProcessEnv): void;
/** Remove PID and metadata files only when their recorded PID matches `ownerPid`. */
export declare function clearRuntimeStateIfOwner(ownerPid: number, env?: NodeJS.ProcessEnv): void;
/**
 * Read the persisted PID and metadata files and evaluate liveness.
 * Prefers the integer PID from `pidFile`, falling back to `meta.pid`.
 */
export declare function readRuntimeState(env?: NodeJS.ProcessEnv, isAlive?: (pid: number) => boolean): RuntimeStateSnapshot;
/** A live `dsh web` instance whose listener collides with a proposed bind. */
export interface RunningInstanceConflict {
    pid: number;
    host: string;
    port: number;
    protocol?: string;
    startedAt?: string;
}
/**
 * Resolve the `startedAt` value for a runtime-state write. A process-scoped
 * memo (on `globalThis`, surviving module re-imports) bridges the gap when
 * plugin reload disposes the old effect — and its cleanup deletes the state
 * files — before the new effect runs. A fresh timestamp is used for a new
 * process or another metadata path; a stale file is never trusted merely
 * because a recycled PID happens to match.
 * @param pid - owning process ID (normally `process.pid`).
 * @param env - environment selecting the runtime state files.
 * @returns ISO timestamp to persist.
 */
export declare function resolveRuntimeStartedAt(pid: number, env?: NodeJS.ProcessEnv): string;
/**
 * Find a live `dsh web` instance recorded in runtime state that would collide
 * with a proposed listener bind. Two listeners collide when they use the same
 * port and their addresses overlap (same host, `::` with anything, or
 * `0.0.0.0` with any IPv4 host). Entries without a recorded host/port, stale
 * PIDs, live PIDs that are not dsh processes (PID reuse), port 0
 * (OS-assigned), and this process's own record are ignored.
 * @param desired - the host and port the new instance would listen on.
 * @param env - environment selecting the runtime state files.
 * @param isAlive - PID liveness probe (injectable for tests).
 * @param verifyPid - PID-ownership probe (injectable for tests).
 * @returns the conflicting instance, or `undefined` when startup is safe.
 */
export declare function findRunningInstanceConflict(desired: {
    host: string;
    port: number;
}, env?: NodeJS.ProcessEnv, isAlive?: (pid: number) => boolean, verifyPid?: (pid: number) => boolean): RunningInstanceConflict | undefined;
/** Compute the structured runtime status for `dsh web status`. */
export declare function getRuntimeStatus(deps?: RuntimeStatusDeps): RuntimeStatus;
/** Format a {@link RuntimeStatus} as concise Chinese text for CLI output. */
export declare function formatRuntimeStatus(status: RuntimeStatus): string;
/**
 * Stop the running `dsh web` instance recorded in runtime state files.
 * Sends `SIGTERM`, polls until exit or `timeoutMs`, and optionally escalates
 * to `SIGKILL` when `force` is true.
 */
export declare function stopRuntimeProcess(deps?: StopRuntimeProcessDeps): Promise<StopRuntimeProcessResult>;
