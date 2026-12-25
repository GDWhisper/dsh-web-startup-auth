/**
 * Server control card for the settings panel ("远程&认证" tab).
 *
 * Talks to `/api/remote/restart/status` (GET), `/api/remote/restart` (POST),
 * and `/api/remote/stop` (POST) using same-origin cookies. Initial status is
 * prefetched at bundle load by `src/client/index.tsx` and handed in once on
 * mount so the card follows the same prefetch + unknown-state rules as every
 * other setting on the tab.
 */

import type { CSSProperties, ReactElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'

/** Restart execution mode reported by `/api/remote/restart/status`. */
export type RestartMode = 'self-respawn' | 'exit'

/** Why the current runtime cannot restart in place. */
export type RestartUnsupportedReason = 'missing_app_exit' | 'random_port' | 'invalid_exit_code'

/** The answer shape of `GET /api/remote/restart/status`. */
export type RestartStatusBody = {
  supported: boolean
  mode: RestartMode
  exitCode?: number
  reason?: RestartUnsupportedReason
  restarting: boolean
  stopping?: boolean
  canStop?: boolean
  bootId: string
}

/** One status read: the parsed answer, or a failure that leaves it unknown. */
export type RestartStatusRead = { body: RestartStatusBody } | { failed: true }

/** Prefetch carrier shape matching `Prefetch<T>` in `src/client/index.tsx`. */
export type RestartStatusPrefetch = {
  settled?: RestartStatusRead
  pending?: Promise<RestartStatusRead>
}

type RestartNotice = { kind: 'ok' | 'error'; text: string }

/** Initial delay before polling the server after a restart begins. */
const INITIAL_POLL_DELAY_MS = 1500
/** Delay between consecutive recovery poll requests. */
const POLL_INTERVAL_MS = 1000
/** Per-request timeout for recovery polling. */
const POLL_REQUEST_TIMEOUT_MS = 2500
/** Overall recovery window before giving up and unlocking the UI. */
const POLL_TIMEOUT_MS = 45_000

const REQUESTING_TEXT = '正在发送重启请求…'
const WAITING_TEXT = '正在重启 dsh web，等待服务恢复…'
const TIMEOUT_TEXT = '重启后 45 秒内未检测到服务恢复，请检查运行终端或服务管理器。'
const STOPPING_TEXT = '正在发送停止请求…'
const STOPPED_TEXT = 'dsh web 已停止，如需再次使用请从终端或服务管理器重新启动。'

const UNSUPPORTED_REASON_TEXT: Record<RestartUnsupportedReason, string> = {
  missing_app_exit: '当前宿主不支持退出重启。',
  random_port: '当前使用随机端口（--port 0），不支持原地重启。',
  invalid_exit_code: '环境变量 DSH_WEB_RESTART_EXIT_CODE 无效（需为 0-255 整数）。',
}

function isUnsupportedReason(value: unknown): value is RestartUnsupportedReason {
  return value === 'missing_app_exit' || value === 'random_port' || value === 'invalid_exit_code'
}

function parseRestartStatus(raw: unknown): RestartStatusBody | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const data = raw as Record<string, unknown>
  if (typeof data.supported !== 'boolean') return undefined
  if (data.mode !== 'self-respawn' && data.mode !== 'exit') return undefined
  if (typeof data.restarting !== 'boolean') return undefined
  if (typeof data.bootId !== 'string' || data.bootId.length === 0) return undefined
  const exitCode = typeof data.exitCode === 'number' && Number.isInteger(data.exitCode)
    ? data.exitCode
    : undefined
  const reason = isUnsupportedReason(data.reason) ? data.reason : undefined
  const stopping = typeof data.stopping === 'boolean' ? data.stopping : undefined
  const canStop = typeof data.canStop === 'boolean' ? data.canStop : undefined
  return {
    supported: data.supported,
    mode: data.mode,
    ...(exitCode !== undefined ? { exitCode } : {}),
    ...(reason !== undefined ? { reason } : {}),
    restarting: data.restarting,
    ...(stopping !== undefined ? { stopping } : {}),
    ...(canStop !== undefined ? { canStop } : {}),
    bootId: data.bootId,
  }
}

function isJsonMediaType(contentType: string | null): boolean {
  if (contentType === null) return false
  const mediaType = (contentType.split(';', 1)[0] ?? '').trim().toLowerCase()
  return mediaType === 'application/json'
}

/**
 * Confirms a 401 response came from `web-auth` itself (JSON `{ error: 'unauthorized' }`)
 * rather than the upstream webserver's plain-text `"unauthorized"` during startup.
 */
export function isConfirmedWebAuthUnauthorized(
  status: number,
  contentType: string | null,
  body: unknown,
): boolean {
  if (status !== 401 || !isJsonMediaType(contentType)) return false
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return false
  return (body as Record<string, unknown>).error === 'unauthorized'
}

/**
 * Decides whether a 200 status poll during restart recovery should reload the page.
 * Keeps waiting when a transient outage is followed by the same process still
 * reporting `restarting: true`.
 */
export function shouldReloadAfterPoll(
  parsed: RestartStatusBody | undefined,
  initialBootId: string | undefined,
  sawOffline: boolean,
): boolean {
  if (parsed === undefined) return false
  if (initialBootId === undefined) return sawOffline
  return parsed.bootId !== initialBootId || (sawOffline && !parsed.restarting)
}

/** Reads `GET /api/remote/restart/status`; never rejects so callers need no try/catch. */
export async function readRestartStatus(): Promise<RestartStatusRead> {
  try {
    const res = await fetch('/api/remote/restart/status', {
      credentials: 'same-origin',
      cache: 'no-store',
    })
    if (!res.ok) return { failed: true }
    const body = parseRestartStatus(await res.json())
    if (body === undefined) return { failed: true }
    return { body }
  } catch {
    return { failed: true }
  }
}

function describeUnsupported(reason: RestartUnsupportedReason | undefined): string {
  if (reason !== undefined && reason in UNSUPPORTED_REASON_TEXT) {
    return UNSUPPORTED_REASON_TEXT[reason]
  }
  return '当前运行环境不支持重启。'
}

function describeStopUnsupported(reason: RestartUnsupportedReason | undefined): string {
  if (reason === 'missing_app_exit') {
    return '当前宿主不支持停止服务。'
  }
  return '当前运行环境不支持停止服务。'
}

function describeMode(status: RestartStatusBody): string {
  if (status.mode === 'self-respawn') {
    return '自重启模式：退出后自动在后台重新启动（日志写入 web-server.log，可用 dsh web status / stop 管理）。'
  }
  if (typeof status.exitCode === 'number') {
    return `托管模式：以退出码 ${status.exitCode} 退出，等待外部管理器拉起。`
  }
  return '托管模式：退出后等待外部管理器拉起。'
}

function readErrorPayload(raw: unknown): { error?: string; reason?: RestartUnsupportedReason; bootId?: string } {
  if (typeof raw !== 'object' || raw === null) return {}
  const data = raw as Record<string, unknown>
  return {
    ...(typeof data.error === 'string' ? { error: data.error } : {}),
    ...(isUnsupportedReason(data.reason) ? { reason: data.reason } : {}),
    ...(typeof data.bootId === 'string' && data.bootId.length > 0 ? { bootId: data.bootId } : {}),
  }
}

export type RestartCardProps = {
  /** One-shot prefetch taker created at module load in `src/client/index.tsx`. */
  takePrefetch: () => RestartStatusPrefetch
  /** Whether another section action is currently busy. */
  disabled: boolean
  /** Reports when this card starts or stops holding the tab-wide busy lock. */
  onBusyChange: (busy: boolean) => void
  /** Optional legacy shared card wrapper style from `AuthSection`. */
  cardStyle?: CSSProperties
  /** Optional legacy shared button base style from `AuthSection`. */
  buttonStyle?: CSSProperties
  /** Highlight the restart button after an in-app plugin upgrade. */
  attention?: boolean
}

type ConfirmAction = null | 'restart' | 'stop'

function StatusIcon({ kind }: { kind: 'info' | 'warning' | 'error' | 'success' }): ReactElement {
  if (kind === 'success') {
    return (
      <svg className="dsh-wsa-notice-icon" width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.4" />
        <path d="M5.2 8.1 L7.1 10 L10.9 6.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  if (kind === 'warning') {
    return (
      <svg className="dsh-wsa-notice-icon" width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 2.2 L14 13 H2 L8 2.2 Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
        <path d="M8 6.1 V9.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="8" cy="11.2" r="0.75" fill="currentColor" />
      </svg>
    )
  }
  if (kind === 'error') {
    return (
      <svg className="dsh-wsa-notice-icon" width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.4" />
        <path d="M8 4.8 V8.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="8" cy="11.1" r="0.8" fill="currentColor" />
      </svg>
    )
  }
  return (
    <svg className="dsh-wsa-notice-icon" width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M8 7.2 V11.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="4.9" r="0.8" fill="currentColor" />
    </svg>
  )
}

/**
 * Renders the "服务控制" card with pre-flight status awareness, anchored
 * confirmation popovers for restart and stop, and bounded recovery polling
 * until the server returns after a restart.
 */
export function RestartCard({
  takePrefetch,
  disabled,
  onBusyChange,
  attention = false,
}: RestartCardProps): ReactElement {
  const [prefetch] = useState(takePrefetch)
  const initialBody = prefetch.settled !== undefined && 'body' in prefetch.settled
    ? prefetch.settled.body
    : undefined
  const initialFailed = prefetch.settled !== undefined && 'failed' in prefetch.settled

  const [status, setStatus] = useState<RestartStatusBody | undefined>(initialBody)
  const [statusFailed, setStatusFailed] = useState(initialFailed)
  const [statusLoading, setStatusLoading] = useState(prefetch.settled === undefined)
  const [statusNonce, setStatusNonce] = useState(0)
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null)
  const [requesting, setRequesting] = useState(false)
  const [polling, setPolling] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [stopped, setStopped] = useState(initialBody?.stopping === true)
  const [notice, setNotice] = useState<RestartNotice | undefined>(undefined)

  const mountedRef = useRef(true)
  const pollingActiveRef = useRef(false)
  const pollTimedOutRef = useRef(false)
  const pollTimerRef = useRef<number | undefined>(undefined)
  const reqTimerRef = useRef<number | undefined>(undefined)
  const deadlineTimerRef = useRef<number | undefined>(undefined)
  const pollAbortRef = useRef<AbortController | undefined>(undefined)

  const cleanupPolling = useCallback(() => {
    pollingActiveRef.current = false
    if (pollTimerRef.current !== undefined) {
      window.clearTimeout(pollTimerRef.current)
      pollTimerRef.current = undefined
    }
    if (reqTimerRef.current !== undefined) {
      window.clearTimeout(reqTimerRef.current)
      reqTimerRef.current = undefined
    }
    if (deadlineTimerRef.current !== undefined) {
      window.clearTimeout(deadlineTimerRef.current)
      deadlineTimerRef.current = undefined
    }
    if (pollAbortRef.current !== undefined) {
      pollAbortRef.current.abort()
      pollAbortRef.current = undefined
    }
  }, [])

  const enterStopped = useCallback(() => {
    cleanupPolling()
    setConfirmAction(null)
    setRequesting(false)
    setPolling(false)
    setStopping(false)
    setStopped(true)
    setNotice(undefined)
    onBusyChange(true)
  }, [cleanupPolling, onBusyChange])

  const startPolling = useCallback((initialBootId: string | undefined) => {
    if (pollingActiveRef.current || !mountedRef.current) return
    pollingActiveRef.current = true
    pollTimedOutRef.current = false
    setConfirmAction(null)
    setRequesting(false)
    setStopping(false)
    setPolling(true)
    setNotice(undefined)
    onBusyChange(true)

    const deadline = Date.now() + POLL_TIMEOUT_MS
    let sawOffline = false

    const failTimeout = () => {
      if (!pollingActiveRef.current || !mountedRef.current) return
      pollTimedOutRef.current = true
      cleanupPolling()
      setPolling(false)
      onBusyChange(false)
      setNotice({ kind: 'error', text: TIMEOUT_TEXT })
    }

    const scheduleNext = (delayMs: number) => {
      if (!pollingActiveRef.current || !mountedRef.current) return
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        failTimeout()
        return
      }
      pollTimerRef.current = window.setTimeout(() => {
        pollTimerRef.current = undefined
        void runPoll()
      }, Math.min(delayMs, remaining))
    }

    const runPoll = async () => {
      if (!pollingActiveRef.current || !mountedRef.current) return
      if (Date.now() >= deadline) {
        failTimeout()
        return
      }
      const controller = new AbortController()
      pollAbortRef.current = controller
      reqTimerRef.current = window.setTimeout(() => {
        controller.abort()
      }, POLL_REQUEST_TIMEOUT_MS)

      try {
        const res = await fetch('/api/remote/restart/status', {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        })
        if (!pollingActiveRef.current || !mountedRef.current) return
        if (res.status === 401) {
          const contentType = res.headers.get('content-type')
          let body: unknown
          if (isJsonMediaType(contentType)) {
            try {
              body = await res.json()
            } catch {
              body = undefined
            }
          }
          if (!pollingActiveRef.current || !mountedRef.current) return
          if (isConfirmedWebAuthUnauthorized(res.status, contentType, body)) {
            cleanupPolling()
            window.location.reload()
            return
          }
          sawOffline = true
        } else if (res.status === 502 || res.status === 503 || res.status === 504) {
          sawOffline = true
        } else if (res.status === 200) {
          let parsed: RestartStatusBody | undefined
          try {
            parsed = parseRestartStatus(await res.json())
          } catch {
            parsed = undefined
          }
          if (!pollingActiveRef.current || !mountedRef.current) return
          if (shouldReloadAfterPoll(parsed, initialBootId, sawOffline)) {
            cleanupPolling()
            window.location.reload()
            return
          }
        }
      } catch {
        if (!pollingActiveRef.current || !mountedRef.current) return
        sawOffline = true
      } finally {
        if (reqTimerRef.current !== undefined) {
          window.clearTimeout(reqTimerRef.current)
          reqTimerRef.current = undefined
        }
        if (pollAbortRef.current === controller) {
          pollAbortRef.current = undefined
        }
      }

      if (!pollingActiveRef.current || !mountedRef.current) return
      scheduleNext(POLL_INTERVAL_MS)
    }

    deadlineTimerRef.current = window.setTimeout(failTimeout, POLL_TIMEOUT_MS)
    scheduleNext(INITIAL_POLL_DELAY_MS)
  }, [cleanupPolling, onBusyChange])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      cleanupPolling()
      onBusyChange(false)
    }
  }, [cleanupPolling, onBusyChange])

  useEffect(() => {
    if (initialBody?.stopping === true) {
      enterStopped()
      return
    }
    if (initialBody?.restarting === true && !pollTimedOutRef.current) {
      startPolling(initialBody.bootId)
    }
  }, [enterStopped, initialBody, startPolling])

  useEffect(() => {
    if (statusNonce === 0 && prefetch.settled !== undefined) return
    let cancelled = false
    setStatusLoading(true)
    const source = statusNonce === 0 && prefetch.pending !== undefined
      ? prefetch.pending
      : readRestartStatus()
    void source.then((result) => {
      if (cancelled || !mountedRef.current) return
      setStatusLoading(false)
      if ('failed' in result) {
        setStatusFailed(true)
        return
      }
      setStatus(result.body)
      setStatusFailed(false)
      if (result.body.stopping === true) {
        enterStopped()
      } else if (result.body.restarting) {
        startPolling(result.body.bootId)
      }
    })
    return () => { cancelled = true }
  }, [enterStopped, statusNonce, prefetch, startPolling])

  const retryStatus = useCallback(() => {
    pollTimedOutRef.current = false
    setNotice(undefined)
    setStatusFailed(false)
    setStatusNonce((value) => value + 1)
  }, [])

  const triggerRestart = useCallback(async () => {
    if (requesting || stopping || stopped || pollingActiveRef.current) return
    setConfirmAction(null)
    setNotice(undefined)
    setRequesting(true)
    onBusyChange(true)

    try {
      const res = await fetch('/api/remote/restart', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      if (!mountedRef.current) return

      let payload: { error?: string; reason?: RestartUnsupportedReason; bootId?: string } = {}
      try {
        payload = readErrorPayload(await res.json())
      } catch {
        payload = {}
      }
      if (!mountedRef.current) return

      if (res.status === 202) {
        startPolling(payload.bootId ?? status?.bootId)
        return
      }

      if (res.status === 409) {
        if (payload.error === 'already_stopping') {
          enterStopped()
          return
        }
        const bootId = payload.bootId ?? status?.bootId
        if (bootId !== undefined) {
          startPolling(bootId)
          return
        }
        setRequesting(false)
        onBusyChange(false)
        setNotice({ kind: 'error', text: '服务已在重启中，请稍候。' })
        setStatusNonce((value) => value + 1)
        return
      }

      setRequesting(false)
      onBusyChange(false)

      if (res.status === 401) {
        setNotice({ kind: 'error', text: '未登录或登录已失效，请重新登录后再试。' })
        return
      }
      if (res.status === 403) {
        setNotice({ kind: 'error', text: '请求未通过同源校验，请刷新页面后重试。' })
        return
      }
      if (res.status === 415) {
        setNotice({ kind: 'error', text: '请求格式不受支持，请刷新页面后重试。' })
        return
      }
      if (res.status === 503) {
        setNotice({ kind: 'error', text: describeUnsupported(payload.reason) })
        setStatusNonce((value) => value + 1)
        return
      }
      if (res.status === 500 && payload.error === 'restart_spawn_failed') {
        setNotice({ kind: 'error', text: '启动新进程失败，请检查运行终端或服务日志。' })
        return
      }
      setNotice({ kind: 'error', text: '重启失败，请检查运行终端或服务日志后重试。' })
    } catch {
      if (!mountedRef.current) return
      setRequesting(false)
      onBusyChange(false)
      setNotice({ kind: 'error', text: '重启请求失败，请检查网络连接或服务状态后重试。' })
    }
  }, [enterStopped, onBusyChange, requesting, startPolling, status?.bootId, stopped, stopping])

  const triggerStop = useCallback(async () => {
    if (requesting || stopping || stopped || pollingActiveRef.current) return
    setConfirmAction(null)
    setNotice(undefined)
    setStopping(true)
    onBusyChange(true)

    try {
      const res = await fetch('/api/remote/stop', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      if (!mountedRef.current) return

      let payload: { error?: string; reason?: RestartUnsupportedReason; bootId?: string } = {}
      try {
        payload = readErrorPayload(await res.json())
      } catch {
        payload = {}
      }
      if (!mountedRef.current) return

      if (res.status === 202 || (res.status === 409 && payload.error === 'already_stopping')) {
        enterStopped()
        return
      }

      if (res.status === 409 && payload.error === 'already_restarting') {
        const bootId = payload.bootId ?? status?.bootId
        if (bootId !== undefined) {
          startPolling(bootId)
          return
        }
        setStopping(false)
        onBusyChange(false)
        setNotice({ kind: 'error', text: '服务已在重启中，请稍候。' })
        setStatusNonce((value) => value + 1)
        return
      }

      setStopping(false)
      onBusyChange(false)

      if (res.status === 401) {
        setNotice({ kind: 'error', text: '未登录或登录已失效，请重新登录后再试。' })
        return
      }
      if (res.status === 403) {
        setNotice({ kind: 'error', text: '请求未通过同源校验，请刷新页面后重试。' })
        return
      }
      if (res.status === 415) {
        setNotice({ kind: 'error', text: '请求格式不受支持，请刷新页面后重试。' })
        return
      }
      if (res.status === 503) {
        setNotice({ kind: 'error', text: describeStopUnsupported(payload.reason) })
        setStatusNonce((value) => value + 1)
        return
      }
      setNotice({ kind: 'error', text: '停止失败，请检查运行终端或服务日志后重试。' })
    } catch {
      if (!mountedRef.current) return
      setStopping(false)
      onBusyChange(false)
      setNotice({ kind: 'error', text: '停止请求失败，请检查网络连接或服务状态后重试。' })
    }
  }, [enterStopped, onBusyChange, requesting, startPolling, status?.bootId, stopped, stopping])

  const locked = disabled || requesting || polling || stopping || stopped
  const canRestart = status !== undefined && status.supported && !statusFailed
  const canStop = status !== undefined && !statusFailed && (status.canStop ?? status.reason !== 'missing_app_exit')
  const restartButtonDisabled = locked || statusLoading || !canRestart
  const stopButtonDisabled = locked || status === undefined || statusLoading || statusFailed || !canStop

  return (
    <section className="dsh-wsa-group">
      <div className="dsh-wsa-group-head">
        <h2 className="dsh-wsa-group-title">服务控制</h2>
      </div>

      {attention && (
        <div className="dsh-wsa-notice dsh-wsa-notice--warning" role="status">
          <StatusIcon kind="warning" />
          <span>插件已更新，请点击「重启 dsh web」使新版本生效。</span>
        </div>
      )}

      <div className={`dsh-wsa-list${attention ? ' dsh-wsa-list--attention' : ''}`}>
        {statusFailed ? (
          <div className="dsh-wsa-row">
            <div className="dsh-wsa-row-body">
              <div className="dsh-wsa-row-label">运行状态</div>
              <p className="dsh-wsa-row-desc">无法读取服务状态，请重试。</p>
            </div>
            <div className="dsh-wsa-row-control">
              <button
                type="button"
                onClick={retryStatus}
                disabled={locked || statusLoading}
                className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
              >
                重试
              </button>
            </div>
          </div>
        ) : status === undefined ? (
          <div className="dsh-wsa-row">
            <div className="dsh-wsa-row-body">
              <div className="dsh-wsa-row-label">运行状态</div>
              <p className="dsh-wsa-row-desc">正在读取服务状态…</p>
            </div>
          </div>
        ) : (
          <>
            <div className="dsh-wsa-row">
              <div className="dsh-wsa-row-body">
                <div className="dsh-wsa-row-label">运行模式</div>
                <p className="dsh-wsa-row-desc">
                  {status.supported ? describeMode(status) : describeUnsupported(status.reason)}
                </p>
              </div>
            </div>

            <div className="dsh-wsa-row">
              <div className="dsh-wsa-row-body">
                <div className="dsh-wsa-row-label">服务操作</div>
                <p className="dsh-wsa-row-desc">重启会短暂中断连接并自动刷新；停止后需在终端重新启动。</p>
              </div>
              <div className="dsh-wsa-row-control dsh-wsa-btn-group">
                <div className="dsh-wsa-popover-anchor">
                  <button
                    type="button"
                    onClick={() => setConfirmAction('restart')}
                    disabled={restartButtonDisabled}
                    className={`dsh-wsa-btn dsh-wsa-btn--warn-outline dsh-wsa-btn--sm${attention ? ' is-attention' : ''}`}
                  >
                    重启 dsh web
                  </button>
                  {confirmAction === 'restart' && !restartButtonDisabled && (
                    <div role="alertdialog" aria-label="确认重启 dsh web" className="dsh-wsa-popover dsh-wsa-popover--right">
                      <div aria-hidden="true" className="dsh-wsa-popover-arrow" />
                      <div className="dsh-wsa-popover-text">
                        重启期间连接会短暂中断，恢复后页面将自动刷新。
                      </div>
                      <div className="dsh-wsa-popover-actions">
                        <button
                          type="button"
                          onClick={() => setConfirmAction(null)}
                          disabled={locked}
                          className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => void triggerRestart()}
                          disabled={locked}
                          className="dsh-wsa-btn dsh-wsa-btn--warn dsh-wsa-btn--sm"
                        >
                          确认重启
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="dsh-wsa-popover-anchor">
                  <button
                    type="button"
                    onClick={() => setConfirmAction('stop')}
                    disabled={stopButtonDisabled}
                    className="dsh-wsa-btn dsh-wsa-btn--danger-outline dsh-wsa-btn--sm"
                  >
                    停止 dsh web
                  </button>
                  {confirmAction === 'stop' && !stopButtonDisabled && (
                    <div role="alertdialog" aria-label="确认停止 dsh web" className="dsh-wsa-popover dsh-wsa-popover--right">
                      <div aria-hidden="true" className="dsh-wsa-popover-arrow" />
                      <div className="dsh-wsa-popover-text">
                        停止后网页连接会断开，需要回到终端（dsh web）或服务管理器重新启动。
                      </div>
                      <div className="dsh-wsa-popover-actions">
                        <button
                          type="button"
                          onClick={() => setConfirmAction(null)}
                          disabled={locked}
                          className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => void triggerStop()}
                          disabled={locked}
                          className="dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm"
                        >
                          确认停止
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {(requesting || polling || stopping || stopped) && (
        <div
          className={`dsh-wsa-notice ${stopped ? 'dsh-wsa-notice--warning' : 'dsh-wsa-notice--info'}`}
          role="status"
        >
          <StatusIcon kind={stopped ? 'warning' : 'info'} />
          <span>
            {stopped
              ? STOPPED_TEXT
              : stopping
                ? STOPPING_TEXT
                : polling
                  ? WAITING_TEXT
                  : REQUESTING_TEXT}
          </span>
        </div>
      )}

      {notice !== undefined && (
        <div
          className={`dsh-wsa-notice ${notice.kind === 'ok' ? 'dsh-wsa-notice--success' : 'dsh-wsa-notice--error'}`}
          role={notice.kind === 'ok' ? 'status' : 'alert'}
        >
          <StatusIcon kind={notice.kind === 'ok' ? 'success' : 'error'} />
          <span>{notice.text}</span>
        </div>
      )}
    </section>
  )
}
