/**
 * Dual-mode remote restart controller for `dsh-web-startup-auth`.
 *
 * Modes:
 * - `self-respawn` (default): spawns a detached Node helper that waits for the
 *   current process PID to exit (plus a short port-release pause), then starts
 *   a replacement process with the same executable, execArgv, cwd, and args
 *   (ensuring `--no-open` is present before `--`).
 * - `exit`: asks the launcher (`appExit`) to exit with a configured exit code
 *   (default 75) so an external supervisor (systemd, launchd, Docker, wrapper
 *   script) restarts the server.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { WebStartupValues } from './startup.ts';
import { DEFAULT_LOG_MAX_BACKUPS, DEFAULT_LOG_MAX_BYTES } from './log-rotation.ts';
export { DEFAULT_LOG_MAX_BACKUPS, DEFAULT_LOG_MAX_BYTES };
/** Default exit code in `exit` (supervisor) mode (`EX_TEMPFAIL`). */
export declare const DEFAULT_RESTART_EXIT_CODE = 75;
/** How long the respawn helper waits for the parent PID to exit before aborting. */
export declare const RESPAWN_TIMEOUT_MS = 15000;
/** Route path for querying restart capability and state. */
export declare const RESTART_STATUS_PATH = "/api/remote/restart/status";
/** Route path for triggering a restart. */
export declare const RESTART_TRIGGER_PATH = "/api/remote/restart";
/** Route path for triggering a graceful stop. */
export declare const STOP_TRIGGER_PATH = "/api/remote/stop";
export type RestartMode = 'self-respawn' | 'exit';
export type RestartUnsupportedReason = 'missing_app_exit' | 'random_port' | 'invalid_exit_code';
export interface RestartConfig {
    mode: RestartMode;
    exitCode?: number;
    invalidExitCode: boolean;
}
export interface RestartStatus {
    supported: boolean;
    mode: RestartMode;
    exitCode?: number;
    reason?: RestartUnsupportedReason;
    restarting: boolean;
    stopping?: boolean;
    canStop?: boolean;
    bootId: string;
}
export interface RespawnHelperOptions {
    parentPid: number;
    execPath: string;
    execArgv: readonly string[];
    args: readonly string[];
    cwd: string;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
    logFile?: string;
}
export interface RespawnHelperHandle {
    exitedEarly(): boolean;
    cancel(): void;
    detach(): void;
}
export interface RestartControllerDeps {
    getAppExit: () => ((code: number) => void) | undefined;
    getWebStartup: () => WebStartupValues | undefined;
    getProtocol?: () => string | undefined;
    env?: NodeJS.ProcessEnv;
    argv?: readonly string[];
    execPath?: string;
    execArgv?: readonly string[];
    cwd?: string;
    pid?: number;
    bootId?: string;
    spawnHelper?: (opts: RespawnHelperOptions) => Promise<RespawnHelperHandle>;
    exitDelayMs?: number;
    exitFallbackMs?: number;
    logger?: {
        info?: (...args: unknown[]) => void;
        warn?: (...args: unknown[]) => void;
        error?: (...args: unknown[]) => void;
    };
    onEvent?: (event: {
        level: 'info' | 'error';
        event: string;
        message: string;
        meta?: Record<string, string | number | boolean>;
    }) => void;
    /**
     * Optional external operation lock. When it reports true (a DSH host
     * upgrade is in progress), restart and stop are refused so the upgrade
     * worker is the only process orchestrating the exit.
     */
    isBlocked?: () => boolean;
}
export interface RestartController {
    readonly bootId: string;
    getStatus(): RestartStatus;
    handleStatus(req: IncomingMessage, res: ServerResponse): void;
    handleRestart(req: IncomingMessage, res: ServerResponse): Promise<void>;
    handleStop(req: IncomingMessage, res: ServerResponse): Promise<void>;
    dispose(): void;
}
/**
 * Self-contained CommonJS script run via `node -e` by {@link spawnRespawnHelper}.
 *
 * Waits for `parentPid` to exit (polling every 100ms, treating `EPERM` as still
 * alive), pauses 150ms for the OS to release the listening socket, then spawns
 * the replacement process detached and exits 0. Aborts with exit code 1 if the
 * parent is still alive past `timeoutMs` so two servers never race on the port.
 * When `payload.logFile` is set, redirects the replacement process's stdout and
 * stderr into that file (append mode, 0o600) and passes `payload.activeLogEnvName`.
 */
export declare const RESPAWN_HELPER_SCRIPT: string;
/**
 * Resolve restart mode and supervisor exit code from environment variables.
 *
 * - `DSH_WEB_RESTART_MODE`: `'exit'` / `'supervisor'` -> `'exit'`;
 *   `'self'` / `'respawn'` / `'self-respawn'` -> `'self-respawn'`;
 *   empty/unset -> `'exit'` if `DSH_WEB_RESTART_EXIT_CODE` is non-empty, else
 *   `'self-respawn'`; unknown values fall back to `'self-respawn'`.
 * - `DSH_WEB_RESTART_EXIT_CODE`: defaults to {@link DEFAULT_RESTART_EXIT_CODE}.
 *   When non-empty in `exit` mode, must be digits in `0..255`.
 */
export declare function resolveRestartConfig(env?: NodeJS.ProcessEnv): RestartConfig;
/**
 * Copy CLI arguments and ensure `--no-open` appears before `--` so a restart
 * does not open another browser tab.
 */
export declare function buildRestartArgs(rawArgs: readonly string[]): string[];
/**
 * Spawn the detached helper process that performs a `self-respawn` restart.
 * Resolves with a control handle once the helper emits `'spawn'`; rejects on
 * spawn error. The child remains referenced until the caller either calls
 * `detach()` (handing off to `appExit`) or `cancel()`.
 */
export declare function spawnRespawnHelper(opts: RespawnHelperOptions): Promise<RespawnHelperHandle>;
/**
 * Validate `Sec-Fetch-Site` and `Origin` headers to block cross-origin CSRF
 * restart requests.
 */
export declare function isSameOriginRequest(req: IncomingMessage, publicUrl?: string, expectedProtocol?: string): boolean;
/**
 * Create a restart controller with injectable dependencies for tests.
 */
export declare function createRestartController(deps: RestartControllerDeps): RestartController;
