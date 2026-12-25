/**
 * Bounded log rotation for the respawned `web-server.log` file.
 *
 * Uses pure `node:fs` / `node:path` primitives with no external dependencies:
 * - {@link rotateActiveLogFile} rotates a file currently open for append by the
 *   running process using copy-tail + `ftruncate(0)` so existing `O_APPEND`
 *   stdout/stderr descriptors continue writing cleanly from byte 0.
 * - {@link startActiveLogRotation} polls periodically on an `unref()`'d timer
 *   with throttled failure warnings to avoid log self-amplification.
 */
/** Default maximum log size before rotation (5 MiB). */
export declare const DEFAULT_LOG_MAX_BYTES: number;
/** Default number of rotated backup files to retain (`.1`, `.2`). */
export declare const DEFAULT_LOG_MAX_BACKUPS = 2;
/** Default interval between active log size checks (60 seconds). */
export declare const DEFAULT_LOG_CHECK_INTERVAL_MS = 60000;
export interface RotateActiveLogOptions {
    maxBytes?: number;
    maxBackups?: number;
    matchFds?: readonly number[];
}
export interface RotateActiveLogResult {
    rotated: boolean;
    previousSize?: number;
    reason?: string;
}
export interface StartActiveLogRotationOptions extends RotateActiveLogOptions {
    intervalMs?: number;
    logger?: {
        warn?: (...args: unknown[]) => void;
    };
    onEvent?: (event: {
        level: 'info' | 'warn';
        event: 'log_rotated' | 'log_rotate_failed';
        message: string;
        meta: Record<string, string | number>;
    }) => void;
}
/**
 * Rotate the active log file in place if it meets or exceeds `maxBytes`.
 *
 * Uses `O_NOFOLLOW` to refuse symlinks and verifies that the target file's
 * `dev`/`ino` matches one of `matchFds` (default stdout/stderr `[1, 2]`)
 * before truncating.
 *
 * Tradeoffs:
 * - Bytes appended in the small window between `copyTailToBackup` and
 *   `ftruncateSync` are not included in `.1` (standard copytruncate window).
 * - `shiftBackups` runs before `renameSync(tmpPath, backupPath)`, so if the
 *   final rename fails, older backup slots will have already been shifted.
 */
export declare function rotateActiveLogFile(logFile: string, options?: RotateActiveLogOptions): RotateActiveLogResult;
/**
 * Periodically check and rotate `logFile` while the server is running.
 * Returns an idempotent `stop()` function that clears the interval.
 */
export declare function startActiveLogRotation(logFile: string, options?: StartActiveLogRotationOptions): () => void;
