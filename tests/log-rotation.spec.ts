import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_LOG_CHECK_INTERVAL_MS,
  DEFAULT_LOG_MAX_BACKUPS,
  DEFAULT_LOG_MAX_BYTES,
  rotateActiveLogFile,
  startActiveLogRotation,
} from '../src/log-rotation.ts'

describe('log-rotation', () => {
  let dir: string
  const openFds: number[] = []

  const trackFd = (fd: number): number => {
    openFds.push(fd)
    return fd
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dsh-log-rotation-'))
  })

  afterEach(() => {
    while (openFds.length > 0) {
      const fd = openFds.pop()!
      try {
        closeSync(fd)
      } catch {
        // Already closed in test.
      }
    }
    rmSync(dir, { recursive: true, force: true })
    vi.useRealTimers()
  })

  it('exports the expected default constants', () => {
    expect(DEFAULT_LOG_MAX_BYTES).toBe(5 * 1024 * 1024)
    expect(DEFAULT_LOG_MAX_BACKUPS).toBe(2)
    expect(DEFAULT_LOG_CHECK_INTERVAL_MS).toBe(60_000)
  })

  it('does not rotate when file size is below maxBytes', () => {
    const logFile = join(dir, 'web-server.log')
    writeFileSync(logFile, 'hello\n', 'utf8')
    const fd = trackFd(openSync(logFile, 'a'))

    const result = rotateActiveLogFile(logFile, { maxBytes: 64, matchFds: [fd] })
    expect(result).toEqual({ rotated: false })
    expect(existsSync(`${logFile}.1`)).toBe(false)
    expect(readFileSync(logFile, 'utf8')).toBe('hello\n')
  })

  it('rotates, rolls backups, enforces maxBackups, preserves 0o600 mode, and writes marker', () => {
    const logFile = join(dir, 'web-server.log')
    writeFileSync(logFile, 'gen-1-payload\n'.repeat(10), 'utf8')
    const fd = trackFd(openSync(logFile, 'a'))
    const maxBytes = 64

    const first = rotateActiveLogFile(logFile, { maxBytes, maxBackups: 2, matchFds: [fd] })
    expect(first.rotated).toBe(true)
    expect(first.previousSize).toBeGreaterThanOrEqual(maxBytes)
    expect(existsSync(`${logFile}.1`)).toBe(true)
    expect(existsSync(`${logFile}.2`)).toBe(false)
    if (process.platform !== 'win32') {
      expect(statSync(`${logFile}.1`).mode & 0o777).toBe(0o600)
    }
    const marker1 = readFileSync(logFile, 'utf8')
    expect(marker1).toContain('[dsh-web-startup-auth] rotated log at ')
    expect(marker1).toContain(`(previous size ${first.previousSize} bytes)`)
    expect(statSync(logFile).size).toBe(Buffer.byteLength(marker1, 'utf8'))

    // Second rotation shifts .1 -> .2.
    writeSync(fd, 'gen-2-payload\n'.repeat(10))
    const backup1BeforeSecond = readFileSync(`${logFile}.1`, 'utf8')
    const second = rotateActiveLogFile(logFile, { maxBytes, maxBackups: 2, matchFds: [fd] })
    expect(second.rotated).toBe(true)
    expect(readFileSync(`${logFile}.2`, 'utf8')).toBe(backup1BeforeSecond)
    expect(readFileSync(`${logFile}.1`, 'utf8')).toContain('gen-2-payload')
    expect(statSync(logFile).size).toBe(Buffer.byteLength(readFileSync(logFile, 'utf8'), 'utf8'))

    // Third rotation drops oldest backup so .3 is never created.
    writeSync(fd, 'gen-3-payload\n'.repeat(10))
    const backup1BeforeThird = readFileSync(`${logFile}.1`, 'utf8')
    const third = rotateActiveLogFile(logFile, { maxBytes, maxBackups: 2, matchFds: [fd] })
    expect(third.rotated).toBe(true)
    expect(readFileSync(`${logFile}.2`, 'utf8')).toBe(backup1BeforeThird)
    expect(readFileSync(`${logFile}.1`, 'utf8')).toContain('gen-3-payload')
    expect(existsSync(`${logFile}.3`)).toBe(false)
    expect(statSync(logFile).size).toBe(Buffer.byteLength(readFileSync(logFile, 'utf8'), 'utf8'))
  })

  it('caps backup size at <= maxBytes and aligns to a full line when file is much larger than maxBytes', () => {
    const logFile = join(dir, 'web-server.log')
    const lines = Array.from({ length: 40 }, (_, i) => `line-${String(i).padStart(2, '0')}: 0123456789\n`)
    writeFileSync(logFile, lines.join(''), 'utf8')
    const fd = trackFd(openSync(logFile, 'a'))
    const totalSize = statSync(logFile).size
    const maxBytes = Math.floor(totalSize / 2.5)

    const result = rotateActiveLogFile(logFile, { maxBytes, maxBackups: 2, matchFds: [fd] })
    expect(result.rotated).toBe(true)
    expect(result.previousSize).toBe(totalSize)

    const backup = readFileSync(`${logFile}.1`)
    expect(backup.length).toBeLessThanOrEqual(maxBytes)
    const backupText = backup.toString('utf8')
    expect(backupText.startsWith('line-')).toBe(true)
    expect(backupText.endsWith(lines[lines.length - 1]!)).toBe(true)
  })

  it('skips rotation without truncating when inode does not match matchFds', () => {
    const logFile = join(dir, 'web-server.log')
    const otherFile = join(dir, 'other.log')
    const content = 'x'.repeat(200)
    writeFileSync(logFile, content, 'utf8')
    writeFileSync(otherFile, 'other', 'utf8')
    const otherFd = trackFd(openSync(otherFile, 'a'))

    const result = rotateActiveLogFile(logFile, { maxBytes: 64, matchFds: [otherFd] })
    expect(result).toEqual({ rotated: false, reason: 'inode-mismatch' })
    expect(readFileSync(logFile, 'utf8')).toBe(content)
    expect(existsSync(`${logFile}.1`)).toBe(false)
  })

  it('refuses to follow symlinks (O_NOFOLLOW)', () => {
    const target = join(dir, 'target.log')
    const link = join(dir, 'web-server.log')
    const content = 'secret-target-line\n'.repeat(10)
    writeFileSync(target, content, 'utf8')
    symlinkSync(target, link)
    const targetFd = trackFd(openSync(target, 'a'))

    const result = rotateActiveLogFile(link, { maxBytes: 32, matchFds: [targetFd] })
    expect(result.rotated).toBe(false)
    expect(result.reason).toBe('ELOOP')
    expect(readFileSync(target, 'utf8')).toBe(content)
    expect(existsSync(`${link}.1`)).toBe(false)
  })

  it('truncates directly without creating .1 when maxBackups is 0', () => {
    const logFile = join(dir, 'web-server.log')
    writeFileSync(logFile, 'discard-me\n'.repeat(10), 'utf8')
    const fd = trackFd(openSync(logFile, 'a'))

    const result = rotateActiveLogFile(logFile, { maxBytes: 32, maxBackups: 0, matchFds: [fd] })
    expect(result.rotated).toBe(true)
    expect(existsSync(`${logFile}.1`)).toBe(false)
    expect(readFileSync(logFile, 'utf8')).toContain('[dsh-web-startup-auth] rotated log at ')
  })

  it('writes at the start of the truncated file for an O_APPEND descriptor (no sparse hole)', () => {
    const logFile = join(dir, 'web-server.log')
    writeFileSync(logFile, 'initial-entry\n'.repeat(20), 'utf8')
    const appendFd = trackFd(openSync(logFile, 'a'))

    const result = rotateActiveLogFile(logFile, { maxBytes: 64, maxBackups: 1, matchFds: [appendFd] })
    expect(result.rotated).toBe(true)

    const marker = readFileSync(logFile, 'utf8')
    writeSync(appendFd, 'after-rotation-line\n')
    const raw = readFileSync(logFile)
    expect(raw.includes(0x00)).toBe(false)
    const expected = `${marker}after-rotation-line\n`
    expect(raw.toString('utf8')).toBe(expected)
    expect(statSync(logFile).size).toBe(Buffer.byteLength(expected, 'utf8'))
  })

  it('does not produce a 0-byte backup for a long single line ending in newline', () => {
    const logFile = join(dir, 'web-server.log')
    const maxBytes = 64
    const singleLine = `${'a'.repeat(120)}\n`
    writeFileSync(logFile, singleLine, 'utf8')
    const fd = trackFd(openSync(logFile, 'a'))

    const result = rotateActiveLogFile(logFile, { maxBytes, maxBackups: 1, matchFds: [fd] })
    expect(result.rotated).toBe(true)

    const backup = readFileSync(`${logFile}.1`)
    expect(backup.length).toBeGreaterThan(0)
    expect(backup.length).toBe(maxBytes)
    expect(backup.toString('utf8')).toBe(singleLine.slice(-maxBytes))
    const active = readFileSync(logFile, 'utf8')
    expect(statSync(logFile).size).toBe(Buffer.byteLength(active, 'utf8'))
  })

  it('keeps tail <= maxBytes when startOffset > 0 and first 64 KiB contains no newline', () => {
    const logFile = join(dir, 'web-server.log')
    const maxBytes = 80 * 1024
    const content = `prefix\n${'z'.repeat(100 * 1024)}`
    writeFileSync(logFile, content, 'utf8')
    const fd = trackFd(openSync(logFile, 'a'))

    const result = rotateActiveLogFile(logFile, { maxBytes, maxBackups: 1, matchFds: [fd] })
    expect(result.rotated).toBe(true)

    const backup = readFileSync(`${logFile}.1`)
    expect(backup.length).toBe(maxBytes)
    expect(backup.toString('utf8')).toBe('z'.repeat(maxBytes))
    const active = readFileSync(logFile, 'utf8')
    expect(statSync(logFile).size).toBe(Buffer.byteLength(active, 'utf8'))
  })

  it('returns explicit reasons for invalid-options, ENOENT, and not-a-file', () => {
    const missing = join(dir, 'missing.log')
    expect(rotateActiveLogFile(missing, { maxBytes: 0 })).toEqual({ rotated: false, reason: 'invalid-options' })
    expect(rotateActiveLogFile(missing, { maxBytes: -10 })).toEqual({ rotated: false, reason: 'invalid-options' })
    expect(rotateActiveLogFile(missing, { maxBytes: Number.NaN })).toEqual({ rotated: false, reason: 'invalid-options' })
    expect(rotateActiveLogFile(missing, { maxBackups: -1 })).toEqual({ rotated: false, reason: 'invalid-options' })
    expect(rotateActiveLogFile(missing, { maxBackups: 1.5 })).toEqual({ rotated: false, reason: 'invalid-options' })
    expect(rotateActiveLogFile(missing, { maxBytes: 64 })).toEqual({ rotated: false, reason: 'ENOENT' })

    const subDir = join(dir, 'a-directory')
    mkdirSync(subDir)
    expect(rotateActiveLogFile(subDir, { maxBytes: 64 })).toEqual({ rotated: false, reason: 'not-a-file' })
  })

  it('does not shift backups, overwrite .1, or truncate active log when backup write fails', () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return

    const logFile = join(dir, 'web-server.log')
    const initialContent = 'keep-active-log\n'.repeat(10)
    const existingBackup1 = 'existing-backup-1\n'
    writeFileSync(logFile, initialContent, 'utf8')
    writeFileSync(`${logFile}.1`, existingBackup1, 'utf8')
    const fd = trackFd(openSync(logFile, 'a'))

    chmodSync(dir, 0o555)
    try {
      const result = rotateActiveLogFile(logFile, { maxBytes: 64, maxBackups: 2, matchFds: [fd] })
      expect(result.rotated).toBe(false)
      expect(result.reason).toBe('EACCES')
    } finally {
      chmodSync(dir, 0o755)
    }

    expect(readFileSync(logFile, 'utf8')).toBe(initialContent)
    expect(readFileSync(`${logFile}.1`, 'utf8')).toBe(existingBackup1)
    expect(existsSync(`${logFile}.2`)).toBe(false)
  })

  it('triggers rotation on interval and stops cleanly when stop() is called', () => {
    vi.useFakeTimers()
    const logFile = join(dir, 'web-server.log')
    writeFileSync(logFile, 'tick-payload\n'.repeat(20), 'utf8')
    const fd = trackFd(openSync(logFile, 'a'))

    const stop = startActiveLogRotation(logFile, {
      maxBytes: 64,
      maxBackups: 1,
      intervalMs: 1_000,
      matchFds: [fd],
    })

    vi.advanceTimersByTime(1_000)
    expect(existsSync(`${logFile}.1`)).toBe(true)
    const afterFirstMarker = readFileSync(logFile, 'utf8')
    expect(afterFirstMarker).toContain('[dsh-web-startup-auth] rotated log at ')

    stop()
    stop() // Idempotent.

    writeSync(fd, 'post-stop-payload\n'.repeat(20))
    const sizeBefore = statSync(logFile).size
    vi.advanceTimersByTime(5_000)
    expect(statSync(logFile).size).toBe(sizeBefore)
  })

  it('throttles repeated warnings per reason, silences skip reasons, resets on recovery, and avoids format string injection', () => {
    vi.useFakeTimers()
    const logFile = join(dir, 'weird-%s-web.log')
    const warn = vi.fn()

    // 1) Invalid options warns once for repeated ticks.
    const stopInvalid = startActiveLogRotation(logFile, {
      maxBytes: -1,
      intervalMs: 1_000,
      logger: { warn },
    })
    vi.advanceTimersByTime(3_000)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenNthCalledWith(
      1,
      'web-auth: failed to rotate active log %s: %s',
      logFile,
      'invalid-options',
    )
    expect(warn.mock.calls[0]?.[0]).not.toContain(logFile)
    stopInvalid()

    // 2) ENOENT and inode-mismatch stay silent.
    warn.mockClear()
    const stopMissing = startActiveLogRotation(logFile, {
      maxBytes: 64,
      intervalMs: 1_000,
      logger: { warn },
    })
    vi.advanceTimersByTime(3_000)
    expect(warn).not.toHaveBeenCalled()
    stopMissing()

    writeFileSync(logFile, 'm'.repeat(120), 'utf8')
    const otherFile = join(dir, 'other.log')
    writeFileSync(otherFile, 'o', 'utf8')
    const otherFd = trackFd(openSync(otherFile, 'a'))
    const stopMismatch = startActiveLogRotation(logFile, {
      maxBytes: 64,
      intervalMs: 1_000,
      matchFds: [otherFd],
      logger: { warn },
    })
    vi.advanceTimersByTime(3_000)
    expect(warn).not.toHaveBeenCalled()
    stopMismatch()

    // 3) Reason change re-warns, recovery resets state so same reason warns again.
    warn.mockClear()
    const symlinkPath = join(dir, 'link.log')
    const targetPath = join(dir, 'target.log')
    writeFileSync(targetPath, 't'.repeat(120), 'utf8')
    symlinkSync(targetPath, symlinkPath)
    const targetFd = trackFd(openSync(targetPath, 'a'))
    const stopCycle = startActiveLogRotation(symlinkPath, {
      maxBytes: 64,
      intervalMs: 1_000,
      matchFds: [targetFd],
      logger: { warn },
    })
    vi.advanceTimersByTime(1_000) // ELOOP
    vi.advanceTimersByTime(1_000) // ELOOP (throttled)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenLastCalledWith('web-auth: failed to rotate active log %s: %s', symlinkPath, 'ELOOP')

    rmSync(symlinkPath)
    mkdirSync(symlinkPath) // not-a-file -> silent skip resets lastWarnedReason
    vi.advanceTimersByTime(1_000)
    expect(warn).toHaveBeenCalledTimes(1)

    rmSync(symlinkPath, { recursive: true, force: true })
    symlinkSync(targetPath, symlinkPath) // ELOOP again after reset
    vi.advanceTimersByTime(1_000)
    expect(warn).toHaveBeenCalledTimes(2)
    stopCycle()

    // 4) Changed failure reason re-warns immediately.
    warn.mockClear()
    const dynamicLog = join(dir, 'dyn.log')
    let useLink = true
    symlinkSync(targetPath, dynamicLog)
    const warnCycle = startActiveLogRotation(dynamicLog, {
      maxBytes: 64,
      intervalMs: 1_000,
      matchFds: [targetFd],
      logger: { warn },
    })
    vi.advanceTimersByTime(1_000)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenLastCalledWith('web-auth: failed to rotate active log %s: %s', dynamicLog, 'ELOOP')
    if (useLink && process.platform !== 'win32' && process.getuid?.() !== 0) {
      useLink = false
      rmSync(dynamicLog)
      writeFileSync(dynamicLog, 'p'.repeat(120), 'utf8')
      chmodSync(dynamicLog, 0o000)
      try {
        vi.advanceTimersByTime(1_000)
        expect(warn).toHaveBeenCalledTimes(2)
        expect(warn).toHaveBeenLastCalledWith('web-auth: failed to rotate active log %s: %s', dynamicLog, 'EACCES')
      } finally {
        chmodSync(dynamicLog, 0o600)
      }
    }
    warnCycle()
  })

  it('falls back to DEFAULT_LOG_CHECK_INTERVAL_MS when intervalMs is non-positive or non-finite', () => {
    vi.useFakeTimers()
    const logFile = join(dir, 'interval.log')
    writeFileSync(logFile, 'x'.repeat(200), 'utf8')
    const fd = trackFd(openSync(logFile, 'a'))

    const stop = startActiveLogRotation(logFile, {
      maxBytes: 64,
      maxBackups: 1,
      intervalMs: 0,
      matchFds: [fd],
    })

    vi.advanceTimersByTime(DEFAULT_LOG_CHECK_INTERVAL_MS - 1)
    expect(existsSync(`${logFile}.1`)).toBe(false)

    vi.advanceTimersByTime(1)
    expect(existsSync(`${logFile}.1`)).toBe(true)
    stop()
  })

  it('emits log_rotated and throttled log_rotate_failed events and ignores throwing onEvent callbacks', () => {
    vi.useFakeTimers()
    const logFile = join(dir, 'events.log')
    const events: Array<{ level: string; event: string; message: string; meta: Record<string, string | number> }> = []
    writeFileSync(logFile, 'e'.repeat(120), 'utf8')
    const fd = trackFd(openSync(logFile, 'a'))

    const stopRotated = startActiveLogRotation(logFile, {
      maxBytes: 64,
      maxBackups: 1,
      intervalMs: 1_000,
      matchFds: [fd],
      onEvent: (event) => {
        events.push(event)
        throw new Error('event sink boom')
      },
    })
    vi.advanceTimersByTime(1_000)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      level: 'info',
      event: 'log_rotated',
      message: 'web-server.log 已轮转',
      meta: { previousSize: 120 },
    })
    expect(existsSync(`${logFile}.1`)).toBe(true)
    stopRotated()

    const warn = vi.fn()
    const failedEvents: Array<{ level: string; event: string; message: string; meta: Record<string, string | number> }> = []
    const stopFailed = startActiveLogRotation(logFile, {
      maxBytes: -1,
      intervalMs: 1_000,
      logger: { warn },
      onEvent: (event) => {
        failedEvents.push(event)
        throw new Error('event sink boom')
      },
    })
    vi.advanceTimersByTime(3_000)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(failedEvents).toHaveLength(1)
    expect(failedEvents[0]).toMatchObject({
      level: 'warn',
      event: 'log_rotate_failed',
      message: 'web-server.log 轮转失败',
      meta: { reason: 'invalid-options' },
    })
    stopFailed()
  })
})
