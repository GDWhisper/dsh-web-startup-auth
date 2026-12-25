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

import { randomBytes } from 'node:crypto'
import * as fs from 'node:fs'

/** Default maximum log size before rotation (5 MiB). */
export const DEFAULT_LOG_MAX_BYTES = 5 * 1024 * 1024

/** Default number of rotated backup files to retain (`.1`, `.2`). */
export const DEFAULT_LOG_MAX_BACKUPS = 2

/** Default interval between active log size checks (60 seconds). */
export const DEFAULT_LOG_CHECK_INTERVAL_MS = 60_000

const COPY_CHUNK_BYTES = 64 * 1024
const DEFAULT_MATCH_FDS: readonly number[] = [1, 2]
const SILENT_SKIP_REASONS = new Set(['ENOENT', 'not-a-file', 'inode-mismatch'])

export interface RotateActiveLogOptions {
  maxBytes?: number
  maxBackups?: number
  matchFds?: readonly number[]
}

export interface RotateActiveLogResult {
  rotated: boolean
  previousSize?: number
  reason?: string
}

export interface StartActiveLogRotationOptions extends RotateActiveLogOptions {
  intervalMs?: number
  logger?: {
    warn?: (...args: unknown[]) => void
  }
  onEvent?: (event: {
    level: 'info' | 'warn'
    event: 'log_rotated' | 'log_rotate_failed'
    message: string
    meta: Record<string, string | number>
  }) => void
}

function getErrorCode(err: unknown): string | undefined {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return err.code
  }
  return undefined
}

function formatError(err: unknown): string {
  return getErrorCode(err) ?? (err instanceof Error ? err.message : String(err))
}

function safeClose(fd: number | undefined): void {
  if (fd === undefined) return
  try {
    fs.closeSync(fd)
  } catch {
    // Ignore close errors during cleanup.
  }
}

function safeUnlink(filePath: string): void {
  try {
    fs.unlinkSync(filePath)
  } catch {
    // Ignore unlink errors during cleanup.
  }
}

function writeAllSync(fd: number, buffer: Buffer, length: number): void {
  let written = 0
  while (written < length) {
    written += fs.writeSync(fd, buffer, written, length - written)
  }
}

function shiftBackups(logFile: string, maxBackups: number): void {
  if (maxBackups <= 0) return
  try {
    fs.unlinkSync(`${logFile}.${maxBackups}`)
  } catch (err) {
    if (getErrorCode(err) !== 'ENOENT') throw err
  }
  for (let i = maxBackups; i >= 2; i -= 1) {
    try {
      fs.renameSync(`${logFile}.${i - 1}`, `${logFile}.${i}`)
    } catch (err) {
      if (getErrorCode(err) !== 'ENOENT') throw err
    }
  }
}

function copyTailToBackup(
  sourceFd: number,
  sourceSize: number,
  backupPath: string,
  maxBytes: number,
  beforeCommit?: () => void,
): void {
  const buf = Buffer.allocUnsafe(COPY_CHUNK_BYTES)
  let startOffset = Math.max(0, sourceSize - maxBytes)

  if (startOffset > 0) {
    const scanLen = Math.min(COPY_CHUNK_BYTES, sourceSize - startOffset)
    const bytesRead = fs.readSync(sourceFd, buf, 0, scanLen, startOffset)
    if (bytesRead > 0) {
      const nlIndex = buf.subarray(0, bytesRead).indexOf(0x0a)
      if (nlIndex !== -1 && startOffset + nlIndex + 1 < sourceSize) {
        startOffset += nlIndex + 1
      }
    }
  }

  const tmpPath = `${backupPath}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
  let tmpFd: number | undefined
  try {
    const tmpFlags =
      fs.constants.O_WRONLY |
      fs.constants.O_CREAT |
      fs.constants.O_EXCL |
      (fs.constants.O_NOFOLLOW ?? 0)
    tmpFd = fs.openSync(tmpPath, tmpFlags, 0o600)
    let offset = startOffset
    while (offset < sourceSize) {
      const toRead = Math.min(COPY_CHUNK_BYTES, sourceSize - offset)
      const bytesRead = fs.readSync(sourceFd, buf, 0, toRead, offset)
      if (bytesRead === 0) break
      writeAllSync(tmpFd, buf, bytesRead)
      offset += bytesRead
    }
    if (process.platform !== 'win32') {
      fs.fchmodSync(tmpFd, 0o600)
    }
    const fdToClose = tmpFd
    tmpFd = undefined
    fs.closeSync(fdToClose)
    beforeCommit?.()
    fs.renameSync(tmpPath, backupPath)
  } catch (err) {
    safeClose(tmpFd)
    tmpFd = undefined
    safeUnlink(tmpPath)
    throw err
  } finally {
    safeClose(tmpFd)
  }
}

function statMatchesActiveFd(fileStat: fs.Stats, fds: readonly number[]): boolean {
  for (const targetFd of fds) {
    try {
      const targetStat = fs.fstatSync(targetFd)
      if (targetStat.dev === fileStat.dev && targetStat.ino === fileStat.ino) {
        return true
      }
    } catch {
      // Descriptor may be closed or inaccessible.
    }
  }
  return false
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
export function rotateActiveLogFile(
  logFile: string,
  options: RotateActiveLogOptions = {},
): RotateActiveLogResult {
  const maxBytes = options.maxBytes ?? DEFAULT_LOG_MAX_BYTES
  const maxBackups = options.maxBackups ?? DEFAULT_LOG_MAX_BACKUPS
  const matchFds = options.matchFds ?? DEFAULT_MATCH_FDS

  if (!Number.isFinite(maxBytes) || maxBytes <= 0 || !Number.isInteger(maxBackups) || maxBackups < 0) {
    return { rotated: false, reason: 'invalid-options' }
  }

  let fd: number | undefined
  try {
    const preStat = fs.lstatSync(logFile)
    if (!preStat.isSymbolicLink() && !preStat.isFile()) {
      return { rotated: false, reason: 'not-a-file' }
    }
    const flags = fs.constants.O_RDWR | fs.constants.O_APPEND | (fs.constants.O_NOFOLLOW ?? 0)
    fd = fs.openSync(logFile, flags)
    const fileStat = fs.fstatSync(fd)

    if (!fileStat.isFile()) {
      return { rotated: false, reason: 'not-a-file' }
    }
    if (fileStat.size < maxBytes) {
      return { rotated: false }
    }
    if (matchFds.length > 0 && !statMatchesActiveFd(fileStat, matchFds)) {
      return { rotated: false, reason: 'inode-mismatch' }
    }

    if (maxBackups > 0) {
      copyTailToBackup(fd, fileStat.size, `${logFile}.1`, maxBytes, () => {
        shiftBackups(logFile, maxBackups)
      })
    }

    fs.ftruncateSync(fd, 0)
    const marker = `[dsh-web-startup-auth] rotated log at ${new Date().toISOString()} (previous size ${fileStat.size} bytes)\n`
    const markerBuf = Buffer.from(marker, 'utf8')
    writeAllSync(fd, markerBuf, markerBuf.length)
    return { rotated: true, previousSize: fileStat.size }
  } catch (err) {
    return { rotated: false, reason: formatError(err) }
  } finally {
    safeClose(fd)
  }
}

/**
 * Periodically check and rotate `logFile` while the server is running.
 * Returns an idempotent `stop()` function that clears the interval.
 */
export function startActiveLogRotation(
  logFile: string,
  options: StartActiveLogRotationOptions = {},
): () => void {
  const intervalMs =
    typeof options.intervalMs === 'number' && Number.isFinite(options.intervalMs) && options.intervalMs > 0
      ? options.intervalMs
      : DEFAULT_LOG_CHECK_INTERVAL_MS
  const logger = options.logger
  const onEvent = options.onEvent
  const emitEvent = (event: {
    level: 'info' | 'warn'
    event: 'log_rotated' | 'log_rotate_failed'
    message: string
    meta: Record<string, string | number>
  }): void => {
    try {
      onEvent?.(event)
    } catch {
      // Event logging must never break log rotation.
    }
  }
  const rotateOpts: RotateActiveLogOptions = {
    maxBytes: options.maxBytes,
    maxBackups: options.maxBackups,
    matchFds: options.matchFds,
  }

  let stopped = false
  let lastWarnedReason: string | undefined

  const tick = (): void => {
    if (stopped) return
    try {
      const result = rotateActiveLogFile(logFile, rotateOpts)
      if (result.rotated) {
        lastWarnedReason = undefined
        emitEvent({
          level: 'info',
          event: 'log_rotated',
          message: 'web-server.log 已轮转',
          meta: { previousSize: result.previousSize ?? 0 },
        })
      } else if (result.reason !== undefined && !SILENT_SKIP_REASONS.has(result.reason)) {
        if (result.reason !== lastWarnedReason) {
          lastWarnedReason = result.reason
          logger?.warn?.('web-auth: failed to rotate active log %s: %s', logFile, result.reason)
          emitEvent({
            level: 'warn',
            event: 'log_rotate_failed',
            message: 'web-server.log 轮转失败',
            meta: { reason: result.reason },
          })
        }
      } else {
        lastWarnedReason = undefined
      }
    } catch (err) {
      const reason = formatError(err)
      if (reason !== lastWarnedReason) {
        lastWarnedReason = reason
        logger?.warn?.('web-auth: failed to rotate active log %s: %s', logFile, err)
        emitEvent({
          level: 'warn',
          event: 'log_rotate_failed',
          message: 'web-server.log 轮转失败',
          meta: { reason },
        })
      }
    }
  }

  const timer = setInterval(tick, intervalMs)
  timer.unref()

  return () => {
    if (stopped) return
    stopped = true
    clearInterval(timer)
  }
}
