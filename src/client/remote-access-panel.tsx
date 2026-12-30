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
import { formatDateTime, localeFetchHeaders, t as translate, useT, useUiLocale, type UiLocale } from './i18n.ts'

interface RemoteDevice {
  id: string
  browser?: string
  browserVersion?: string
  platform?: string
  platformVersion?: string
  model?: string
  kind?: 'phone' | 'tablet' | 'desktop' | 'browser'
  deviceId?: string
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

function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function shortVer(version: string | undefined): string | undefined {
  if (version === undefined || version === '') return undefined
  const parts = version.split('.')
  if (parts.length <= 2) return version
  return parts[1] === '0' ? parts[0] : `${parts[0]}.${parts[1]}`
}

function deviceLabel(device: RemoteDevice, locale?: UiLocale): string {
  const browserVer = shortVer(device.browserVersion)
  const browser = device.browser !== undefined && device.browser !== ''
    ? (browserVer !== undefined ? `${device.browser} ${browserVer}` : device.browser)
    : ''
  const platformVer = shortVer(device.platformVersion)
  const platform = device.platform !== undefined && device.platform !== ''
    ? (platformVer !== undefined ? `${device.platform} ${platformVer}` : device.platform)
    : ''
  const model = device.model ?? ''
  if (model !== '' && browser !== '') return `${model} · ${browser}`
  if (model !== '' && platform !== '') return `${model} · ${platform}`
  if (browser !== '' && platform !== '') return `${browser} · ${platform}`
  if (browser !== '') return browser
  if (platform !== '') return platform
  if (model !== '') return model
  return translate('remote.deviceUnknown', undefined, locale)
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
export function deviceMeta(
  device: DeviceMetaInput,
  format: (ms: number) => string = formatDateTime,
  locale?: UiLocale,
): string {
  const who = device.current
    ? translate('remote.deviceWhoCurrent', undefined, locale)
    : device.origin === 'loopback'
      ? translate('remote.deviceWhoLoopback', undefined, locale)
      : translate('remote.deviceWhoOther', undefined, locale)
  if (device.origin === 'loopback') {
    return translate('remote.deviceMetaLoopback', { who, created: format(device.createdAt) }, locale)
  }
  return translate('remote.deviceMetaNormal', { who, created: format(device.createdAt), expires: format(device.expiresAt) }, locale)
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
  const locale = useUiLocale()
  const t = useT()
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
        const res = await fetch('/api/remote/access', { cache: 'no-store', headers: localeFetchHeaders(), signal: controller.signal })
        if (res.status === 401) {
          if (!cancelled) setLoadError(translate('remote.loadExpired', undefined, locale))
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
          setLoadError(translate('remote.loadTimeout', undefined, locale))
          return
        }
        setLoadError(translate('remote.loadFailed', undefined, locale))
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
  }, [active, reloadToken, locale])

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
      showNotice({ area: 'invite', kind: 'info', text: translate('remote.inviteExpired', undefined, locale) })
    }, Math.max(0, invite.expiresAt - Date.now()))
    return () => { window.clearTimeout(timeout) }
  }, [invite, showNotice, locale])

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
        const res = await fetch('/api/remote/pairing', { cache: 'no-store', headers: localeFetchHeaders(), signal: controller.signal })
        if (cancelled) return
        if (res.status === 401) {
          setPairing(undefined)
          setPairingError(translate('remote.loadExpired', undefined, locale))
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
          setPairingError(translate('remote.pairingLoadTimeout', undefined, locale))
        } else {
          setPairingError(translate('remote.pairingLoadFailed', undefined, locale))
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
  }, [active, pairingReload, locale])

  const base = normalizeBase(data?.publicUrl ?? '') ?? baseFromLocation()
  const usableBase = base !== undefined && !isUnusableHost(base.hostname)
  const baseWarning = base === undefined
    ? t('remote.addressUnparsed')
    : !usableBase
      ? t('remote.addressUnusable')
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
        headers: localeFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ id: request.id, decision }),
        signal: controller.signal,
      })
      const body = await res.json().catch(() => ({})) as { result?: unknown; error?: unknown }
      if (!res.ok || typeof body.result !== 'string') {
        showNotice({
          area: 'pairing',
          kind: 'error',
          text: typeof body.error === 'string' ? body.error : translate('remote.pairingDecideFailed', undefined, locale),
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
          text: translate(body.result === 'approved' ? 'remote.pairingApproved' : 'remote.pairingDenied', undefined, locale),
        })
      } else {
        showNotice({ area: 'pairing', kind: 'info', text: translate('remote.pairingGone', undefined, locale) })
      }
      setPairingReload(value => value + 1)
    } catch {
      showNotice({ area: 'pairing', kind: 'error', text: translate('remote.pairingDecideFailed', undefined, locale) })
      setPairingReload(value => value + 1)
    } finally {
      window.clearTimeout(timeout)
      setPairingBusy(undefined)
    }
  }, [busy, pairingBusy, showNotice, locale])

  const generateInvite = useCallback(async () => {
    if (busy !== null || !usableBase || base === undefined || registrationPending) return
    setBusy('invite')
    showNotice(undefined)
    try {
      const res = await fetch('/api/remote/invite', {
        method: 'POST',
        headers: localeFetchHeaders({ 'content-type': 'application/json' }),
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
          text: typeof body.error === 'string' ? body.error : translate('remote.inviteCreateFailed', undefined, locale),
        })
        return
      }
      const url = new URL('login', base).href + '#invite=' + body.token
      setInvite({ url, expiresAt: Date.now() + body.ttlMs })
      setNow(Date.now())
      setConfirmingDevice(undefined)
    } catch {
      showNotice({ area: 'invite', kind: 'error', text: translate('remote.inviteCreateFailed', undefined, locale) })
    } finally {
      setBusy(null)
    }
  }, [busy, usableBase, base, registrationPending, showNotice, locale])

  const cancelInvite = useCallback(async () => {
    if (busy !== null) return
    setBusy('cancel')
    try {
      const res = await fetch('/api/remote/invite/cancel', {
        method: 'POST',
        headers: localeFetchHeaders({ 'content-type': 'application/json' }),
        body: '{}',
      })
      if (!res.ok) {
        showNotice({ area: 'invite', kind: 'error', text: translate('remote.inviteCancelFailed', undefined, locale) })
        return
      }
      setInvite(undefined)
      showNotice({ area: 'invite', kind: 'info', text: translate('remote.inviteCancelled', undefined, locale) })
    } catch {
      showNotice({ area: 'invite', kind: 'error', text: translate('remote.inviteCancelFailed', undefined, locale) })
    } finally {
      setBusy(null)
    }
  }, [busy, showNotice, locale])

  const copy = useCallback(async (area: AccessNoticeState['area'], text: string, success: string) => {
    const copied = await copyText(text)
    showNotice({
      area,
      kind: copied ? 'success' : 'error',
      text: copied ? success : translate('remote.copyFailed', undefined, locale),
    })
  }, [showNotice, locale])

  const revokeDevice = useCallback(async (device: RemoteDevice) => {
    if (busy !== null) return
    setBusy('revoke')
    setConfirmingDevice(undefined)
    try {
      const res = await fetch('/api/remote/devices/revoke', {
        method: 'POST',
        headers: localeFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ id: device.id }),
      })
      const body = await res.json().catch(() => ({})) as { error?: unknown }
      if (!res.ok) {
        showNotice({
          area: 'devices',
          kind: 'error',
          text: typeof body.error === 'string' ? body.error : translate('remote.deviceLogoutFailed', undefined, locale),
        })
        return
      }
      showNotice({ area: 'devices', kind: 'success', text: translate('remote.deviceLogoutOk', { device: deviceLabel(device, locale) }, locale) })
      reload()
    } catch {
      showNotice({ area: 'devices', kind: 'error', text: translate('remote.deviceLogoutFailed', undefined, locale) })
    } finally {
      setBusy(null)
    }
  }, [busy, reload, showNotice, locale])

  const loading = data === undefined && loadError === undefined
  const remainingMs = invite === undefined ? 0 : invite.expiresAt - now

  return (
    <div className="dsh-wsa-access">
      {loadError !== undefined && (
        <div className="dsh-wsa-notice dsh-wsa-notice--error" role="alert">
          <span>{loadError}</span>
          <button type="button" className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm" onClick={reload}>
            {t('common.retry')}
          </button>
        </div>
      )}

      {loading && (
        <div className="dsh-wsa-list">
          <div className="dsh-wsa-row">
            <div className="dsh-wsa-row-body">
              <div className="dsh-wsa-row-label">{t('remote.loading')}</div>
            </div>
          </div>
        </div>
      )}

      {data !== undefined && (
        <>
          <section className="dsh-wsa-group">
            <div className="dsh-wsa-group-head">
              <h2 className="dsh-wsa-group-title">{t('remote.addressTitle')}</h2>
              <button type="button" className="dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm" onClick={reload}>
                {t('common.refresh')}
              </button>
            </div>
            <div className="dsh-wsa-list">
              <div className="dsh-wsa-row-stack">
                <div className="dsh-wsa-row-main">
                  <div className="dsh-wsa-row-body">
                    <div className="dsh-wsa-row-label">
                      {data.publicUrl !== undefined ? t('remote.addressPublic') : t('remote.addressCurrent')}
                    </div>
                    <p className="dsh-wsa-row-desc">
                      <code className="dsh-wsa-code">{base?.href ?? t('remote.addressUnparsed')}</code>
                    </p>
                    {baseWarning !== undefined && (
                      <p className="dsh-wsa-access-warning">{baseWarning}</p>
                    )}
                    {httpWarning && (
                      <p className="dsh-wsa-access-warning">
                        {t('remote.addressHttpWarn')}
                      </p>
                    )}
                  </div>
                  <div className="dsh-wsa-row-control">
                    <button
                      type="button"
                      className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                      disabled={base === undefined}
                      onClick={() => { if (base !== undefined) void copy('address', base.href, t('remote.addressCopied')) }}
                    >
                      {t('remote.addressCopy')}
                    </button>
                  </div>
                </div>
                {notice?.area === 'address' && <Notice notice={notice} />}
              </div>
            </div>
          </section>

          <section className="dsh-wsa-group">
            <h2 className="dsh-wsa-group-title">{t('remote.inviteTitle')}</h2>
            <div className="dsh-wsa-list">
              <div className="dsh-wsa-row-stack">
                <div className="dsh-wsa-row-main">
                  <div className="dsh-wsa-row-body">
                    <div className="dsh-wsa-row-label">{t('remote.inviteLabel')}</div>
                    <p className="dsh-wsa-row-desc">
                      {t('remote.inviteDesc')}
                    </p>
                    {registrationPending && (
                      <p className="dsh-wsa-row-hint">{t('remote.inviteNeedsAdmin')}</p>
                    )}
                    {!usableBase && !registrationPending && (
                      <p className="dsh-wsa-row-hint">{t('remote.inviteBadAddress')}</p>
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
                        {t('common.cancel')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm"
                      disabled={busy !== null || !usableBase || registrationPending}
                      onClick={() => { void generateInvite() }}
                    >
                      {busy === 'invite' ? t('remote.inviteGenerating') : invite !== undefined ? t('remote.inviteRegenerate') : t('remote.inviteGenerate')}
                    </button>
                  </div>
                </div>

                {invite !== undefined && (
                  <div className="dsh-wsa-invite">
                    <div className="dsh-wsa-invite-qr" role="img" aria-label={t('remote.inviteQrAria')}>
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
                        {(() => {
                          const [before = '', after = ''] = translate('remote.inviteRemaining', { remaining: '\u0000' }, locale).split('\u0000')
                          return <>{before}<strong>{formatRemaining(remainingMs)}</strong>{after}</>
                        })()}
                      </p>
                      <div className="dsh-wsa-invite-linkrow">
                        <code className="dsh-wsa-invite-link">{invite.url}</code>
                        <button
                          type="button"
                          className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                          onClick={() => { void copy('invite', invite.url, t('remote.inviteCopied')) }}
                        >
                          {t('remote.inviteCopy')}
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
              <h2 className="dsh-wsa-group-title">{t('remote.pairingTitle')}</h2>
              <button type="button" className="dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm" onClick={reloadPairing}>
                {t('common.refresh')}
              </button>
            </div>
            {notice?.area === 'pairing' && <Notice notice={notice} />}
            <div className="dsh-wsa-list">
              <div className="dsh-wsa-row-stack">
                <div className="dsh-wsa-row-main">
                  <div className="dsh-wsa-row-body">
                    <div className="dsh-wsa-row-label">{t('remote.pairingLabel')}</div>
                    <p className="dsh-wsa-row-desc">
                      {t('remote.pairingDesc')}
                    </p>
                    {registrationPending && (
                      <p className="dsh-wsa-row-hint">{t('remote.pairingNeedsAdmin')}</p>
                    )}
                    {pairingError !== undefined && (
                      <div className="dsh-wsa-notice dsh-wsa-notice--error" role="alert">
                        <span>{pairingError}</span>
                        <button type="button" className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm" onClick={reloadPairing}>
                          {t('common.retry')}
                        </button>
                      </div>
                    )}
                    {pairing !== undefined && pairing.requests.length > 0 && (
                      <p className="dsh-wsa-access-warning">
                        {t('remote.pairingWarn')}
                      </p>
                    )}
                  </div>
                </div>
              </div>
              {pairing !== undefined && pairing.requests.length === 0 && (
                <div className="dsh-wsa-row">
                  <div className="dsh-wsa-row-body">
                    <div className="dsh-wsa-row-label">{t('remote.pairingEmptyTitle')}</div>
                    <p className="dsh-wsa-row-desc">{t('remote.pairingEmptyDesc')}</p>
                  </div>
                </div>
              )}
              {pairing !== undefined && pairing.requests.map(request => (
                <div key={request.id} className="dsh-wsa-row">
                  <div className="dsh-wsa-row-body">
                    <div className="dsh-wsa-device-title">
                      <code className="dsh-wsa-pairing-code">{formatPairingCode(request.code)}</code>
                      <span className="dsh-wsa-tag dsh-wsa-tag--current">{t('remote.pairingWaiting')}</span>
                    </div>
                    <p className="dsh-wsa-row-desc">
                      {t('remote.pairingMeta', {
                        ip: request.sourceIp ?? t('remote.pairingUnknownIp'),
                        remaining: formatRemaining(pairingRemainingMs(request)),
                      })}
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
                        {t('remote.pairingDeny')}
                      </button>
                      <button
                        type="button"
                        className="dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm"
                        disabled={pairingBusy !== undefined || busy !== null}
                        onClick={() => { void decidePairing(request, 'allow') }}
                      >
                        {pairingBusy === request.id ? t('remote.pairingProcessing') : t('remote.pairingApprove')}
                      </button>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="dsh-wsa-group">
            <div className="dsh-wsa-group-head">
              <h2 className="dsh-wsa-group-title">{t('remote.devicesTitle')}</h2>
              <button type="button" className="dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm" onClick={reload}>
                {t('common.refresh')}
              </button>
            </div>
            {notice?.area === 'devices' && <Notice notice={notice} />}
            <div className="dsh-wsa-list">
              {data.devices.length === 0
                ? (
                    <div className="dsh-wsa-row">
                      <div className="dsh-wsa-row-body">
                        <div className="dsh-wsa-row-label">{t('remote.devicesEmptyTitle')}</div>
                        <p className="dsh-wsa-row-desc">{t('remote.devicesEmptyDesc')}</p>
                      </div>
                    </div>
                  )
                : data.devices.map((device) => {
                    const loopback = device.origin === 'loopback'
                    const label = deviceLabel(device, locale)
                    return (
                      <div key={device.id} className="dsh-wsa-row">
                        <div className="dsh-wsa-row-body">
                          <div className="dsh-wsa-device-title">
                            <span className="dsh-wsa-row-label">{label}</span>
                            {device.current && <span className="dsh-wsa-tag dsh-wsa-tag--current">{t('remote.deviceCurrent')}</span>}
                            {loopback && <span className="dsh-wsa-tag dsh-wsa-tag--loopback">{t('remote.deviceLoopbackTag')}</span>}
                            <span className={`dsh-wsa-tag ${device.online ? 'dsh-wsa-tag--online' : 'dsh-wsa-tag--offline'}`}>
                              {device.online ? t('remote.deviceOnline') : t('remote.deviceOffline')}
                            </span>
                          </div>
                          <p className="dsh-wsa-row-desc">{deviceMeta(device, ms => formatDateTime(ms, locale), locale)}</p>
                        </div>
                        <div className="dsh-wsa-row-control">
                          {!device.current && !loopback && (
                            confirmingDevice === device.id
                              ? (
                                  <span className="dsh-wsa-btn-group">
                                    <button
                                      type="button"
                                      className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                                      aria-label={t('remote.deviceCancelLogoutAria', { device: label })}
                                      onClick={() => setConfirmingDevice(undefined)}
                                    >
                                      {t('common.cancel')}
                                    </button>
                                    <button
                                      type="button"
                                      className="dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm"
                                      aria-label={t('remote.deviceConfirmLogoutAria', { device: label })}
                                      disabled={busy !== null}
                                      onClick={() => { void revokeDevice(device) }}
                                    >
                                      {t('remote.deviceConfirmLogout')}
                                    </button>
                                  </span>
                                )
                              : (
                                  <button
                                    type="button"
                                    className="dsh-wsa-btn dsh-wsa-btn--danger-outline dsh-wsa-btn--sm"
                                    aria-label={t('remote.deviceLogoutAria', { device: label })}
                                    disabled={busy !== null}
                                    onClick={() => setConfirmingDevice(device.id)}
                                  >
                                    {t('remote.deviceLogout')}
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
                {t('remote.adoptedNotice')}
              </p>
            )}
            {data.devices.some(device => device.origin === 'loopback') && (
              <p className="dsh-wsa-row-hint">
                {t('remote.loopbackHint')}
              </p>
            )}
            {!data.currentManaged && (
              <p className="dsh-wsa-row-hint">
                {t('remote.unmanagedHint')}
              </p>
            )}
          </section>
        </>
      )}
    </div>
  )
}
