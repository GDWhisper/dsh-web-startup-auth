/**
 * “远程访问” sub-tab: the advertised address, one-time browser-login
 * invitations (QR + copyable link) and the revocable device-session list.
 *
 * The component only reads `window.location` in the browser — the plugin is a
 * client bundle — and never persists invitation material: the token lives in
 * React state for the lifetime of the open settings panel only.
 */

import type { ReactElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'

interface RemoteDevice {
  id: string
  browser?: string
  platform?: string
  origin?: string
  current: boolean
  online: boolean
  createdAt: number
  expiresAt: number
}

interface RemoteAccessState {
  publicUrl?: string
  inviteTtlMs: number
  currentManaged: boolean
  adopted?: boolean
  devices: RemoteDevice[]
}

interface InviteState {
  url: string
  expiresAt: number
}

interface PairingRequest {
  id: string
  code: string
  sourceIp: string | null
  expiresInMs: number
}

interface PairingState {
  requests: PairingRequest[]
  fetchedAt: number
}

interface AccessNoticeState {
  area: 'address' | 'invite' | 'pairing' | 'devices'
  kind: 'success' | 'error' | 'info'
  text: string
}

interface Props {
  active: boolean
  /** True while no administrator account exists (the parent knows from status). */
  registrationPending: boolean
}

const ACCESS_POLL_MS = 5000
const PAIRING_POLL_MS = 2000
const REQUEST_TIMEOUT_MS = 15000
const NOTICE_MS = 6000

function formatTime(ms: number): string {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms))
  } catch {
    return new Date(ms).toLocaleString()
  }
}

function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function deviceLabel(device: RemoteDevice): string {
  const browser = device.browser ?? ''
  const platform = device.platform ?? ''
  if (browser !== '' && platform !== '') return `${browser} · ${platform}`
  if (browser !== '') return browser
  if (platform !== '') return platform
  return '未知设备'
}

/** Device fields used by the row's secondary line. */
export type DeviceMetaInput = Pick<RemoteDevice, 'current' | 'origin' | 'createdAt' | 'expiresAt'>

/**
 * Secondary line of a device row. A loopback-adopted row's ledger record
 * carries the lifetime of its `dsh_sid` cookie, but that cookie does not bound
 * the implicit loopback trust: when it expires the browser is adopted again on
 * its next handshake while loopback login stays off. Printing that date on a
 * 「本机免登录」 row would therefore claim an expiry that does not exist, and
 * `createdAt` is an adoption timestamp rather than a login.
 */
export function deviceMeta(device: DeviceMetaInput, format: (ms: number) => string = formatTime): string {
  const who = device.current ? '当前浏览器' : device.origin === 'loopback' ? '本机浏览器' : '其他设备'
  if (device.origin === 'loopback') {
    return `${who} · 记录于 ${format(device.createdAt)} · 免登录不设到期时间`
  }
  return `${who} · 最近登录 ${format(device.createdAt)} · 到期 ${format(device.expiresAt)}`
}

/** Display a pairing code in two groups, matching the login page. */
function formatPairingCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code
}

/** Keep only well-formed pairing rows from a server answer. */
function pairingRequestsOf(raw: unknown): PairingRequest[] {
  if (!Array.isArray(raw)) return []
  const rows: PairingRequest[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue
    const value = entry as Record<string, unknown>
    if (typeof value.id !== 'string' || typeof value.code !== 'string' || typeof value.expiresInMs !== 'number') continue
    rows.push({
      id: value.id,
      code: value.code,
      sourceIp: typeof value.sourceIp === 'string' ? value.sourceIp : null,
      expiresInMs: Math.max(0, value.expiresInMs),
    })
  }
  return rows
}

/** Normalize an absolute HTTP(S) root to a trailing-slash URL. */
function normalizeBase(raw: string): URL | undefined {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    url.search = ''
    url.hash = ''
    if (!url.pathname.endsWith('/')) url.pathname += '/'
    return url
  } catch {
    return undefined
  }
}

function baseFromLocation(): URL | undefined {
  if (typeof window === 'undefined') return undefined
  return normalizeBase(`${window.location.origin}/`)
}

/** Whether a hostname cannot be reached by another device. */
function isUnusableHost(hostname: string): boolean {
  let host = hostname.toLowerCase()
  if (host.endsWith('.')) host = host.slice(0, -1)
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  if (
    host === 'localhost'
    || host.endsWith('.localhost')
    || host === '0.0.0.0'
    || host.startsWith('127.')
  ) return true
  if (host === '::' || host === '::1' || /^0+(?::0+){7}$/.test(host)) return true
  if (host.startsWith('::ffff:')) {
    const tail = host.slice('::ffff:'.length)
    if (tail.startsWith('127.')) return true
    const groups = tail.split(':')
    if (groups.length === 2 && /^7f[0-9a-f]{2}$/.test(groups[0] ?? '') && /^[0-9a-f]{1,4}$/.test(groups[1] ?? '')) return true
  }
  return false
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard !== undefined) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Clipboard API is frequently blocked on plain HTTP; fall through.
  }
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  let area: HTMLTextAreaElement | undefined
  try {
    area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const copied = typeof document.execCommand === 'function' && document.execCommand('copy')
    return copied
  } catch {
    return false
  } finally {
    area?.remove()
    previousFocus?.focus?.()
  }
}

function Notice({ notice }: { notice: AccessNoticeState | undefined }): ReactElement | null {
  if (notice === undefined) return null
  const className = notice.kind === 'success'
    ? 'dsh-wsa-notice dsh-wsa-notice--success'
    : notice.kind === 'error'
      ? 'dsh-wsa-notice dsh-wsa-notice--error'
      : 'dsh-wsa-notice dsh-wsa-notice--info'
  return (
    <div className={className} role={notice.kind === 'error' ? 'alert' : 'status'}>
      <span>{notice.text}</span>
    </div>
  )
}

/**
 * Render the remote-access tab content.
 * @param props - active-tab flag and whether admin registration is still pending.
 * @returns the address card, invitation card and device list.
 */
export function RemoteAccessPanel({ active, registrationPending }: Props): ReactElement {
  const [data, setData] = useState<RemoteAccessState | undefined>(undefined)
  const [adopted, setAdopted] = useState(false)
  const [loadError, setLoadError] = useState<string | undefined>(undefined)
  const [reloadToken, setReloadToken] = useState(0)
  const [invite, setInvite] = useState<InviteState | undefined>(undefined)
  const [now, setNow] = useState(() => Date.now())
  const [notice, setNotice] = useState<AccessNoticeState | undefined>(undefined)
  const [pairing, setPairing] = useState<PairingState | undefined>(undefined)
  const [pairingError, setPairingError] = useState<string | undefined>(undefined)
  const [pairingReload, setPairingReload] = useState(0)
  const [pairingBusy, setPairingBusy] = useState<string | undefined>(undefined)
  const [confirmingDevice, setConfirmingDevice] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState<'invite' | 'cancel' | 'revoke' | null>(null)
  const noticeTimer = useRef<number | undefined>(undefined)

  const showNotice = useCallback((next: AccessNoticeState | undefined) => {
    if (noticeTimer.current !== undefined) {
      window.clearTimeout(noticeTimer.current)
      noticeTimer.current = undefined
    }
    setNotice(next)
    if (next !== undefined) {
      noticeTimer.current = window.setTimeout(() => {
        noticeTimer.current = undefined
        setNotice(undefined)
      }, NOTICE_MS)
    }
  }, [])

  useEffect(() => {
    return () => {
      if (noticeTimer.current !== undefined) window.clearTimeout(noticeTimer.current)
    }
  }, [])

  useEffect(() => {
    if (!active) return
    let cancelled = false
    let inFlight = false
    let current: AbortController | undefined
    const load = async (): Promise<void> => {
      if (inFlight) return
      inFlight = true
      const controller = new AbortController()
      current = controller
      const timeout = window.setTimeout(() => { controller.abort() }, REQUEST_TIMEOUT_MS)
      try {
        const res = await fetch('/api/remote/access', { cache: 'no-store', signal: controller.signal })
        if (res.status === 401) {
          if (!cancelled) setLoadError('登录状态已失效，请重新登录。')
          return
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const next = await res.json() as RemoteAccessState
        if (cancelled) return
        setData(next)
        setAdopted(next.adopted === true)
        setLoadError(undefined)
      } catch (error) {
        if (cancelled) return
        if (error instanceof DOMException && error.name === 'AbortError') {
          setLoadError('读取远程访问状态超时，请重试。')
          return
        }
        setLoadError('无法读取远程访问状态，请重试。')
      } finally {
        window.clearTimeout(timeout)
        if (current === controller) current = undefined
        inFlight = false
      }
    }
    void load()
    const timer = window.setInterval(() => { void load() }, ACCESS_POLL_MS)
    return () => {
      cancelled = true
      current?.abort()
      window.clearInterval(timer)
    }
  }, [active, reloadToken])

  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const interval = window.setInterval(() => setNow(Date.now()), 500)
    return () => { window.clearInterval(interval) }
  }, [active])

  useEffect(() => {
    if (invite === undefined) return
    const timeout = window.setTimeout(() => {
      setInvite(current => current === invite ? undefined : current)
      showNotice({ area: 'invite', kind: 'info', text: '一次性登录邀请已过期，请重新生成。' })
    }, Math.max(0, invite.expiresAt - Date.now()))
    return () => { window.clearTimeout(timeout) }
  }, [invite, showNotice])

  useEffect(() => {
    if (!active) return
    let cancelled = false
    let inFlight = false
    let current: AbortController | undefined
    let timer: number | undefined
    const schedule = (delay: number): void => {
      if (cancelled) return
      if (timer !== undefined) window.clearTimeout(timer)
      timer = window.setTimeout(() => { void load() }, Math.max(1000, delay))
    }
    async function load(): Promise<void> {
      if (inFlight || cancelled) return
      inFlight = true
      const controller = new AbortController()
      current = controller
      const timeout = window.setTimeout(() => { controller.abort() }, REQUEST_TIMEOUT_MS)
      try {
        const res = await fetch('/api/remote/pairing', { cache: 'no-store', signal: controller.signal })
        if (cancelled) return
        if (res.status === 401) {
          setPairing(undefined)
          setPairingError('登录状态已失效，请重新登录。')
          schedule(PAIRING_POLL_MS)
          return
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const body = await res.json() as { requests?: unknown; pollIntervalMs?: unknown }
        if (cancelled) return
        setPairing({ requests: pairingRequestsOf(body.requests), fetchedAt: Date.now() })
        setPairingError(undefined)
        schedule(
          typeof body.pollIntervalMs === 'number' && Number.isFinite(body.pollIntervalMs) && body.pollIntervalMs >= 1000
            ? body.pollIntervalMs
            : PAIRING_POLL_MS,
        )
      } catch (error) {
        if (cancelled) return
        setPairing(undefined)
        if (error instanceof DOMException && error.name === 'AbortError') {
          setPairingError('读取配对申请超时，请重试。')
        } else {
          setPairingError('无法读取配对申请，请重试。')
        }
        schedule(PAIRING_POLL_MS)
      } finally {
        window.clearTimeout(timeout)
        if (current === controller) current = undefined
        inFlight = false
      }
    }
    void load()
    return () => {
      cancelled = true
      current?.abort()
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [active, pairingReload])

  const base = normalizeBase(data?.publicUrl ?? '') ?? baseFromLocation()
  const usableBase = base !== undefined && !isUnusableHost(base.hostname)
  const baseWarning = base === undefined
    ? '无法解析当前访问地址。'
    : !usableBase
      ? '当前访问地址是回环或通配地址，另一台设备无法访问。请用局域网 IP 访问，或启动时设置 --public-url。'
      : undefined
  const httpWarning = base?.protocol === 'http:'

  const reload = useCallback(() => {
    setLoadError(undefined)
    setReloadToken(value => value + 1)
  }, [])

  const reloadPairing = useCallback(() => {
    setPairingError(undefined)
    setPairingReload(value => value + 1)
  }, [])

  const pairingRemainingMs = (request: PairingRequest): number => {
    if (pairing === undefined) return 0
    return Math.max(0, request.expiresInMs - (now - pairing.fetchedAt))
  }

  const decidePairing = useCallback(async (request: PairingRequest, decision: 'allow' | 'deny'): Promise<void> => {
    if (pairingBusy !== undefined || busy !== null) return
    setPairingBusy(request.id)
    showNotice(undefined)
    const controller = new AbortController()
    const timeout = window.setTimeout(() => { controller.abort() }, REQUEST_TIMEOUT_MS)
    try {
      const res = await fetch('/api/remote/pairing/decide', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: request.id, decision }),
        signal: controller.signal,
      })
      const body = await res.json().catch(() => ({})) as { result?: unknown; error?: unknown }
      if (!res.ok || typeof body.result !== 'string') {
        showNotice({
          area: 'pairing',
          kind: 'error',
          text: typeof body.error === 'string' ? body.error : '无法确认审批结果，请刷新列表后再试。',
        })
        setPairingReload(value => value + 1)
        return
      }
      setPairing(current => current === undefined
        ? current
        : { ...current, requests: current.requests.filter(row => row.id !== request.id) })
      if (body.result === 'approved' || body.result === 'denied') {
        showNotice({
          area: 'pairing',
          kind: body.result === 'approved' ? 'success' : 'info',
          text: body.result === 'approved' ? '已批准配对申请，正在等待对方浏览器登录。' : '已拒绝配对申请。',
        })
      } else {
        showNotice({ area: 'pairing', kind: 'info', text: '该申请已失效或不在待审批状态。' })
      }
      setPairingReload(value => value + 1)
    } catch {
      showNotice({ area: 'pairing', kind: 'error', text: '无法确认审批结果，请刷新列表后再试。' })
      setPairingReload(value => value + 1)
    } finally {
      window.clearTimeout(timeout)
      setPairingBusy(undefined)
    }
  }, [busy, pairingBusy, showNotice])

  const generateInvite = useCallback(async () => {
    if (busy !== null || !usableBase || base === undefined || registrationPending) return
    setBusy('invite')
    showNotice(undefined)
    try {
      const res = await fetch('/api/remote/invite', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      const body = await res.json().catch(() => ({})) as {
        token?: unknown
        ttlMs?: unknown
        error?: unknown
      }
      if (
        !res.ok
        || typeof body.token !== 'string'
        || body.token === ''
        || typeof body.ttlMs !== 'number'
        || !Number.isFinite(body.ttlMs)
        || body.ttlMs <= 0
      ) {
        showNotice({
          area: 'invite',
          kind: 'error',
          text: typeof body.error === 'string' ? body.error : '生成登录邀请失败，请重试',
        })
        return
      }
      const url = new URL('login', base).href + '#invite=' + body.token
      setInvite({ url, expiresAt: Date.now() + body.ttlMs })
      setNow(Date.now())
      setConfirmingDevice(undefined)
    } catch {
      showNotice({ area: 'invite', kind: 'error', text: '生成登录邀请失败，请重试' })
    } finally {
      setBusy(null)
    }
  }, [busy, usableBase, base, registrationPending, showNotice])

  const cancelInvite = useCallback(async () => {
    if (busy !== null) return
    setBusy('cancel')
    try {
      const res = await fetch('/api/remote/invite/cancel', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      if (!res.ok) {
        showNotice({ area: 'invite', kind: 'error', text: '取消登录邀请失败，请重试' })
        return
      }
      setInvite(undefined)
      showNotice({ area: 'invite', kind: 'info', text: '已取消一次性登录邀请。' })
    } catch {
      showNotice({ area: 'invite', kind: 'error', text: '取消登录邀请失败，请重试' })
    } finally {
      setBusy(null)
    }
  }, [busy, showNotice])

  const copy = useCallback(async (area: AccessNoticeState['area'], text: string, success: string) => {
    const copied = await copyText(text)
    showNotice({
      area,
      kind: copied ? 'success' : 'error',
      text: copied ? success : '复制失败，请手动选择并复制。',
    })
  }, [showNotice])

  const revokeDevice = useCallback(async (device: RemoteDevice) => {
    if (busy !== null) return
    setBusy('revoke')
    setConfirmingDevice(undefined)
    try {
      const res = await fetch('/api/remote/devices/revoke', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: device.id }),
      })
      const body = await res.json().catch(() => ({})) as { error?: unknown }
      if (!res.ok) {
        showNotice({
          area: 'devices',
          kind: 'error',
          text: typeof body.error === 'string' ? body.error : '退出设备失败，请重试',
        })
        return
      }
      showNotice({ area: 'devices', kind: 'success', text: `已退出 ${deviceLabel(device)} 的登录。` })
      reload()
    } catch {
      showNotice({ area: 'devices', kind: 'error', text: '退出设备失败，请重试' })
    } finally {
      setBusy(null)
    }
  }, [busy, reload, showNotice])

  const loading = data === undefined && loadError === undefined
  const remainingMs = invite === undefined ? 0 : invite.expiresAt - now

  return (
    <div className="dsh-wsa-access">
      {loadError !== undefined && (
        <div className="dsh-wsa-notice dsh-wsa-notice--error" role="alert">
          <span>{loadError}</span>
          <button type="button" className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm" onClick={reload}>
            重试
          </button>
        </div>
      )}

      {loading && (
        <div className="dsh-wsa-list">
          <div className="dsh-wsa-row">
            <div className="dsh-wsa-row-body">
              <div className="dsh-wsa-row-label">正在读取远程访问状态…</div>
            </div>
          </div>
        </div>
      )}

      {data !== undefined && (
        <>
          <section className="dsh-wsa-group">
            <div className="dsh-wsa-group-head">
              <h2 className="dsh-wsa-group-title">访问地址</h2>
              <button type="button" className="dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm" onClick={reload}>
                刷新
              </button>
            </div>
            <div className="dsh-wsa-list">
              <div className="dsh-wsa-row-stack">
                <div className="dsh-wsa-row-main">
                  <div className="dsh-wsa-row-body">
                    <div className="dsh-wsa-row-label">
                      {data.publicUrl !== undefined ? '对外访问地址' : '当前访问地址'}
                    </div>
                    <p className="dsh-wsa-row-desc">
                      <code className="dsh-wsa-code">{base?.href ?? '无法解析访问地址'}</code>
                    </p>
                    {baseWarning !== undefined && (
                      <p className="dsh-wsa-access-warning">{baseWarning}</p>
                    )}
                    {httpWarning && (
                      <p className="dsh-wsa-access-warning">
                        当前为 HTTP 明文连接，登录凭据会明文传输；请仅在可信局域网使用，或配置 HTTPS。
                      </p>
                    )}
                  </div>
                  <div className="dsh-wsa-row-control">
                    <button
                      type="button"
                      className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                      disabled={base === undefined}
                      onClick={() => { if (base !== undefined) void copy('address', base.href, '已复制访问地址。') }}
                    >
                      复制地址
                    </button>
                  </div>
                </div>
                {notice?.area === 'address' && <Notice notice={notice} />}
              </div>
            </div>
          </section>

          <section className="dsh-wsa-group">
            <h2 className="dsh-wsa-group-title">一次性登录</h2>
            <div className="dsh-wsa-list">
              <div className="dsh-wsa-row-stack">
                <div className="dsh-wsa-row-main">
                  <div className="dsh-wsa-row-body">
                    <div className="dsh-wsa-row-label">二维码 / 登录链接</div>
                    <p className="dsh-wsa-row-desc">
                      在另一台设备的浏览器中扫码或打开链接即可登录一次；邀请只能使用一次，默认 2 分钟内有效。
                    </p>
                    {registrationPending && (
                      <p className="dsh-wsa-row-hint">尚未设置管理员账号，无法生成登录邀请。</p>
                    )}
                    {!usableBase && !registrationPending && (
                      <p className="dsh-wsa-row-hint">当前访问地址无法供另一台设备使用，请先修正访问地址。</p>
                    )}
                  </div>
                  <div className="dsh-wsa-row-control">
                    {invite !== undefined && (
                      <button
                        type="button"
                        className="dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm"
                        disabled={busy !== null}
                        onClick={() => { void cancelInvite() }}
                      >
                        取消
                      </button>
                    )}
                    <button
                      type="button"
                      className="dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm"
                      disabled={busy !== null || !usableBase || registrationPending}
                      onClick={() => { void generateInvite() }}
                    >
                      {busy === 'invite' ? '生成中…' : invite !== undefined ? '重新生成' : '生成二维码'}
                    </button>
                  </div>
                </div>

                {invite !== undefined && (
                  <div className="dsh-wsa-invite">
                    <div className="dsh-wsa-invite-qr" role="img" aria-label="一次性登录二维码">
                      <QRCodeSVG
                        value={invite.url}
                        size={196}
                        marginSize={3}
                        level="M"
                        bgColor="#ffffff"
                        fgColor="#111111"
                        aria-hidden="true"
                      />
                    </div>
                    <div className="dsh-wsa-invite-body">
                      <p className="dsh-wsa-invite-countdown">
                        有效期还剩 <strong>{formatRemaining(remainingMs)}</strong>，只能使用一次。
                      </p>
                      <div className="dsh-wsa-invite-linkrow">
                        <code className="dsh-wsa-invite-link">{invite.url}</code>
                        <button
                          type="button"
                          className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                          onClick={() => { void copy('invite', invite.url, '已复制一次性登录链接。') }}
                        >
                          复制登录链接
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {notice?.area === 'invite' && <Notice notice={notice} />}
              </div>
            </div>
          </section>

          <section className="dsh-wsa-group">
            <div className="dsh-wsa-group-head">
              <h2 className="dsh-wsa-group-title">配对申请</h2>
              <button type="button" className="dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm" onClick={reloadPairing}>
                刷新
              </button>
            </div>
            {notice?.area === 'pairing' && <Notice notice={notice} />}
            <div className="dsh-wsa-list">
              <div className="dsh-wsa-row-stack">
                <div className="dsh-wsa-row-main">
                  <div className="dsh-wsa-row-body">
                    <div className="dsh-wsa-row-label">待审批的配对申请</div>
                    <p className="dsh-wsa-row-desc">
                      在另一台设备的登录页点击「申请设备配对」，核对两端显示相同的配对码后再批准；配对申请 5 分钟内有效，批准后该浏览器会直接登录。
                    </p>
                    {registrationPending && (
                      <p className="dsh-wsa-row-hint">尚未设置管理员账号，无法处理配对申请。</p>
                    )}
                    {pairingError !== undefined && (
                      <div className="dsh-wsa-notice dsh-wsa-notice--error" role="alert">
                        <span>{pairingError}</span>
                        <button type="button" className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm" onClick={reloadPairing}>
                          重试
                        </button>
                      </div>
                    )}
                    {pairing !== undefined && pairing.requests.length > 0 && (
                      <p className="dsh-wsa-access-warning">
                        批准后，该浏览器将获得此应用的完整访问权限，也可以批准其他设备。请确认配对码与对方屏幕一致。
                      </p>
                    )}
                  </div>
                </div>
              </div>
              {pairing !== undefined && pairing.requests.length === 0 && (
                <div className="dsh-wsa-row">
                  <div className="dsh-wsa-row-body">
                    <div className="dsh-wsa-row-label">当前没有待审批的配对申请</div>
                    <p className="dsh-wsa-row-desc">另一台设备在登录页发起配对后，这里会显示配对码与来源 IP。</p>
                  </div>
                </div>
              )}
              {pairing !== undefined && pairing.requests.map(request => (
                <div key={request.id} className="dsh-wsa-row">
                  <div className="dsh-wsa-row-body">
                    <div className="dsh-wsa-device-title">
                      <code className="dsh-wsa-pairing-code">{formatPairingCode(request.code)}</code>
                      <span className="dsh-wsa-tag dsh-wsa-tag--current">等待批准</span>
                    </div>
                    <p className="dsh-wsa-row-desc">
                      来源 IP {request.sourceIp ?? '未知'} · 剩余约 {formatRemaining(pairingRemainingMs(request))}
                    </p>
                  </div>
                  <div className="dsh-wsa-row-control">
                    <span className="dsh-wsa-btn-group">
                      <button
                        type="button"
                        className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                        disabled={pairingBusy !== undefined || busy !== null}
                        onClick={() => { void decidePairing(request, 'deny') }}
                      >
                        拒绝
                      </button>
                      <button
                        type="button"
                        className="dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm"
                        disabled={pairingBusy !== undefined || busy !== null}
                        onClick={() => { void decidePairing(request, 'allow') }}
                      >
                        {pairingBusy === request.id ? '处理中…' : '批准'}
                      </button>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="dsh-wsa-group">
            <div className="dsh-wsa-group-head">
              <h2 className="dsh-wsa-group-title">设备管理</h2>
              <button type="button" className="dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm" onClick={reload}>
                刷新
              </button>
            </div>
            {notice?.area === 'devices' && <Notice notice={notice} />}
            <div className="dsh-wsa-list">
              {data.devices.length === 0
                ? (
                    <div className="dsh-wsa-row">
                      <div className="dsh-wsa-row-body">
                        <div className="dsh-wsa-row-label">暂无可管理的登录设备</div>
                        <p className="dsh-wsa-row-desc">使用管理员账号登录后，会话会出现在这里。</p>
                      </div>
                    </div>
                  )
                : data.devices.map((device) => {
                    const loopback = device.origin === 'loopback'
                    return (
                      <div key={device.id} className="dsh-wsa-row">
                        <div className="dsh-wsa-row-body">
                          <div className="dsh-wsa-device-title">
                            <span className="dsh-wsa-row-label">{deviceLabel(device)}</span>
                            {device.current && <span className="dsh-wsa-tag dsh-wsa-tag--current">当前设备</span>}
                            {loopback && <span className="dsh-wsa-tag dsh-wsa-tag--loopback">本机免登录</span>}
                            <span className={`dsh-wsa-tag ${device.online ? 'dsh-wsa-tag--online' : 'dsh-wsa-tag--offline'}`}>
                              {device.online ? '在线' : '离线'}
                            </span>
                          </div>
                          <p className="dsh-wsa-row-desc">{deviceMeta(device)}</p>
                        </div>
                        <div className="dsh-wsa-row-control">
                          {!device.current && !loopback && (
                            confirmingDevice === device.id
                              ? (
                                  <span className="dsh-wsa-btn-group">
                                    <button
                                      type="button"
                                      className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                                      aria-label={`取消退出 ${deviceLabel(device)}`}
                                      onClick={() => setConfirmingDevice(undefined)}
                                    >
                                      取消
                                    </button>
                                    <button
                                      type="button"
                                      className="dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm"
                                      aria-label={`确认退出 ${deviceLabel(device)}`}
                                      disabled={busy !== null}
                                      onClick={() => { void revokeDevice(device) }}
                                    >
                                      确认退出
                                    </button>
                                  </span>
                                )
                              : (
                                  <button
                                    type="button"
                                    className="dsh-wsa-btn dsh-wsa-btn--danger-outline dsh-wsa-btn--sm"
                                    aria-label={`退出 ${deviceLabel(device)} 的登录`}
                                    disabled={busy !== null}
                                    onClick={() => setConfirmingDevice(device.id)}
                                  >
                                    退出登录
                                  </button>
                                )
                          )}
                        </div>
                      </div>
                    )
                  })}
            </div>
            {adopted && (
              <p className="dsh-wsa-row-hint">
                已将当前浏览器纳入会话管理；如在线状态未更新，请刷新页面。
              </p>
            )}
            {data.devices.some(device => device.origin === 'loopback') && (
              <p className="dsh-wsa-row-hint">
                标有「本机免登录」的设备不会在此退出；如需强制本机登录，请到「账号与安全」开启「本机登录校验」。
              </p>
            )}
            {!data.currentManaged && (
              <p className="dsh-wsa-row-hint">
                当前浏览器的会话尚未纳入受管范围；刷新页面或重新登录后可在此管理或退出本设备。
              </p>
            )}
          </section>
        </>
      )}
    </div>
  )
}
