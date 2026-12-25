/**
 * Server restart card for the settings panel ("远程&认证" tab).
 *
 * Talks to `/api/remote/restart/status` (GET) and `/api/remote/restart` (POST)
 * using same-origin cookies. Initial status is prefetched at bundle load by
 * `src/client/index.tsx` and handed in once on mount so the card follows the
 * same prefetch + unknown-state rules as every other setting on the tab.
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
  return {
    supported: data.supported,
    mode: data.mode,
    ...(exitCode !== undefined ? { exitCode } : {}),
    ...(reason !== undefined ? { reason } : {}),
    restarting: data.restarting,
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

function describeMode(status: RestartStatusBody): string {
  if (status.mode === 'self-respawn') {
    return '自重启模式：退出后自动重新启动进程。'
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
  /** Shared card wrapper style from `AuthSection`. */
  cardStyle: CSSProperties
  /** Shared button base style from `AuthSection`. */
  buttonStyle: CSSProperties
}

/**
 * Renders the "服务重启" card with pre-flight status awareness, anchored
 * confirmation popover, and bounded recovery polling until the server returns.
 */
export function RestartCard({
  takePrefetch,
  disabled,
  onBusyChange,
  cardStyle,
  buttonStyle,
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
  const [confirming, setConfirming] = useState(false)
  const [requesting, setRequesting] = useState(false)
  const [polling, setPolling] = useState(false)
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

  const startPolling = useCallback((initialBootId: string | undefined) => {
    if (pollingActiveRef.current || !mountedRef.current) return
    pollingActiveRef.current = true
    pollTimedOutRef.current = false
    setConfirming(false)
    setRequesting(false)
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
    if (initialBody?.restarting === true && !pollTimedOutRef.current) {
      startPolling(initialBody.bootId)
    }
  }, [initialBody, startPolling])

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
      if (result.body.restarting) {
        startPolling(result.body.bootId)
      }
    })
    return () => { cancelled = true }
  }, [statusNonce, prefetch, startPolling])

  const retryStatus = useCallback(() => {
    pollTimedOutRef.current = false
    setNotice(undefined)
    setStatusFailed(false)
    setStatusNonce((value) => value + 1)
  }, [])

  const triggerRestart = useCallback(async () => {
    if (requesting || pollingActiveRef.current) return
    setConfirming(false)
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
  }, [onBusyChange, requesting, startPolling, status?.bootId])

  const locked = disabled || requesting || polling
  const canRestart = status !== undefined && status.supported && !statusFailed
  const restartButtonDisabled = locked || !canRestart

  return (
    <section style={cardStyle}>
      <h2 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 4px', color: 'var(--dsw-alias-label-primary, #333)' }}>
        服务重启
      </h2>

      {statusFailed ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <p style={{ fontSize: 13, color: 'var(--dsw-alias-label-tertiary, #666)', margin: 0 }}>
            无法读取重启状态，请重试。
          </p>
          <button
            type="button"
            onClick={retryStatus}
            disabled={locked || statusLoading}
            style={{
              ...buttonStyle,
              padding: '4px 12px',
              background: 'none',
              borderColor: 'var(--dsw-alias-border-l2, #d9d9d9)',
              color: 'var(--dsw-alias-label-primary, #333)',
              opacity: locked || statusLoading ? 0.5 : 1,
              cursor: locked || statusLoading ? 'default' : 'pointer',
            }}
          >
            重试
          </button>
        </div>
      ) : status === undefined ? (
        <p style={{ fontSize: 13, color: 'var(--dsw-alias-label-tertiary, #666)', margin: 0 }}>
          正在读取重启状态…
        </p>
      ) : (
        <>
          <p style={{ fontSize: 13, color: 'var(--dsw-alias-label-tertiary, #666)', margin: '0 0 12px' }}>
            {status.supported ? describeMode(status) : describeUnsupported(status.reason)}
          </p>
          <div style={{ position: 'relative', display: 'inline-block' }}>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              disabled={restartButtonDisabled}
              style={{
                ...buttonStyle,
                background: 'none',
                borderColor: 'var(--dsw-alias-state-error-primary, #d4380d)',
                color: 'var(--dsw-alias-state-error-primary, #d4380d)',
                opacity: restartButtonDisabled ? 0.5 : 1,
                cursor: restartButtonDisabled ? 'default' : 'pointer',
              }}
            >
              重启 dsh web
            </button>
            {confirming && !restartButtonDisabled && (
              <div
                role="alertdialog"
                aria-label="确认重启 dsh web"
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 10px)',
                  left: 0,
                  zIndex: 10,
                  minWidth: 260,
                  padding: '12px 14px',
                  background: 'var(--dsw-alias-bg-layer-2, #ffffff)',
                  border: '1px solid var(--dsw-alias-border-l3, #e5e5e5)',
                  borderRadius: 8,
                  boxShadow: '0 4px 12px rgba(0, 0, 0, 0.12)',
                }}
              >
                <div
                  aria-hidden
                  style={{
                    position: 'absolute',
                    top: -6,
                    left: 28,
                    width: 10,
                    height: 10,
                    background: 'var(--dsw-alias-bg-layer-2, #ffffff)',
                    borderLeft: '1px solid var(--dsw-alias-border-l3, #e5e5e5)',
                    borderTop: '1px solid var(--dsw-alias-border-l3, #e5e5e5)',
                    transform: 'rotate(45deg)',
                  }}
                />
                <div style={{ fontSize: 13, color: 'var(--dsw-alias-label-primary, #333)', marginBottom: 10 }}>
                  重启期间连接会短暂中断，恢复后页面将自动刷新。
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setConfirming(false)}
                    disabled={locked}
                    style={{
                      ...buttonStyle,
                      padding: '4px 12px',
                      background: 'none',
                      borderColor: 'var(--dsw-alias-border-l2, #d9d9d9)',
                      color: 'var(--dsw-alias-label-primary, #333)',
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => void triggerRestart()}
                    disabled={locked}
                    style={{
                      ...buttonStyle,
                      padding: '4px 12px',
                      background: 'var(--dsw-alias-state-error-primary, #d4380d)',
                      color: '#ffffff',
                    }}
                  >
                    确认重启
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {(requesting || polling) && (
        <p style={{ fontSize: 13, color: 'var(--dsw-alias-label-tertiary, #666)', margin: '8px 0 0' }}>
          {polling ? WAITING_TEXT : REQUESTING_TEXT}
        </p>
      )}
      {notice !== undefined && (
        <p style={{ fontSize: 13, color: notice.kind === 'ok' ? 'var(--dsw-alias-state-success-primary, #237804)' : 'var(--dsw-alias-state-error-primary, #d4380d)', margin: '8px 0 0' }}>
          {notice.text}
        </p>
      )}
    </section>
  )
}
