/**
 * Runtime state persistence and process management for `dsh web`.
 *
 * Writes the running server's PID file (`web-server.pid`) and metadata JSON
 * (`web-server.json`) under `$DSH_HOME` (`~/.dsh` by default) so the
 * `dsh web status` and `dsh web stop` CLI commands can inspect and terminate
 * a backgrounded instance (including one restarted via `self-respawn`).
 */

import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * Env var set exclusively on a child spawned by `self-respawn` so it records
 * the active redirected log path in `web-server.json`.
 */
export const RESPAWN_ACTIVE_LOG_ENV = 'DSH_WEB_ACTIVE_LOG_FILE'

/** Persisted metadata describing a running `dsh web` instance. */
export interface WebRuntimeMeta {
  pid: number
  host?: string
  port?: number
  protocol?: string
  startedAt: string
  logFile?: string
}

/** Snapshot returned by {@link readRuntimeState}. */
export interface RuntimeStateSnapshot {
  pid?: number
  alive: boolean
  stale: boolean
  meta?: WebRuntimeMeta
  pidFile: string
  metaFile: string
  logFile: string
}

/** Status payload returned by {@link getRuntimeStatus}. */
export interface RuntimeStatus {
  running: boolean
  stale: boolean
  pid?: number
  host?: string
  port?: number
  protocol?: string
  startedAt?: string
  logFile?: string
  pidFile: string
  metaFile: string
}

/** Injectable dependencies for {@link getRuntimeStatus}. */
export interface RuntimeStatusDeps {
  env?: NodeJS.ProcessEnv
  isAlive?: (pid: number) => boolean
}

export type StopRuntimeReason = 'not_running' | 'stale_pid' | 'pid_mismatch' | 'timeout'

/** Injectable dependencies for {@link stopRuntimeProcess}. */
export interface StopRuntimeProcessDeps {
  env?: NodeJS.ProcessEnv
  force?: boolean
  timeoutMs?: number
  killTimeoutMs?: number
  pollIntervalMs?: number
  isAlive?: (pid: number) => boolean
  verifyPid?: (pid: number) => boolean
  killFn?: (pid: number, signal: NodeJS.Signals | number) => void
  sleep?: (ms: number) => Promise<void>
}

/** Result returned by {@link stopRuntimeProcess}. */
export interface StopRuntimeProcessResult {
  ok: boolean
  stopped: boolean
  cleanedStale: boolean
  pid?: number
  forced?: boolean
  reason?: StopRuntimeReason
  message: string
}

function nonEmptyEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]
  if (value === undefined) return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * Resolve the dsh runtime directory: `$DSH_HOME` when non-blank, else `~/.dsh`.
 * Matches `src/credential-store.ts` so custom deployments and tests stay isolated.
 */
export function resolveRuntimeDir(env: NodeJS.ProcessEnv = process.env): string {
  return nonEmptyEnv(env, 'DSH_HOME') ?? join(homedir(), '.dsh')
}

/** Resolve the PID file path (`DSH_WEB_PID_FILE` or `<runtimeDir>/web-server.pid`). */
export function resolvePidFile(env: NodeJS.ProcessEnv = process.env): string {
  return nonEmptyEnv(env, 'DSH_WEB_PID_FILE') ?? join(resolveRuntimeDir(env), 'web-server.pid')
}

/** Resolve the metadata JSON path (`DSH_WEB_META_FILE` or `<runtimeDir>/web-server.json`). */
export function resolveMetaFile(env: NodeJS.ProcessEnv = process.env): string {
  return nonEmptyEnv(env, 'DSH_WEB_META_FILE') ?? join(resolveRuntimeDir(env), 'web-server.json')
}

/** Resolve the respawn log path (`DSH_WEB_LOG_FILE` or `<runtimeDir>/web-server.log`). */
export function resolveLogFile(env: NodeJS.ProcessEnv = process.env): string {
  return nonEmptyEnv(env, 'DSH_WEB_LOG_FILE') ?? join(resolveRuntimeDir(env), 'web-server.log')
}

/** Read the active redirected log path injected by the respawn helper, if any. */
export function readActiveLogFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return nonEmptyEnv(env, RESPAWN_ACTIVE_LOG_ENV)
}

/** Check whether a PID refers to an existing process (`EPERM` still counts as alive). */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM'
  }
}

const DSH_BASENAMES = new Set(['dsh', 'dsh.js', 'dsh.mjs', 'dsh.cjs', 'dsh.cmd'])
const NODE_BASENAMES = new Set(['node', 'node.exe', 'nodejs'])

function normalizeCmdToken(token: string): string {
  return token.replace(/\\/g, '/').toLowerCase()
}

function tokenBasename(normalized: string): string {
  const trimmed = normalized.replace(/\/+$/, '')
  const slash = trimmed.lastIndexOf('/')
  return slash === -1 ? trimmed : trimmed.slice(slash + 1)
}

/**
 * Check whether a NUL-delimited `/proc/<pid>/cmdline` string belongs to a `dsh`
 * process (a `dsh*` executable directly, or `node`/`node.exe`/`nodejs` running
 * a `dsh*` script or an entry under `/@deepseek-ai/dsh/` or `/deepseek-harness/`).
 */
export function matchesDshCmdline(raw: string): boolean {
  const tokens = raw.split('\0').filter((token) => token.length > 0)
  if (tokens.length === 0) return false
  const normalized = tokens.map(normalizeCmdToken)
  const argv0Base = tokenBasename(normalized[0]!)
  if (DSH_BASENAMES.has(argv0Base)) return true
  if (!NODE_BASENAMES.has(argv0Base)) return false
  for (let i = 1; i < normalized.length; i++) {
    const token = normalized[i]!
    if (token.startsWith('-')) continue
    if (
      DSH_BASENAMES.has(tokenBasename(token))
      || token.includes('/@deepseek-ai/dsh/')
      || token.includes('/deepseek-harness/')
    ) {
      return true
    }
  }
  return false
}

/**
 * Best-effort check that a PID belongs to a `dsh` process.
 * Returns `false` for non-positive or non-integer PIDs. On Linux, inspects
 * `/proc/<pid>/cmdline` via {@link matchesDshCmdline}; when unreadable
 * (non-Linux, `ENOENT`, `EACCES`, etc.), returns `true` to avoid blocking
 * legitimate stops.
 */
export function isLikelyDshProcess(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  if (process.platform !== 'linux') return true
  try {
    const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
    return matchesDshCmdline(cmdline)
  } catch {
    return true
  }
}

function parsePidText(raw: string): number | undefined {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return undefined
  const pid = Number(trimmed)
  return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined
}

function readPidFromFile(pidFile: string): number | undefined {
  try {
    if (!existsSync(pidFile)) return undefined
    return parsePidText(readFileSync(pidFile, 'utf8'))
  } catch {
    return undefined
  }
}

function readRawMetaObject(metaFile: string): Record<string, unknown> | undefined {
  try {
    if (!existsSync(metaFile)) return undefined
    const parsed: unknown = JSON.parse(readFileSync(metaFile, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    return parsed as Record<string, unknown>
  } catch {
    return undefined
  }
}

function readMetaFromFile(metaFile: string): WebRuntimeMeta | undefined {
  const obj = readRawMetaObject(metaFile)
  if (obj === undefined) return undefined
  if (typeof obj.pid !== 'number' || !Number.isSafeInteger(obj.pid) || obj.pid <= 0) {
    return undefined
  }
  if (typeof obj.startedAt !== 'string') return undefined
  return {
    pid: obj.pid,
    ...(typeof obj.host === 'string' ? { host: obj.host } : {}),
    ...(typeof obj.port === 'number' ? { port: obj.port } : {}),
    ...(typeof obj.protocol === 'string' ? { protocol: obj.protocol } : {}),
    startedAt: obj.startedAt,
    ...(typeof obj.logFile === 'string' ? { logFile: obj.logFile } : {}),
  }
}

function atomicWriteFile(targetPath: string, content: string): void {
  mkdirSync(dirname(targetPath), { recursive: true, mode: 0o700 })
  const tmpPath = `${targetPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  try {
    renameSync(tmpPath, targetPath)
  } catch (err) {
    try {
      unlinkSync(tmpPath)
    } catch {
      // Best-effort cleanup of temp file.
    }
    throw err
  }
}

/**
 * Atomically write `web-server.json` and `web-server.pid` with owner-only
 * permissions. Writes `metaFile` first so metadata is already in place when
 * `pidFile` appears.
 */
export function writeRuntimeState(meta: WebRuntimeMeta, env: NodeJS.ProcessEnv = process.env): void {
  const pidFile = resolvePidFile(env)
  const metaFile = resolveMetaFile(env)
  atomicWriteFile(metaFile, `${JSON.stringify(meta, null, 2)}\n`)
  atomicWriteFile(pidFile, `${meta.pid}\n`)
}

/** Remove PID and metadata files only when their recorded PID matches `ownerPid`. */
export function clearRuntimeStateIfOwner(ownerPid: number, env: NodeJS.ProcessEnv = process.env): void {
  const pidFile = resolvePidFile(env)
  const metaFile = resolveMetaFile(env)

  try {
    const pid = readPidFromFile(pidFile)
    if (pid === ownerPid) {
      unlinkSync(pidFile)
    }
  } catch {
    // Ignore ENOENT or concurrent deletion.
  }

  try {
    const obj = readRawMetaObject(metaFile)
    if (obj !== undefined && typeof obj.pid === 'number' && Number.isSafeInteger(obj.pid) && obj.pid === ownerPid) {
      unlinkSync(metaFile)
    }
  } catch {
    // Ignore ENOENT or concurrent deletion.
  }
}

/**
 * Read the persisted PID and metadata files and evaluate liveness.
 * Prefers the integer PID from `pidFile`, falling back to `meta.pid`.
 */
export function readRuntimeState(
  env: NodeJS.ProcessEnv = process.env,
  isAlive: (pid: number) => boolean = isProcessAlive,
): RuntimeStateSnapshot {
  const pidFile = resolvePidFile(env)
  const metaFile = resolveMetaFile(env)
  const logFile = resolveLogFile(env)

  const pidFromFile = readPidFromFile(pidFile)
  const metaFromFile = readMetaFromFile(metaFile)
  const pid = pidFromFile ?? metaFromFile?.pid

  if (pid === undefined) {
    return {
      alive: false,
      stale: false,
      pidFile,
      metaFile,
      logFile,
    }
  }

  const alive = isAlive(pid)
  const meta = metaFromFile?.pid === pid ? metaFromFile : undefined
  return {
    pid,
    alive,
    stale: !alive,
    ...(meta !== undefined ? { meta } : {}),
    pidFile,
    metaFile,
    logFile,
  }
}

/** A live `dsh web` instance whose listener collides with a proposed bind. */
export interface RunningInstanceConflict {
  pid: number
  host: string
  port: number
  protocol?: string
  startedAt?: string
}

function normalizeHostForConflict(host: string): string {
  let trimmed = host.trim().toLowerCase()
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) trimmed = trimmed.slice(1, -1)
  const zoneAt = trimmed.indexOf('%')
  if (zoneAt !== -1) trimmed = trimmed.slice(0, zoneAt)
  if (trimmed.includes(':')) {
    const parsed = URL.parse(`http://[${trimmed}]/`)
    if (parsed !== null && parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']')) {
      return parsed.hostname.slice(1, -1)
    }
  }
  return trimmed
}

const ALL_INTERFACES_HOSTS = new Set(['::', '::0', '*'])

function isIpv6Host(host: string): boolean {
  return host.includes(':')
}

/**
 * Whether two normalized bind hosts can collide on the same port. `::` is
 * treated as dual-stack (covers IPv4 too); `0.0.0.0` covers IPv4 only, so it
 * does not conflict with a concrete IPv6 address. Legacy wildcard spellings
 * `::0` / `*` are treated like `::`.
 */
function bindHostsCollide(existingHost: string, desiredHost: string): boolean {
  if (existingHost === desiredHost) return true
  if (ALL_INTERFACES_HOSTS.has(existingHost) || ALL_INTERFACES_HOSTS.has(desiredHost)) return true
  if (existingHost === '0.0.0.0') return !isIpv6Host(desiredHost)
  if (desiredHost === '0.0.0.0') return !isIpv6Host(existingHost)
  return false
}

const STARTED_AT_MEMO_KEY = Symbol.for('dsh-web-startup-auth.runtime-started-at')
interface StartedAtMemoEntry {
  pid: number
  startedAt: string
}

function startedAtMemo(): Map<string, StartedAtMemoEntry> {
  const host = globalThis as Record<PropertyKey, unknown>
  let memo = host[STARTED_AT_MEMO_KEY] as Map<string, StartedAtMemoEntry> | undefined
  if (memo === undefined) {
    memo = new Map()
    host[STARTED_AT_MEMO_KEY] = memo
  }
  return memo
}

function startedAtMemoKey(pid: number, env: NodeJS.ProcessEnv): string {
  return `${pid}\0${resolveMetaFile(env)}`
}

let cachedClockTicks: number | undefined

function clockTicksPerSecond(): number {
  if (cachedClockTicks !== undefined) return cachedClockTicks
  let ticks = 100
  try {
    const parsed = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8', timeout: 2000 }).trim())
    if (Number.isInteger(parsed) && parsed > 0) ticks = parsed
  } catch {
    // Fall back to the conventional Linux USER_HZ value.
  }
  cachedClockTicks = ticks
  return ticks
}

/** Best-effort Linux process start time in epoch milliseconds. */
function linuxProcessStartMs(pid: number): number | undefined {
  if (process.platform !== 'linux') return undefined
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    const close = stat.lastIndexOf(')')
    if (close === -1) return undefined
    const fields = stat.slice(close + 2).trim().split(/\s+/)
    const startTicks = Number(fields[19])
    if (!Number.isFinite(startTicks)) return undefined
    const bootMatch = /^btime\s+(\d+)/m.exec(readFileSync('/proc/stat', 'utf8'))
    if (bootMatch === null) return undefined
    return (Number(bootMatch[1]) + startTicks / clockTicksPerSecond()) * 1000
  } catch {
    return undefined
  }
}

/**
 * Whether the live PID plausibly predates the recorded runtime state. A true
 * dsh instance was already running when it wrote `startedAt`; a process that
 * reused the PID started later. Unknown (non-Linux/unreadable) is treated as
 * plausible so the check stays best-effort.
 */
function processPredatesRuntimeRecord(pid: number, startedAt: string): boolean {
  const metaMs = Date.parse(startedAt)
  if (Number.isNaN(metaMs)) return true
  const startMs = linuxProcessStartMs(pid)
  if (startMs === undefined) return true
  return startMs <= metaMs + 2000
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
export function resolveRuntimeStartedAt(
  pid: number,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const key = startedAtMemoKey(pid, env)
  const memo = startedAtMemo()
  const remembered = memo.get(key)
  if (remembered !== undefined) {
    memo.set(key, { pid, startedAt: remembered.startedAt })
    return remembered.startedAt
  }
  const startedAt = new Date().toISOString()
  memo.set(key, { pid, startedAt })
  return startedAt
}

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
export function findRunningInstanceConflict(
  desired: { host: string; port: number },
  env: NodeJS.ProcessEnv = process.env,
  isAlive: (pid: number) => boolean = isProcessAlive,
  verifyPid: (pid: number) => boolean = isLikelyDshProcess,
): RunningInstanceConflict | undefined {
  if (!Number.isInteger(desired.port) || desired.port <= 0) return undefined
  const state = readRuntimeState(env, isAlive)
  if (!state.alive || state.pid === undefined || state.pid === process.pid) return undefined
  if (!verifyPid(state.pid)) return undefined
  const meta = state.meta
  if (meta === undefined || meta.host === undefined || meta.port === undefined) return undefined
  if (meta.port !== desired.port) return undefined
  if (meta.startedAt !== undefined && !processPredatesRuntimeRecord(state.pid, meta.startedAt)) return undefined
  const existingHost = normalizeHostForConflict(meta.host)
  if (!bindHostsCollide(existingHost, normalizeHostForConflict(desired.host))) return undefined
  return {
    pid: state.pid,
    host: existingHost,
    port: meta.port,
    ...(meta.protocol !== undefined ? { protocol: meta.protocol } : {}),
    ...(meta.startedAt !== undefined ? { startedAt: meta.startedAt } : {}),
  }
}

/** Compute the structured runtime status for `dsh web status`. */
export function getRuntimeStatus(deps: RuntimeStatusDeps = {}): RuntimeStatus {
  const state = readRuntimeState(deps.env ?? process.env, deps.isAlive ?? isProcessAlive)
  if (state.pid === undefined) {
    return {
      running: false,
      stale: false,
      pidFile: state.pidFile,
      metaFile: state.metaFile,
    }
  }
  if (!state.alive) {
    return {
      running: false,
      stale: true,
      pid: state.pid,
      pidFile: state.pidFile,
      metaFile: state.metaFile,
    }
  }
  return {
    running: true,
    stale: false,
    pid: state.pid,
    ...(state.meta?.host !== undefined ? { host: state.meta.host } : {}),
    ...(state.meta?.port !== undefined ? { port: state.meta.port } : {}),
    ...(state.meta?.protocol !== undefined ? { protocol: state.meta.protocol } : {}),
    ...(state.meta?.startedAt !== undefined ? { startedAt: state.meta.startedAt } : {}),
    ...(state.meta?.logFile !== undefined ? { logFile: state.meta.logFile } : {}),
    pidFile: state.pidFile,
    metaFile: state.metaFile,
  }
}

function formatServerAddress(status: RuntimeStatus): string | undefined {
  if (status.host === undefined && status.port === undefined) return undefined
  const proto = status.protocol
    ? (status.protocol.endsWith(':') ? status.protocol.slice(0, -1) : status.protocol)
    : 'http'
  if (status.host === undefined) {
    return `端口 ${status.port}`
  }
  const formattedHost = status.host.includes(':') && !status.host.startsWith('[')
    ? `[${status.host}]`
    : status.host
  return status.port !== undefined
    ? `${proto}://${formattedHost}:${status.port}`
    : `${proto}://${formattedHost}`
}

/** Format a {@link RuntimeStatus} as concise Chinese text for CLI output. */
export function formatRuntimeStatus(status: RuntimeStatus): string {
  if (!status.running) {
    if (status.stale && status.pid !== undefined) {
      return `dsh web 未在运行（发现残留 PID 文件：${status.pid}，可运行 dsh web stop 清理）。`
    }
    return 'dsh web 未在运行。'
  }
  const lines = ['dsh web 正在运行：']
  if (status.pid !== undefined) lines.push(`  PID: ${status.pid}`)
  const address = formatServerAddress(status)
  if (address !== undefined) lines.push(`  地址: ${address}`)
  if (status.startedAt !== undefined) lines.push(`  启动时间: ${status.startedAt}`)
  if (status.logFile !== undefined) lines.push(`  日志文件: ${status.logFile}`)
  lines.push(`  PID 文件: ${status.pidFile}`)
  return lines.join('\n')
}

/**
 * Stop the running `dsh web` instance recorded in runtime state files.
 * Sends `SIGTERM`, polls until exit or `timeoutMs`, and optionally escalates
 * to `SIGKILL` when `force` is true.
 */
export async function stopRuntimeProcess(
  deps: StopRuntimeProcessDeps = {},
): Promise<StopRuntimeProcessResult> {
  const env = deps.env ?? process.env
  const force = deps.force === true
  const timeoutMs = deps.timeoutMs ?? 8_000
  const killTimeoutMs = deps.killTimeoutMs ?? 2_000
  const pollIntervalMs = deps.pollIntervalMs ?? 100
  const isAlive = deps.isAlive ?? isProcessAlive
  const verifyPid = deps.verifyPid ?? isLikelyDshProcess
  const killFn = deps.killFn ?? ((pid: number, signal: NodeJS.Signals | number) => {
    process.kill(pid, signal)
  })
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  }))

  const state = readRuntimeState(env, isAlive)
  if (state.pid === undefined) {
    return {
      ok: true,
      stopped: false,
      cleanedStale: false,
      reason: 'not_running',
      message: 'dsh web 未在运行。',
    }
  }

  const pid = state.pid
  if (state.stale) {
    clearRuntimeStateIfOwner(pid, env)
    return {
      ok: true,
      stopped: false,
      cleanedStale: true,
      pid,
      reason: 'stale_pid',
      message: `已清理残留 PID 文件（PID ${pid} 已不存在）。`,
    }
  }

  if (!verifyPid(pid)) {
    return {
      ok: false,
      stopped: false,
      cleanedStale: false,
      pid,
      reason: 'pid_mismatch',
      message: `拒绝停止进程 ${pid}：它看起来不是 dsh 进程，请核查 ${state.pidFile}。`,
    }
  }

  const sendSignal = (signal: NodeJS.Signals): 'sent' | 'esrch' => {
    try {
      killFn(pid, signal)
      return 'sent'
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ESRCH') return 'esrch'
      throw err
    }
  }

  const waitForExit = async (waitMs: number): Promise<boolean> => {
    if (!isAlive(pid)) return true
    const start = Date.now()
    let elapsed = 0
    while (elapsed < waitMs) {
      const step = Math.min(pollIntervalMs, waitMs - elapsed)
      await sleep(step)
      elapsed = Math.max(elapsed + step, Date.now() - start)
      if (!isAlive(pid)) return true
    }
    return false
  }

  if (sendSignal('SIGTERM') === 'esrch' || await waitForExit(timeoutMs)) {
    clearRuntimeStateIfOwner(pid, env)
    return {
      ok: true,
      stopped: true,
      cleanedStale: true,
      pid,
      forced: false,
      message: `已停止 dsh web（PID ${pid}）。`,
    }
  }

  if (force) {
    if (sendSignal('SIGKILL') === 'esrch' || await waitForExit(killTimeoutMs)) {
      clearRuntimeStateIfOwner(pid, env)
      return {
        ok: true,
        stopped: true,
        cleanedStale: true,
        pid,
        forced: true,
        message: `已强制停止 dsh web（PID ${pid}）。`,
      }
    }
    const killSeconds = Math.max(1, Math.round(killTimeoutMs / 1000))
    return {
      ok: false,
      stopped: false,
      cleanedStale: false,
      pid,
      reason: 'timeout',
      message: `已发送 SIGKILL，但进程 ${pid} 在 ${killSeconds} 秒内未退出。`,
    }
  }

  const waitSeconds = Math.max(1, Math.round(timeoutMs / 1000))
  return {
    ok: false,
    stopped: false,
    cleanedStale: false,
    pid,
    reason: 'timeout',
    message: `已发送 SIGTERM，但进程 ${pid} 在 ${waitSeconds} 秒内未退出；可重试或使用 dsh web stop --force。`,
  }
}
