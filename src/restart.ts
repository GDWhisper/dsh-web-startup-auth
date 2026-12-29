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

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { WebStartupValues } from './startup.ts'
import { RESPAWN_ACTIVE_LOG_ENV, resolveLogFile } from './runtime-state.ts'
import { DEFAULT_LOG_MAX_BACKUPS, DEFAULT_LOG_MAX_BYTES } from './log-rotation.ts'

export { DEFAULT_LOG_MAX_BACKUPS, DEFAULT_LOG_MAX_BYTES }

/** Default exit code in `exit` (supervisor) mode (`EX_TEMPFAIL`). */
export const DEFAULT_RESTART_EXIT_CODE = 75

/** How long the respawn helper waits for the parent PID to exit before aborting. */
export const RESPAWN_TIMEOUT_MS = 15_000

/** Delay between finishing the HTTP 202 response and invoking `appExit`. */
const EXIT_DELAY_MS = 100

/** Fallback delay to invoke `appExit` if response `finish`/`close` never fires. */
const EXIT_FALLBACK_MS = 1_000

/** Route path for querying restart capability and state. */
export const RESTART_STATUS_PATH = '/api/remote/restart/status'

/** Route path for triggering a restart. */
export const RESTART_TRIGGER_PATH = '/api/remote/restart'

/** Route path for triggering a graceful stop. */
export const STOP_TRIGGER_PATH = '/api/remote/stop'

export type RestartMode = 'self-respawn' | 'exit'

export type RestartUnsupportedReason =
  | 'missing_app_exit'
  | 'random_port'
  | 'invalid_exit_code'

export interface RestartConfig {
  mode: RestartMode
  exitCode?: number
  invalidExitCode: boolean
}

export interface RestartStatus {
  supported: boolean
  mode: RestartMode
  exitCode?: number
  reason?: RestartUnsupportedReason
  restarting: boolean
  stopping?: boolean
  canStop?: boolean
  bootId: string
}

export interface RespawnHelperOptions {
  parentPid: number
  execPath: string
  execArgv: readonly string[]
  args: readonly string[]
  cwd: string
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
  logFile?: string
}

export interface RespawnHelperHandle {
  exitedEarly(): boolean
  cancel(): void
  detach(): void
}

export interface RestartControllerDeps {
  getAppExit: () => ((code: number) => void) | undefined
  getWebStartup: () => WebStartupValues | undefined
  getProtocol?: () => string | undefined
  env?: NodeJS.ProcessEnv
  argv?: readonly string[]
  execPath?: string
  execArgv?: readonly string[]
  cwd?: string
  pid?: number
  bootId?: string
  spawnHelper?: (opts: RespawnHelperOptions) => Promise<RespawnHelperHandle>
  exitDelayMs?: number
  exitFallbackMs?: number
  logger?: {
    info?: (...args: unknown[]) => void
    warn?: (...args: unknown[]) => void
    error?: (...args: unknown[]) => void
  }
  onEvent?: (event: {
    level: 'info' | 'error'
    event: string
    message: string
    meta?: Record<string, string | number | boolean>
  }) => void
  /**
   * Optional external operation lock. When it reports true (a DSH host
   * upgrade is in progress), restart and stop are refused so the upgrade
   * worker is the only process orchestrating the exit.
   */
  isBlocked?: () => boolean
}

export interface RestartController {
  readonly bootId: string
  getStatus(): RestartStatus
  handleStatus(req: IncomingMessage, res: ServerResponse): void
  handleRestart(req: IncomingMessage, res: ServerResponse): Promise<void>
  handleStop(req: IncomingMessage, res: ServerResponse): Promise<void>
  dispose(): void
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
export const RESPAWN_HELPER_SCRIPT = `
'use strict';
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const payload = JSON.parse(process.argv[1] || '{}');
const parentPid = payload.parentPid;
if (!Number.isInteger(parentPid) || parentPid <= 0) process.exit(1);
const timeoutMs = typeof payload.timeoutMs === 'number' ? payload.timeoutMs : 15000;
const deadline = Date.now() + timeoutMs;

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

function shiftBackups(logFile, maxBackups) {
  if (maxBackups <= 0) return;
  try {
    fs.unlinkSync(logFile + '.' + maxBackups);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  for (let i = maxBackups; i >= 2; i -= 1) {
    try {
      fs.renameSync(logFile + '.' + (i - 1), logFile + '.' + i);
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }
}

function rotateBeforeOpen(logFile, maxLogBytes, maxLogBackups) {
  try {
    const limit = typeof maxLogBytes === 'number' && Number.isFinite(maxLogBytes) && maxLogBytes > 0 ? maxLogBytes : 5 * 1024 * 1024;
    const backups = Number.isInteger(maxLogBackups) && maxLogBackups >= 0 ? maxLogBackups : 2;
    const stat = fs.lstatSync(logFile);
    if (!stat.isFile() || stat.size < limit) return;
    if (backups === 0) {
      fs.unlinkSync(logFile);
      return;
    }
    const backupPath = logFile + '.1';
    const chunkSize = 64 * 1024;
    const buf = Buffer.allocUnsafe(chunkSize);
    const tmpPath = backupPath + '.tmp-' + process.pid + '-' + crypto.randomBytes(6).toString('hex');
    let srcFd;
    let tmpFd;
    try {
      const srcFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
      srcFd = fs.openSync(logFile, srcFlags);
      const srcStat = fs.fstatSync(srcFd);
      if (!srcStat.isFile() || srcStat.size < limit) return;
      const sourceSize = srcStat.size;
      let startOffset = Math.max(0, sourceSize - limit);
      if (startOffset > 0) {
        const scanLen = Math.min(chunkSize, sourceSize - startOffset);
        const scanned = fs.readSync(srcFd, buf, 0, scanLen, startOffset);
        if (scanned > 0) {
          const nlIndex = buf.subarray(0, scanned).indexOf(0x0a);
          if (nlIndex !== -1 && startOffset + nlIndex + 1 < sourceSize) {
            startOffset += nlIndex + 1;
          }
        }
      }
      const tmpFlags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0);
      tmpFd = fs.openSync(tmpPath, tmpFlags, 0o600);
      let offset = startOffset;
      while (offset < sourceSize) {
        const toRead = Math.min(chunkSize, sourceSize - offset);
        const readBytes = fs.readSync(srcFd, buf, 0, toRead, offset);
        if (readBytes === 0) break;
        let written = 0;
        while (written < readBytes) {
          written += fs.writeSync(tmpFd, buf, written, readBytes - written);
        }
        offset += readBytes;
      }
      if (process.platform !== 'win32') {
        fs.fchmodSync(tmpFd, 0o600);
      }
      const fdToClose = tmpFd;
      tmpFd = undefined;
      fs.closeSync(fdToClose);
      shiftBackups(logFile, backups);
      fs.renameSync(tmpPath, backupPath);
      const srcToClose = srcFd;
      srcFd = undefined;
      fs.closeSync(srcToClose);
      fs.unlinkSync(logFile);
    } catch {
      if (tmpFd !== undefined) {
        try { fs.closeSync(tmpFd); } catch {}
        tmpFd = undefined;
      }
      try { fs.unlinkSync(tmpPath); } catch {}
    } finally {
      if (tmpFd !== undefined) {
        try { fs.closeSync(tmpFd); } catch {}
      }
      if (srcFd !== undefined) {
        try { fs.closeSync(srcFd); } catch {}
      }
    }
  } catch {}
}

function launch() {
  const logFile = typeof payload.logFile === 'string' && payload.logFile.trim() !== '' ? payload.logFile.trim() : '';
  const activeLogEnvName = typeof payload.activeLogEnvName === 'string' && payload.activeLogEnvName.trim() !== '' ? payload.activeLogEnvName.trim() : '';
  let logFd;
  let logRedirected = false;
  let stdio = 'ignore';
  let childEnv = process.env;
  if (logFile) {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
      rotateBeforeOpen(logFile, payload.maxLogBytes, payload.maxLogBackups);
      logFd = fs.openSync(logFile, 'a', 0o600);
      fs.writeSync(logFd, '\\n[dsh-web-startup-auth] respawning at ' + new Date().toISOString() + ' (previous pid ' + parentPid + ')\\n');
      stdio = ['ignore', logFd, logFd];
      logRedirected = true;
      if (activeLogEnvName) {
        childEnv = { ...process.env, [activeLogEnvName]: logFile };
      }
    } catch {
      if (logFd !== undefined) {
        try { fs.closeSync(logFd); } catch {}
        logFd = undefined;
      }
      logRedirected = false;
      stdio = 'ignore';
      childEnv = process.env;
    }
  }
  if (!logRedirected && activeLogEnvName && process.env[activeLogEnvName] !== undefined) {
    const cleaned = Object.assign({}, process.env);
    delete cleaned[activeLogEnvName];
    childEnv = cleaned;
  }
  const closeLogFd = () => {
    if (logFd !== undefined) {
      const fd = logFd;
      logFd = undefined;
      try { fs.closeSync(fd); } catch {}
    }
  };
  let child;
  try {
    child = spawn(
      payload.execPath,
      [...(payload.execArgv || []), ...(payload.args || [])],
      {
        cwd: payload.cwd,
        env: childEnv,
        detached: true,
        stdio,
        windowsHide: true,
      },
    );
  } catch {
    closeLogFd();
    process.exit(1);
  }
  closeLogFd();
  child.on('error', () => {
    closeLogFd();
    process.exit(1);
  });
  child.once('spawn', () => {
    closeLogFd();
    child.unref();
    process.exit(0);
  });
}

function poll() {
  if (!isAlive(parentPid)) {
    setTimeout(launch, 150);
    return;
  }
  if (Date.now() >= deadline) {
    process.exit(1);
    return;
  }
  setTimeout(poll, 100);
}

poll();
`.trim()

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
export function resolveRestartConfig(env: NodeJS.ProcessEnv = process.env): RestartConfig {
  const rawMode = (env.DSH_WEB_RESTART_MODE ?? '').trim().toLowerCase()
  const rawExitCode = (env.DSH_WEB_RESTART_EXIT_CODE ?? '').trim()

  let mode: RestartMode
  if (rawMode === 'exit' || rawMode === 'supervisor') {
    mode = 'exit'
  } else if (rawMode === 'self' || rawMode === 'respawn' || rawMode === 'self-respawn') {
    mode = 'self-respawn'
  } else if (rawMode === '') {
    mode = rawExitCode !== '' ? 'exit' : 'self-respawn'
  } else {
    mode = 'self-respawn'
  }

  if (mode === 'self-respawn') {
    return { mode, invalidExitCode: false }
  }

  if (rawExitCode === '') {
    return { mode, exitCode: DEFAULT_RESTART_EXIT_CODE, invalidExitCode: false }
  }

  if (!/^\d+$/.test(rawExitCode)) {
    return { mode, invalidExitCode: true }
  }

  const parsed = Number(rawExitCode)
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 255) {
    return { mode, invalidExitCode: true }
  }

  return { mode, exitCode: parsed, invalidExitCode: false }
}

/**
 * Copy CLI arguments and ensure `--no-open` appears before `--` so a restart
 * does not open another browser tab.
 */
export function buildRestartArgs(rawArgs: readonly string[]): string[] {
  const args = [...rawArgs]
  const dashDashIndex = args.indexOf('--')
  const searchEnd = dashDashIndex === -1 ? args.length : dashDashIndex
  if (args.slice(0, searchEnd).includes('--no-open')) {
    return args
  }
  if (dashDashIndex === -1) {
    args.push('--no-open')
  } else {
    args.splice(dashDashIndex, 0, '--no-open')
  }
  return args
}

/**
 * Spawn the detached helper process that performs a `self-respawn` restart.
 * Resolves with a control handle once the helper emits `'spawn'`; rejects on
 * spawn error. The child remains referenced until the caller either calls
 * `detach()` (handing off to `appExit`) or `cancel()`.
 */
export function spawnRespawnHelper(opts: RespawnHelperOptions): Promise<RespawnHelperHandle> {
  const payload = {
    parentPid: opts.parentPid,
    execPath: opts.execPath,
    execArgv: [...opts.execArgv],
    args: [...opts.args],
    cwd: opts.cwd,
    timeoutMs: opts.timeoutMs ?? RESPAWN_TIMEOUT_MS,
    ...(opts.logFile !== undefined ? { logFile: opts.logFile } : {}),
    activeLogEnvName: RESPAWN_ACTIVE_LOG_ENV,
    maxLogBytes: DEFAULT_LOG_MAX_BYTES,
    maxLogBackups: DEFAULT_LOG_MAX_BACKUPS,
  }
  return new Promise((resolve, reject) => {
    let settled = false
    let exited = false
    let killed = false
    const settle = (value?: RespawnHelperHandle, err?: Error) => {
      if (settled) return
      settled = true
      if (err !== undefined) reject(err)
      else resolve(value!)
    }
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(opts.execPath, ['-e', RESPAWN_HELPER_SCRIPT, JSON.stringify(payload)], {
        cwd: opts.cwd,
        env: opts.env ?? process.env,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
    } catch (error) {
      settle(undefined, error instanceof Error ? error : new Error(String(error)))
      return
    }
    const handle: RespawnHelperHandle = {
      exitedEarly: () => exited,
      cancel: () => {
        if (exited || killed) return
        killed = true
        try {
          child.kill()
        } catch {
          // Helper may have already exited (e.g. ESRCH).
        }
        try {
          child.unref()
        } catch {
          // Ignore if already unref'd or destroyed.
        }
      },
      detach: () => {
        try {
          child.unref()
        } catch {
          // Ignore if already unref'd or destroyed.
        }
      },
    }
    child.on('error', (error) => {
      exited = true
      settle(undefined, error instanceof Error ? error : new Error(String(error)))
    })
    child.once('exit', () => {
      exited = true
    })
    child.once('spawn', () => {
      settle(handle)
    })
  })
}

/**
 * Validate `Sec-Fetch-Site` and `Origin` headers to block cross-origin CSRF
 * restart requests.
 */
export function isSameOriginRequest(
  req: IncomingMessage,
  publicUrl?: string,
  expectedProtocol?: string,
): boolean {
  const secFetchSite = req.headers['sec-fetch-site']
  if (secFetchSite !== undefined) {
    if (typeof secFetchSite !== 'string') return false
    const normalized = secFetchSite.trim().toLowerCase()
    if (normalized !== 'same-origin' && normalized !== 'none') return false
  }

  const origin = req.headers.origin
  if (origin === undefined) return true
  if (typeof origin !== 'string') return false

  let parsedOrigin: URL
  try {
    parsedOrigin = new URL(origin)
  } catch {
    return false
  }

  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false
  }

  if (expectedProtocol === 'https:' && parsedOrigin.protocol !== 'https:') {
    return false
  }

  const hostHeader = req.headers.host
  if (typeof hostHeader === 'string' && hostHeader.trim() !== '') {
    const trimmedHost = hostHeader.trim()
    try {
      const parsedHost = new URL(`${parsedOrigin.protocol}//${trimmedHost}`)
      if (
        parsedHost.username === '' &&
        parsedHost.password === '' &&
        parsedHost.pathname === '/' &&
        parsedHost.search === '' &&
        parsedHost.hash === '' &&
        parsedHost.host === parsedOrigin.host
      ) {
        return true
      }
    } catch {
      return false
    }
  }

  if (publicUrl !== undefined && publicUrl.trim() !== '') {
    try {
      const parsedPublicUrl = new URL(publicUrl)
      if (
        parsedOrigin.protocol === parsedPublicUrl.protocol &&
        parsedOrigin.host === parsedPublicUrl.host
      ) {
        return true
      }
    } catch {
      return false
    }
  }

  return false
}

function sendJson(res: ServerResponse, status: number, data: Record<string, unknown>): void {
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(data))
}

function isJsonContentType(header: string | string[] | undefined): boolean {
  if (typeof header !== 'string') return false
  const mediaType = header.trim().toLowerCase().split(';', 1)[0]?.trim() ?? ''
  return mediaType === 'application/json'
}

/**
 * Create a restart controller with injectable dependencies for tests.
 */
export function createRestartController(deps: RestartControllerDeps): RestartController {
  const env = deps.env ?? process.env
  const config = resolveRestartConfig(env)
  const bootId = deps.bootId ?? randomUUID()
  const spawnHelper = deps.spawnHelper ?? spawnRespawnHelper
  const exitDelayMs = deps.exitDelayMs ?? EXIT_DELAY_MS
  const exitFallbackMs = deps.exitFallbackMs ?? EXIT_FALLBACK_MS

  let restarting = false
  let stopping = false
  let disposed = false
  let activeHelper: RespawnHelperHandle | undefined
  let delayTimer: ReturnType<typeof setTimeout> | undefined
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined
  let activeRes: ServerResponse | undefined
  let activeOnResponseDone: (() => void) | undefined

  const logInfo = (message: string): void => {
    if (typeof deps.logger?.info === 'function') {
      deps.logger.info(message)
    } else {
      console.info(message)
    }
  }

  const logError = (message: string, error?: unknown): void => {
    if (typeof deps.logger?.error === 'function') {
      if (error === undefined) deps.logger.error(message)
      else deps.logger.error(message, error)
    } else {
      if (error === undefined) console.error(message)
      else console.error(message, error)
    }
  }

  const emitEvent = (event: {
    level: 'info' | 'error'
    event: string
    message: string
    meta?: Record<string, string | number | boolean>
  }): void => {
    try {
      deps.onEvent?.(event)
    } catch {
      // Event logging must never break restart or stop flows.
    }
  }

  const clearPendingExit = (): void => {
    if (delayTimer !== undefined) {
      clearTimeout(delayTimer)
      delayTimer = undefined
    }
    if (fallbackTimer !== undefined) {
      clearTimeout(fallbackTimer)
      fallbackTimer = undefined
    }
    if (activeRes !== undefined && activeOnResponseDone !== undefined) {
      if (typeof activeRes.removeListener === 'function') {
        activeRes.removeListener('finish', activeOnResponseDone)
        activeRes.removeListener('close', activeOnResponseDone)
      } else if (typeof activeRes.off === 'function') {
        activeRes.off('finish', activeOnResponseDone)
        activeRes.off('close', activeOnResponseDone)
      }
    }
    activeRes = undefined
    activeOnResponseDone = undefined
  }

  const dispose = (): void => {
    disposed = true
    clearPendingExit()
    if (activeHelper !== undefined) {
      const helper = activeHelper
      activeHelper = undefined
      helper.cancel()
    }
  }

  const scheduleExitAfterResponse = (res: ServerResponse, onTrigger: () => void): void => {
    let exitScheduled = false
    let exitTriggered = false

    const trigger = (): void => {
      if (disposed || exitTriggered) return
      exitTriggered = true
      clearPendingExit()
      onTrigger()
    }

    const scheduleAfterResponse = (): void => {
      if (disposed || exitScheduled || exitTriggered) return
      exitScheduled = true
      if (fallbackTimer !== undefined) {
        clearTimeout(fallbackTimer)
        fallbackTimer = undefined
      }
      delayTimer = setTimeout(trigger, exitDelayMs)
      delayTimer.unref?.()
    }

    activeRes = res
    activeOnResponseDone = scheduleAfterResponse
    if (typeof res.once === 'function') {
      res.once('finish', scheduleAfterResponse)
      res.once('close', scheduleAfterResponse)
    }
    fallbackTimer = setTimeout(trigger, exitFallbackMs)
    fallbackTimer.unref?.()
  }

  const getStatus = (): RestartStatus => {
    const appExit = deps.getAppExit()
    const webStartup = deps.getWebStartup()

    let reason: RestartUnsupportedReason | undefined
    if (appExit === undefined) {
      reason = 'missing_app_exit'
    } else if (config.mode === 'exit' && config.invalidExitCode) {
      reason = 'invalid_exit_code'
    } else if (config.mode === 'self-respawn' && webStartup?.port === 0) {
      reason = 'random_port'
    }

    return {
      supported: reason === undefined,
      mode: config.mode,
      ...(config.mode === 'exit' && config.exitCode !== undefined ? { exitCode: config.exitCode } : {}),
      ...(reason !== undefined ? { reason } : {}),
      restarting,
      stopping,
      canStop: appExit !== undefined,
      bootId,
    }
  }

  const handleStatus = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'method_not_allowed' })
      return
    }
    sendJson(res, 200, { ...getStatus() })
  }

  const handleRestart = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed' })
      return
    }

    if (!isJsonContentType(req.headers['content-type'])) {
      sendJson(res, 415, { error: 'unsupported_media_type' })
      return
    }

    const webStartup = deps.getWebStartup()
    if (!isSameOriginRequest(req, webStartup?.publicUrl, deps.getProtocol?.())) {
      sendJson(res, 403, { error: 'forbidden_origin' })
      return
    }

    if (deps.isBlocked?.() === true) {
      sendJson(res, 409, { error: 'dsh_upgrade_in_progress' })
      return
    }

    if (restarting) {
      sendJson(res, 409, { error: 'already_restarting', bootId })
      return
    }

    if (stopping) {
      sendJson(res, 409, { error: 'already_stopping', bootId })
      return
    }

    const status = getStatus()
    if (!status.supported) {
      sendJson(res, 503, { error: 'restart_unsupported', reason: status.reason })
      return
    }

    restarting = true
    const respawnLogFile = status.mode === 'self-respawn' ? resolveLogFile(env) : undefined

    if (status.mode === 'self-respawn') {
      let handle: RespawnHelperHandle
      try {
        handle = await spawnHelper({
          parentPid: deps.pid ?? process.pid,
          execPath: deps.execPath ?? process.execPath,
          execArgv: deps.execArgv ?? process.execArgv,
          args: buildRestartArgs(deps.argv ?? process.argv.slice(1)),
          cwd: deps.cwd ?? process.cwd(),
          env,
          logFile: respawnLogFile,
        })
      } catch (error) {
        restarting = false
        if (disposed) return
        const message = error instanceof Error ? error.message : String(error)
        sendJson(res, 500, { error: 'restart_spawn_failed', message })
        return
      }
      if (disposed) {
        handle.cancel()
        restarting = false
        return
      }
      activeHelper = handle
    }

    const currentHelper = activeHelper
    const exitCode = status.mode === 'exit' ? (status.exitCode ?? DEFAULT_RESTART_EXIT_CODE) : 0

    scheduleExitAfterResponse(res, () => {
      if (currentHelper?.exitedEarly()) {
        activeHelper = undefined
        restarting = false
        logError('web-auth: restart helper exited early; aborting exit')
        emitEvent({
          level: 'error',
          event: 'restart_failed',
          message: '重启辅助进程提前退出，已中止重启',
          meta: { mode: status.mode, reason: 'helper_exited_early' },
        })
        return
      }
      const appExit = deps.getAppExit()
      if (appExit === undefined) {
        currentHelper?.cancel()
        activeHelper = undefined
        restarting = false
        logError('web-auth: restart aborted because appExit is unavailable')
        emitEvent({
          level: 'error',
          event: 'restart_failed',
          message: '无法触发重启：appExit 不可用',
          meta: { mode: status.mode, reason: 'missing_app_exit' },
        })
        return
      }
      if (status.mode === 'self-respawn' && respawnLogFile !== undefined) {
        logInfo(`[dsh-web-startup-auth] 正在后台重启；新进程日志：${respawnLogFile}。查看状态：dsh web status，停止服务：dsh web stop。`)
      }
      currentHelper?.detach()
      activeHelper = undefined
      emitEvent({
        level: 'info',
        event: 'restart_triggered',
        message: '已触发远程重启',
        meta: { mode: status.mode, ...(respawnLogFile ? { logFile: respawnLogFile } : {}) },
      })
      try {
        appExit(exitCode)
      } catch (error) {
        currentHelper?.cancel()
        restarting = false
        logError('web-auth: restart appExit failed:', error)
        emitEvent({
          level: 'error',
          event: 'restart_failed',
          message: '触发重启失败',
          meta: { mode: status.mode, reason: error instanceof Error ? error.message : String(error) },
        })
      }
    })

    sendJson(res, 202, {
      restarting: true,
      mode: status.mode,
      ...(status.mode === 'exit' ? { exitCode: status.exitCode } : {}),
      bootId,
    })
  }

  const handleStop = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed' })
      return
    }

    if (!isJsonContentType(req.headers['content-type'])) {
      sendJson(res, 415, { error: 'unsupported_media_type' })
      return
    }

    const webStartup = deps.getWebStartup()
    if (!isSameOriginRequest(req, webStartup?.publicUrl, deps.getProtocol?.())) {
      sendJson(res, 403, { error: 'forbidden_origin' })
      return
    }

    if (deps.isBlocked?.() === true) {
      sendJson(res, 409, { error: 'dsh_upgrade_in_progress' })
      return
    }

    if (restarting) {
      sendJson(res, 409, { error: 'already_restarting', bootId })
      return
    }

    if (stopping) {
      sendJson(res, 409, { error: 'already_stopping', bootId })
      return
    }

    if (deps.getAppExit() === undefined) {
      sendJson(res, 503, { error: 'stop_unsupported', reason: 'missing_app_exit' })
      return
    }

    stopping = true

    scheduleExitAfterResponse(res, () => {
      const appExit = deps.getAppExit()
      if (appExit === undefined) {
        stopping = false
        logError('web-auth: stop aborted because appExit is unavailable')
        emitEvent({
          level: 'error',
          event: 'stop_failed',
          message: '无法停止服务：appExit 不可用',
          meta: { mode: config.mode, reason: 'missing_app_exit' },
        })
        return
      }
      emitEvent({
        level: 'info',
        event: 'stop_triggered',
        message: '已触发停止服务',
        meta: { mode: config.mode },
      })
      try {
        appExit(0)
      } catch (error) {
        stopping = false
        logError('web-auth: stop appExit failed:', error)
        emitEvent({
          level: 'error',
          event: 'stop_failed',
          message: '停止服务失败',
          meta: { mode: config.mode, reason: error instanceof Error ? error.message : String(error) },
        })
      }
    })

    sendJson(res, 202, {
      stopping: true,
      bootId,
    })
  }

  return {
    bootId,
    getStatus,
    handleStatus,
    handleRestart,
    handleStop,
    dispose,
  }
}
