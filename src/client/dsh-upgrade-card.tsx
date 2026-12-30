/**
 * DSH host upgrade card for the settings panel ("远程&认证" → "更新与服务").
 *
 * Reads the protected `/api/dsh-upgrade/*` endpoints through
 * `DshUpgradeClient`. A confirmed upgrade starts a detached worker after the
 * server exits, so the card hands the tab-wide busy lock to a reconnect poller:
 * it waits for `/api/dsh-upgrade/status` to report no active upgrade, then
 * reloads so the refreshed card shows the new version or the rolled-back
 * outcome. All reads are prefetched at bundle load like the rest of the tab.
 */

import type { ReactElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { getUiLocale, localeFetchHeaders, t as translate, useT, useUiLocale, type MessageKey, type UiLocale } from './i18n.ts'
import type { DshUpgradeCheckState, DshUpgradeReason } from '../dsh-upgrade.ts'
import type { DshUpgradeRecord } from '../dsh-upgrade-journal.ts'
import { isConfirmedWebAuthUnauthorized } from './restart-card.tsx'
import {
  DSH_UPGRADE_STATUS_PATH,
  DshUpgradeClient,
  formatNodeWarning,
  formatPluginIncompatibleReason,
  isDshUpgradeTerminalPhase,
  parseDshUpgradeStatusState,
  type DshUpgradeApplyOutcome,
} from './dsh-upgrade-store.ts'

/** Prefetch carrier shape matching `Prefetch<T>` in `src/client/index.tsx`. */
export type DshUpgradeFetchResult = { body?: DshUpgradeCheckState } | { failed: true }

export type DshUpgradePrefetch = {
  settled?: DshUpgradeFetchResult
  pending?: Promise<DshUpgradeFetchResult>
}

export type DshUpgradeCardProps = {
  /** One-shot prefetch taker created at module load in `src/client/index.tsx`. */
  takePrefetch: () => DshUpgradePrefetch
  /** Whether another section action is currently busy. */
  disabled: boolean
  /** Reports when this card starts or stops holding the tab-wide busy lock. */
  onBusyChange: (busy: boolean) => void
  /** Reports whether a safe host upgrade is available (drives the tab NEW badge). */
  onUpdateAvailable?: (available: boolean) => void
}

const client = new DshUpgradeClient()

/** Initial delay before polling the server after an upgrade starts. */
const INITIAL_POLL_DELAY_MS = 2000
/** Delay between consecutive recovery poll requests. */
const POLL_INTERVAL_MS = 1500
/** Per-request timeout for recovery polling. */
const POLL_REQUEST_TIMEOUT_MS = 2500
/** Overall recovery window before giving up and unlocking the UI. */
const POLL_TIMEOUT_MS = 15 * 60 * 1000

type Notice = { kind: 'error' | 'warning' | 'info'; text: string }

const REASON_KEYS: Partial<Record<DshUpgradeReason, MessageKey>> = {
  missing_app_exit: 'dshUpgrade.reason.missingAppExit',
  random_port: 'dshUpgrade.reason.randomPort',
  exit_mode: 'dshUpgrade.reason.exitMode',
  no_install_anchor: 'dshUpgrade.reason.noInstallAnchor',
  unreadable_install: 'dshUpgrade.reason.unreadableInstall',
  linked_install: 'dshUpgrade.reason.linkedInstall',
  unmanaged_install: 'dshUpgrade.reason.unmanagedInstall',
  restart_in_progress: 'dshUpgrade.reason.restartInProgress',
  plugin_update_in_progress: 'dshUpgrade.reason.pluginUpdateInProgress',
  'plugin-manifest-unreadable': 'dshUpgrade.reason.pluginManifestUnreadable',
  no_plugin_manager: 'dshUpgrade.reason.noPluginManager',
  no_registry: 'dshUpgrade.reason.noRegistry',
  'host-version-unavailable': 'dshUpgrade.reason.hostVersionUnavailable',
}

function reasonText(reason: DshUpgradeReason | undefined, state: DshUpgradeCheckState | undefined, locale: UiLocale): string | undefined {
  if (reason === undefined) return undefined
  if (reason === 'plugin-incompatible') {
    return formatPluginIncompatibleReason(state, locale)
  }
  if (reason === 'rollback-unavailable') {
    return translate('dshUpgrade.reason.currentVersionMissing', { version: state?.current === undefined ? '' : ` v${state.current}` }, locale)
  }
  if (reason === 'target-unavailable') {
    return translate('dshUpgrade.reason.targetVersionMissing', { version: state?.latest === undefined ? '' : ` v${state.latest}` }, locale)
  }
  const key = REASON_KEYS[reason]
  return key !== undefined ? translate(key, undefined, locale) : undefined
}

function describeState(state: DshUpgradeCheckState, locale: UiLocale): { text: string; tone: 'primary' | 'success' | 'error' | 'muted' } {
  const channel = state.channel === 'next' ? 'next' : state.channel === 'latest' ? 'latest' : translate('dshUpgrade.channelOfficial', undefined, locale)
  switch (state.status) {
    case 'current':
      return { text: translate('dshUpgrade.upToDate', { version: state.latest ?? state.current, channel }, locale), tone: 'success' }
    case 'available':
      return { text: translate('dshUpgrade.available', { latest: state.latest ?? '', current: state.current, channel }, locale), tone: 'primary' }
    case 'blocked':
      return { text: translate('dshUpgrade.blocked', { latest: state.latest ?? '', reason: reasonText(state.reason, state, locale) ?? state.message ?? translate('dshUpgrade.blockedFallback', undefined, locale) }, locale), tone: 'error' }
    case 'unsupported':
      return { text: reasonText(state.reason, state, locale) ?? state.message ?? translate('dshUpgrade.unsupportedFallback', undefined, locale), tone: 'primary' }
    case 'applying':
      return { text: translate('dshUpgrade.applying', undefined, locale), tone: 'primary' }
    case 'busy':
      return {
        text: translate(state.reason === 'plugin_update_in_progress' ? 'dshUpgrade.reason.pluginUpdateInProgress' : 'dshUpgrade.reason.restartInProgress', undefined, locale),
        tone: 'muted',
      }
    case 'failed':
      return { text: state.message !== undefined ? translate('dshUpgrade.errorWithMessage', { message: state.message }, locale) : translate('dshUpgrade.error', undefined, locale), tone: 'error' }
  }
}

function toneClass(tone: 'primary' | 'success' | 'error' | 'muted'): string {
  return tone === 'primary' ? '' : `dsh-wsa-status-text--${tone}`
}

function terminalBanner(record: DshUpgradeRecord | undefined, locale: UiLocale): { tone: 'success' | 'warning' | 'error'; title: string; detail?: string } | undefined {
  if (record === undefined || !isDshUpgradeTerminalPhase(record.phase)) return undefined
  if (record.phase === 'succeeded') {
    return { tone: 'success', title: translate('dshUpgrade.result.succeeded', { from: record.from, to: record.to }, locale) }
  }
  if (record.phase === 'rolled-back') {
    return {
      tone: 'warning',
      title: translate('dshUpgrade.result.rolledBack', { to: record.to, from: record.from }, locale),
      ...(record.message === undefined ? {} : { detail: record.message }),
    }
  }
  switch (record.failure) {
    case 'parent-timeout':
      return {
        tone: 'error',
        title: translate('dshUpgrade.result.parentTimeoutTitle', { to: record.to }, locale),
        detail: translate('dshUpgrade.result.parentTimeoutDetail', undefined, locale),
      }
    case 'worker-start':
      return {
        tone: 'error',
        title: translate('dshUpgrade.result.workerStartTitle', { to: record.to }, locale),
        detail: record.message ?? translate('dshUpgrade.result.workerStartDetail', undefined, locale),
      }
    case 'target-not-stopped':
      return {
        tone: 'error',
        title: translate('dshUpgrade.result.targetNotStoppedTitle', { to: record.to }, locale),
        ...(record.message === undefined ? {} : { detail: record.message }),
      }
    case 'rollback-failed':
      return {
        tone: 'error',
        title: translate('dshUpgrade.result.rollbackFailedTitle', { to: record.to }, locale),
        detail: translate('dshUpgrade.result.rollbackFailedDetail', { message: record.message ?? translate('dshUpgrade.result.rollbackFailedFallback', undefined, locale) }, locale),
      }
    case 'worker-error':
      return {
        tone: 'error',
        title: translate('dshUpgrade.result.unknownTitle', { to: record.to }, locale),
        ...(record.message === undefined ? {} : { detail: record.message }),
      }
    case 'worker-lost':
      return {
        tone: 'error',
        title: translate('dshUpgrade.result.workerLostTitle', { to: record.to }, locale),
        detail: record.message ?? translate('dshUpgrade.result.workerLostDetail', undefined, locale),
      }
    default:
      return {
        tone: 'error',
        title: translate('dshUpgrade.result.failedTitle', { to: record.to }, locale),
        detail: record.message ?? translate('dshUpgrade.result.failedDetail', undefined, locale),
      }
  }
}

function refusalText(outcome: Extract<DshUpgradeApplyOutcome, { kind: 'refused' }>, state: DshUpgradeCheckState | undefined, locale: UiLocale): string {
  if (outcome.error === 'upgrade_in_progress') return translate('dshUpgrade.applyErr.upgradeInProgress', undefined, locale)
  if (outcome.error === 'restart_in_progress') return translate('dshUpgrade.applyErr.restartInProgress', undefined, locale)
  if (outcome.error === 'version_changed') return translate('dshUpgrade.applyErr.versionChanged', undefined, locale)
  if (outcome.error === 'version_not_newer') return translate('dshUpgrade.applyErr.versionNotNewer', undefined, locale)
  if (outcome.error === 'invalid_version') return translate('dshUpgrade.applyErr.invalidVersion', undefined, locale)
  if (outcome.reason !== undefined) {
    const text = reasonText(outcome.reason, state, locale)
    if (text !== undefined) return text
  }
  if (outcome.error === 'worker_spawn_failed' || outcome.error === 'journal_write_failed' || outcome.error === 'install_plan_failed') {
    return outcome.message !== undefined ? translate('dshUpgrade.applyErr.startFailedMsg', { message: outcome.message }, locale) : translate('dshUpgrade.applyErr.startFailed', undefined, locale)
  }
  if (outcome.error === 'worker_not_ready') return translate('dshUpgrade.applyErr.workerNotReady', undefined, locale)
  if (outcome.error === 'check_failed') {
    return outcome.message !== undefined ? translate('dshUpgrade.applyErr.checkFailedMsg', { message: outcome.message }, locale) : translate('dshUpgrade.applyErr.checkFailed', undefined, locale)
  }
  return outcome.message !== undefined ? translate('dshUpgrade.applyErr.rejectedMsg', { message: outcome.message }, locale) : translate('dshUpgrade.applyErr.rejected', undefined, locale)
}

/**
 * Renders the "DSH 升级" card with pre-flight status awareness, a confirm bar,
 * snapshotted upgrade outcomes, and recovery polling until the worker finishes.
 */
export function DshUpgradeCard({ takePrefetch, disabled, onBusyChange, onUpdateAvailable }: DshUpgradeCardProps): ReactElement {
  const locale = useUiLocale()
  const t = useT()
  const [prefetch] = useState(takePrefetch)
  const [state, setState] = useState<DshUpgradeCheckState | undefined>(() => {
    const settled = prefetch.settled
    return settled !== undefined && 'body' in settled && settled.body !== undefined ? settled.body : undefined
  })
  const [loadFailed, setLoadFailed] = useState<boolean>(() => {
    const settled = prefetch.settled
    return settled !== undefined && !('body' in settled && settled.body !== undefined)
  })
  const [loadError, setLoadError] = useState<string | undefined>(() => {
    const settled = prefetch.settled
    return settled !== undefined && !('body' in settled && settled.body !== undefined) ? client.lastError() : undefined
  })
  const [checking, setChecking] = useState(false)
  const [confirmApply, setConfirmApply] = useState(false)
  const [requesting, setRequesting] = useState(false)
  const [polling, setPolling] = useState(false)
  const [pollTimedOut, setPollTimedOut] = useState(false)
  const [dismissing, setDismissing] = useState(false)
  const [notice, setNotice] = useState<Notice | undefined>(undefined)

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

  const startPolling = useCallback(() => {
    if (pollingActiveRef.current || !mountedRef.current) return
    pollingActiveRef.current = true
    pollTimedOutRef.current = false
    setPollTimedOut(false)
    setConfirmApply(false)
    setRequesting(false)
    setPolling(true)
    setNotice(undefined)
    onBusyChange(true)

    const deadline = Date.now() + POLL_TIMEOUT_MS
    const failTimeout = (): void => {
      if (!pollingActiveRef.current || !mountedRef.current) return
      pollTimedOutRef.current = true
      cleanupPolling()
      setPolling(false)
      setPollTimedOut(true)
      onBusyChange(false)
      setNotice({ kind: 'error', text: translate('dshUpgrade.timeout', undefined, getUiLocale()) })
    }
    const scheduleNext = (delayMs: number): void => {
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
    const runPoll = async (): Promise<void> => {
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
        const res = await fetch(DSH_UPGRADE_STATUS_PATH, {
          credentials: 'same-origin',
          cache: 'no-store',
          headers: localeFetchHeaders(),
          signal: controller.signal,
        })
        if (!pollingActiveRef.current || !mountedRef.current) return
        if (res.status === 200) {
          let parsed
          try {
            parsed = parseDshUpgradeStatusState(await res.json())
          } catch {
            parsed = undefined
          }
          if (!pollingActiveRef.current || !mountedRef.current) return
          if (parsed !== undefined && !parsed.active) {
            cleanupPolling()
            window.location.reload()
            return
          }
        } else if (res.status === 401) {
          const contentType = res.headers.get('content-type')
          let body: unknown
          try {
            body = await res.json()
          } catch {
            body = undefined
          }
          if (!pollingActiveRef.current || !mountedRef.current) return
          if (isConfirmedWebAuthUnauthorized(res.status, contentType, body)) {
            cleanupPolling()
            window.location.reload()
            return
          }
        }
      } catch {
        // Server is down or the request timed out; keep polling.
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
    if (prefetch.settled !== undefined) return
    let cancelled = false
    if (prefetch.pending !== undefined) {
      void prefetch.pending.then((result) => {
        if (cancelled) return
        if ('body' in result && result.body !== undefined) {
          setState(result.body)
          setLoadFailed(false)
          setLoadError(undefined)
        } else {
          setLoadFailed(true)
          setLoadError(client.lastError())
        }
      })
    } else {
      void client.check().then((result) => {
        if (cancelled) return
        if (result !== undefined) {
          setState(result)
          setLoadFailed(false)
          setLoadError(undefined)
        } else {
          setLoadFailed(true)
          setLoadError(client.lastError())
        }
      })
    }
    return () => { cancelled = true }
  }, [prefetch.pending, prefetch.settled])

  useEffect(() => {
    onUpdateAvailable?.(state?.status === 'available')
    return () => { onUpdateAvailable?.(false) }
  }, [onUpdateAvailable, state?.status])

  useEffect(() => {
    if (state?.status === 'applying' && !pollTimedOut) startPolling()
  }, [pollTimedOut, state?.status, startPolling])

  const refresh = useCallback(async () => {
    setChecking(true)
    setNotice(undefined)
    setConfirmApply(false)
    try {
      const result = await client.check(true)
      if (result !== undefined) {
        setState(result)
        setLoadFailed(false)
        setLoadError(undefined)
        setPollTimedOut(false)
      } else if (state === undefined) {
        setLoadFailed(true)
        setLoadError(client.lastError())
      } else {
        const reason = client.lastError()
        const active = getUiLocale()
        setNotice({ kind: 'error', text: reason !== undefined ? translate('dshUpgrade.loadFailedReason', { reason }, active) : translate('dshUpgrade.loadFailed', undefined, active) })
      }
    } finally {
      setChecking(false)
    }
  }, [state])

  const startUpgrade = useCallback(async (version: string) => {
    if (requesting || pollingActiveRef.current) return
    setConfirmApply(false)
    setNotice(undefined)
    setRequesting(true)
    onBusyChange(true)
    try {
      const outcome = await client.apply(version)
      if (!mountedRef.current) return
      if (outcome.kind === 'accepted' || outcome.kind === 'unknown') {
        startPolling()
        return
      }
      setRequesting(false)
      onBusyChange(false)
        setNotice({ kind: 'error', text: refusalText(outcome, state, getUiLocale()) })
      void client.check(true).then((next) => {
        if (!mountedRef.current) return
        if (next !== undefined) {
          setState(next)
          setLoadFailed(false)
          setLoadError(undefined)
        }
      })
    } catch (error) {
      if (!mountedRef.current) return
      setRequesting(false)
      onBusyChange(false)
      setNotice({ kind: 'error', text: translate('dshUpgrade.applyFailed', { message: error instanceof Error ? error.message : String(error) }, getUiLocale()) })
    }
  }, [onBusyChange, requesting, startPolling, state])

  const dismissOutcome = useCallback(async () => {
    if (dismissing) return
    setDismissing(true)
    setNotice(undefined)
    try {
      const result = await client.dismiss()
      if (!mountedRef.current) return
      if (result.kind === 'cleared') {
        setState(previous => previous === undefined ? previous : { ...previous, upgrade: undefined })
        return
      }
      if (result.kind === 'active') {
        setNotice({ kind: 'warning', text: translate('dshUpgrade.dismissBusy', undefined, getUiLocale()) })
        return
      }
      const active = getUiLocale()
      setNotice({ kind: 'error', text: result.message !== undefined ? translate('dshUpgrade.dismissFailedMsg', { message: result.message }, active) : translate('dshUpgrade.dismissFailed', undefined, active) })
    } finally {
      if (mountedRef.current) setDismissing(false)
    }
  }, [dismissing])

  const locked = disabled || checking || requesting || polling || dismissing
    || (state?.status === 'applying' && !pollTimedOut)
  const description = state === undefined ? undefined : describeState(state, locale)
  const upgradeable = state?.status === 'available' && typeof state.latest === 'string'
  const nodeWarning = upgradeable && state?.warning === 'node-incompatible' ? formatNodeWarning(state, locale) : undefined
  const banner = terminalBanner(state?.upgrade, locale)
  const currentLabel = state !== undefined && state.current !== '' ? t('dshUpgrade.currentSuffix', { version: state.current }) : ''
  const managerHint = state?.capability.manager !== undefined
    ? (state.capability.supported
        ? t('dshUpgrade.descSupported', { manager: state.capability.manager })
        : t('dshUpgrade.descUnsupported', { manager: state.capability.manager }))
    : t('dshUpgrade.descNeedGlobal')

  return (
    <section className="dsh-wsa-group">
      <div className="dsh-wsa-group-head">
        <h2 className="dsh-wsa-group-title">{t('dshUpgrade.title')}</h2>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={locked}
          className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
        >
          {checking ? t('dshUpgrade.checking') : t('dshUpgrade.check')}
        </button>
      </div>

      <div className="dsh-wsa-list">
        <div className="dsh-wsa-row-stack">
          <div className="dsh-wsa-row-main">
            <div className="dsh-wsa-row-body">
              <div className="dsh-wsa-row-label">DeepSeek Harness{currentLabel}</div>
              <p className={`dsh-wsa-row-desc dsh-wsa-status-text ${checking ? 'dsh-wsa-status-text--muted' : description === undefined ? (loadFailed ? 'dsh-wsa-status-text--error' : 'dsh-wsa-status-text--muted') : toneClass(description.tone)}`}>
                {checking
                  ? t('dshUpgrade.checking')
                  : description === undefined
                    ? (loadFailed
                        ? (loadError !== undefined ? t('dshUpgrade.loadFailedRetryReason', { reason: loadError }) : t('dshUpgrade.loadFailed'))
                        : t('dshUpgrade.reading'))
                    : description.text}
              </p>
              <p className="dsh-wsa-row-hint">{managerHint}</p>
            </div>
            {upgradeable && !confirmApply && !polling && (
              <div className="dsh-wsa-row-control">
                <button
                  type="button"
                  onClick={() => { setNotice(undefined); setConfirmApply(true) }}
                  disabled={locked}
                  className="dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm"
                >
                  {t('dshUpgrade.upgradeTo', { version: state.latest ?? '' })}
                </button>
              </div>
            )}
          </div>

          {nodeWarning !== undefined && !polling && (
            <div className="dsh-wsa-notice dsh-wsa-notice--warning" role="status">
              <span>{nodeWarning}</span>
            </div>
          )}

          {upgradeable && confirmApply && (
            <div className="dsh-wsa-confirm-bar">
              <span className="dsh-wsa-confirm-text">
                {t('dshUpgrade.confirmDesc', { version: state.latest ?? '', current: state.current })}
              </span>
              <div className="dsh-wsa-btn-group">
                <button
                  type="button"
                  onClick={() => setConfirmApply(false)}
                  className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => void startUpgrade(state.latest as string)}
                  disabled={locked}
                  className="dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm"
                >
                  {t('dshUpgrade.confirmBtn')}
                </button>
              </div>
            </div>
          )}

          {polling && (
            <div className="dsh-wsa-notice dsh-wsa-notice--info" role="status">
              <span>{t('dshUpgrade.waiting')}</span>
            </div>
          )}

          {banner !== undefined && !polling && (
            <div className={`dsh-wsa-notice dsh-wsa-notice--${banner.tone}`} role={banner.tone === 'success' ? 'status' : 'alert'}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
                <span className="dsh-wsa-notice-title">{banner.title}</span>
                {banner.detail !== undefined && <span className="dsh-wsa-row-hint">{banner.detail}</span>}
              </div>
              <button
                type="button"
                onClick={() => void dismissOutcome()}
                disabled={disabled || dismissing}
                className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                style={{ flexShrink: 0 }}
              >
                {dismissing ? t('dshUpgrade.dismissing') : t('dshUpgrade.dismiss')}
              </button>
            </div>
          )}
        </div>
      </div>

      {notice !== undefined && (
        <div className={`dsh-wsa-notice dsh-wsa-notice--${notice.kind}`} role={notice.kind === 'info' ? 'status' : 'alert'}>
          <span>{notice.text}</span>
        </div>
      )}
    </section>
  )
}

/** Prefetch at bundle load, mirroring `startUpdatePrefetch` in `update-card.tsx`. */
export function startDshUpgradePrefetch(): () => DshUpgradePrefetch {
  let inflight: Promise<DshUpgradeFetchResult> | undefined = client.check().then(
    (body): DshUpgradeFetchResult => (body !== undefined ? { body } : { failed: true }),
    (): DshUpgradeFetchResult => ({ failed: true }),
  )
  let settled: DshUpgradeFetchResult | undefined
  void inflight.then((value) => { settled = value })
  return () => {
    const taken: DshUpgradePrefetch = { settled, pending: inflight }
    settled = undefined
    inflight = undefined
    return taken
  }
}
