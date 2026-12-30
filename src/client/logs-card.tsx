/**
 * Event log viewer card for the settings panel ("日志" sub-tab).
 *
 * Lazily loads `GET /api/remote/logs` the first time the sub-tab becomes
 * active, cancels superseded requests via `AbortController`, and renders every
 * field through React text nodes (never `dangerouslySetInnerHTML`).
 */

import type { ReactElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  EVENT_LOG_PAGE_SIZE,
  LogsClient,
  LogsRequestError,
  MAX_EVENT_LOG_OFFSET,
  getLevelLabel,
  getLevelOptions,
  getSourceLabel,
  getSourceOptions,
  getTimeRangeOptions,
  formatLogTime,
  formatMetaEntries,
  formatRetentionHint,
  getEventLogEntrySignature,
  resolveTimeRange,
} from './logs-store.ts'
import { getUiLocale, t as translate, useT, useUiLocale, type UiLocale } from './i18n.ts'
import type {
  EventLogEntry,
  EventLogRetention,
  LevelFilter,
  SourceFilter,
  TimeRangePreset,
} from './logs-store.ts'

export interface LogsCardProps {
  /** Whether the event logs sub-tab is currently visible. */
  active: boolean
}

const logsClient = new LogsClient()

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function entryKey(entry: EventLogEntry, index: number): string {
  return `${entry.ts}|${entry.source}|${entry.event}|${String(index)}`
}

function formatErrorMessage(error: unknown, locale: UiLocale): string {
  if (error instanceof LogsRequestError) {
    if (error.status === 401) return translate('logs.errAuth', undefined, locale)
    return error.message
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim()
  }
  return translate('logs.errFailed', undefined, locale)
}

function appendUniqueEntries(current: EventLogEntry[], incoming: EventLogEntry[]): EventLogEntry[] {
  if (current.length === 0) return incoming
  const seen = new Set(current.map((e) => getEventLogEntrySignature(e)))
  const next = current.slice()
  for (const item of incoming) {
    const sig = getEventLogEntrySignature(item)
    if (!seen.has(sig)) {
      seen.add(sig)
      next.push(item)
    }
  }
  return next
}

export function LogsCard({ active }: LogsCardProps): ReactElement {
  const locale = useUiLocale()
  const t = useT()
  const [level, setLevel] = useState<LevelFilter>('all')
  const [source, setSource] = useState<SourceFilter>('all')
  const [timeRange, setTimeRange] = useState<TimeRangePreset>('all')
  const [customSince, setCustomSince] = useState('')
  const [customUntil, setCustomUntil] = useState('')
  const [appliedCustom, setAppliedCustom] = useState<{ since: string; until: string }>({ since: '', until: '' })

  const [entries, setEntries] = useState<EventLogEntry[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [offset, setOffset] = useState(0)
  const [retention, setRetention] = useState<EventLogRetention | undefined>(undefined)

  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [rangeError, setRangeError] = useState<string | undefined>(undefined)
  const [hasFetched, setHasFetched] = useState(false)

  const hasLoadedRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  const activeQueryWindowRef = useRef<{ sinceMs?: number; untilMs?: number } | undefined>(undefined)
  const activeParamsRef = useRef<{
    level: LevelFilter
    source: SourceFilter
    timeRange: TimeRangePreset
    customSince: string
    customUntil: string
  }>({
    level: 'all',
    source: 'all',
    timeRange: 'all',
    customSince: '',
    customUntil: '',
  })

  const cancelInFlight = useCallback((): void => {
    if (abortRef.current !== null) {
      abortRef.current.abort()
      abortRef.current = null
    }
  }, [])

  const fetchPage = useCallback(async (params: {
    level: LevelFilter
    source: SourceFilter
    timeRange: TimeRangePreset
    customSince: string
    customUntil: string
    offset: number
    append: boolean
  }): Promise<void> => {
    let sinceMs: number | undefined
    let untilMs: number | undefined
    if (params.append && activeQueryWindowRef.current !== undefined) {
      sinceMs = activeQueryWindowRef.current.sinceMs
      untilMs = activeQueryWindowRef.current.untilMs
    } else {
      const resolved = resolveTimeRange(params.timeRange, params.customSince, params.customUntil, Date.now(), getUiLocale())
      if (!resolved.ok) {
        cancelInFlight()
        setLoading(false)
        setLoadingMore(false)
        setRangeError(resolved.error)
        return
      }
      sinceMs = resolved.sinceMs
      untilMs = resolved.untilMs
      activeQueryWindowRef.current = {
        ...(sinceMs !== undefined ? { sinceMs } : {}),
        ...(untilMs !== undefined ? { untilMs } : {}),
      }
      activeParamsRef.current = {
        level: params.level,
        source: params.source,
        timeRange: params.timeRange,
        customSince: params.customSince,
        customUntil: params.customUntil,
      }
    }
    setRangeError(undefined)
    cancelInFlight()
    const controller = new AbortController()
    abortRef.current = controller

    if (params.append) {
      setLoading(false)
      setLoadingMore(true)
    } else {
      setLoadingMore(false)
      setLoading(true)
    }
    setError(undefined)

    try {
      const result = await logsClient.fetchLogs({
        level: params.level,
        source: params.source,
        since: sinceMs,
        until: untilMs,
        limit: EVENT_LOG_PAGE_SIZE,
        offset: params.offset,
      }, controller.signal)
      if (abortRef.current !== controller) return
      setEntries((prev) => (params.append ? appendUniqueEntries(prev, result.items) : result.items))
      setOffset(params.offset + result.items.length)
      setHasMore(result.hasMore)
      setRetention(result.retention)
      setHasFetched(true)
    } catch (err) {
      if (isAbortError(err) || abortRef.current !== controller) return
      setError(formatErrorMessage(err, getUiLocale()))
      setHasFetched(true)
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }, [cancelInFlight])

  useEffect(() => {
    if (!active || hasLoadedRef.current) return
    hasLoadedRef.current = true
    void fetchPage({
      level,
      source,
      timeRange,
      customSince: appliedCustom.since,
      customUntil: appliedCustom.until,
      offset: 0,
      append: false,
    })
  }, [active, appliedCustom.since, appliedCustom.until, fetchPage, level, source, timeRange])

  useEffect(() => () => {
    cancelInFlight()
  }, [cancelInFlight])

  const handleRefresh = (): void => {
    const current = activeParamsRef.current
    void fetchPage({
      level: current.level,
      source: current.source,
      timeRange: current.timeRange,
      customSince: current.customSince,
      customUntil: current.customUntil,
      offset: 0,
      append: false,
    })
  }

  const handleLevelChange = (next: LevelFilter): void => {
    setLevel(next)
    const current = activeParamsRef.current
    void fetchPage({
      level: next,
      source: current.source,
      timeRange: current.timeRange,
      customSince: current.customSince,
      customUntil: current.customUntil,
      offset: 0,
      append: false,
    })
  }

  const handleSourceChange = (next: SourceFilter): void => {
    setSource(next)
    const current = activeParamsRef.current
    void fetchPage({
      level: current.level,
      source: next,
      timeRange: current.timeRange,
      customSince: current.customSince,
      customUntil: current.customUntil,
      offset: 0,
      append: false,
    })
  }

  const handleTimeRangeChange = (next: TimeRangePreset): void => {
    setTimeRange(next)
    setRangeError(undefined)
    if (next === 'custom') return
    setAppliedCustom({ since: '', until: '' })
    void fetchPage({
      level,
      source,
      timeRange: next,
      customSince: '',
      customUntil: '',
      offset: 0,
      append: false,
    })
  }

  const handleApplyCustomRange = (): void => {
    const resolved = resolveTimeRange('custom', customSince, customUntil, Date.now(), locale)
    if (!resolved.ok) {
      cancelInFlight()
      setLoading(false)
      setLoadingMore(false)
      setRangeError(resolved.error)
      return
    }
    setRangeError(undefined)
    const nextCustom = { since: customSince, until: customUntil }
    setAppliedCustom(nextCustom)
    void fetchPage({
      level,
      source,
      timeRange: 'custom',
      customSince: nextCustom.since,
      customUntil: nextCustom.until,
      offset: 0,
      append: false,
    })
  }

  const handleClearCustomRange = (): void => {
    setCustomSince('')
    setCustomUntil('')
    setAppliedCustom({ since: '', until: '' })
    setRangeError(undefined)
    void fetchPage({
      level,
      source,
      timeRange: 'custom',
      customSince: '',
      customUntil: '',
      offset: 0,
      append: false,
    })
  }

  const handleResetFilters = (): void => {
    setLevel('all')
    setSource('all')
    setTimeRange('all')
    setCustomSince('')
    setCustomUntil('')
    setAppliedCustom({ since: '', until: '' })
    setRangeError(undefined)
    void fetchPage({
      level: 'all',
      source: 'all',
      timeRange: 'all',
      customSince: '',
      customUntil: '',
      offset: 0,
      append: false,
    })
  }

  const handleLoadMore = (): void => {
    if (loading || loadingMore || !hasMore || offset >= MAX_EVENT_LOG_OFFSET) return
    const current = activeParamsRef.current
    void fetchPage({
      level: current.level,
      source: current.source,
      timeRange: current.timeRange,
      customSince: current.customSince,
      customUntil: current.customUntil,
      offset,
      append: true,
    })
  }

  const hasActiveFilter = level !== 'all'
    || source !== 'all'
    || (timeRange !== 'all' && timeRange !== 'custom')
    || (timeRange === 'custom' && (appliedCustom.since.trim().length > 0 || appliedCustom.until.trim().length > 0))

  const retentionHint = formatRetentionHint(retention, locale)

  return (
    <section className="dsh-wsa-group">
      <div className="dsh-wsa-logs-head">
        <div className="dsh-wsa-group-title">{t('logs.title')}</div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={loading || loadingMore}
          className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
        >
          {loading ? t('logs.loading') : t('common.refresh')}
        </button>
      </div>

      <div className="dsh-wsa-list">
        <div className="dsh-wsa-logs-intro">
          <p className="dsh-wsa-row-desc">
            {t('logs.desc')}
          </p>
          {retentionHint.length > 0 && (
            <span className="dsh-wsa-logs-retention">{retentionHint}</span>
          )}
        </div>

        <div className="dsh-wsa-logs-filters">
          <select
            aria-label={t('logs.levelAria')}
            value={level}
            onChange={(event) => handleLevelChange(event.target.value as LevelFilter)}
            className="dsh-wsa-select dsh-wsa-logs-select"
          >
            {getLevelOptions(locale).map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>

          <select
            aria-label={t('logs.sourceAria')}
            value={source}
            onChange={(event) => handleSourceChange(event.target.value as SourceFilter)}
            className="dsh-wsa-select dsh-wsa-logs-select"
          >
            {getSourceOptions(locale).map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>

          <select
            aria-label={t('logs.rangeAria')}
            value={timeRange}
            onChange={(event) => handleTimeRangeChange(event.target.value as TimeRangePreset)}
            className="dsh-wsa-select dsh-wsa-logs-select"
          >
            {getTimeRangeOptions(locale).map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </div>

        {timeRange === 'custom' && (
          <div className="dsh-wsa-logs-custom-range">
            <label className="dsh-wsa-logs-range-field">
              <span>{t('logs.start')}</span>
              <input
                type="datetime-local"
                step={1}
                value={customSince}
                onChange={(event) => setCustomSince(event.target.value)}
                className="dsh-wsa-input dsh-wsa-logs-date-input"
              />
            </label>
            <label className="dsh-wsa-logs-range-field">
              <span>{t('logs.end')}</span>
              <input
                type="datetime-local"
                step={1}
                value={customUntil}
                onChange={(event) => setCustomUntil(event.target.value)}
                className="dsh-wsa-input dsh-wsa-logs-date-input"
              />
            </label>
            <div className="dsh-wsa-logs-range-actions">
              <button
                type="button"
                onClick={handleApplyCustomRange}
                disabled={loading || loadingMore}
                className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
              >
                {t('logs.apply')}
              </button>
              <button
                type="button"
                onClick={handleClearCustomRange}
                disabled={loading || loadingMore}
                className="dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm"
              >
                {t('logs.clear')}
              </button>
            </div>
          </div>
        )}

        {rangeError !== undefined && (
          <div className="dsh-wsa-notice dsh-wsa-notice--error" role="alert">
            <span>{rangeError}</span>
          </div>
        )}

        {error !== undefined && (
          <div className="dsh-wsa-notice dsh-wsa-notice--error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading || loadingMore}
              className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm dsh-wsa-logs-retry"
            >
              {t('common.retry')}
            </button>
          </div>
        )}

        <div className="dsh-wsa-logs-list">
          {loading && !hasFetched ? (
            <div className="dsh-wsa-logs-empty">{t('logs.reading')}</div>
          ) : entries.length === 0 ? (
            <div className="dsh-wsa-logs-empty">
              {hasActiveFilter ? (
                <>
                  <span>{t('logs.emptyFiltered')}</span>
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                  >
                    {t('logs.resetFilters')}
                  </button>
                </>
              ) : (
                <span>{t('logs.empty')}</span>
              )}
            </div>
          ) : (
            entries.map((entry, index) => {
              const metaItems = formatMetaEntries(entry.meta, locale)
              return (
                <article
                  key={entryKey(entry, index)}
                  className="dsh-wsa-logs-item"
                  data-level={entry.level}
                >
                  <div className="dsh-wsa-logs-item-head">
                    <span className={`dsh-wsa-logs-badge dsh-wsa-logs-badge--${entry.level}`}>
                      {getLevelLabel(entry.level, locale)}
                    </span>
                    <span className="dsh-wsa-logs-source">
                      {getSourceLabel(entry.source, locale)}
                    </span>
                    <time
                      className="dsh-wsa-logs-time"
                      dateTime={entry.ts}
                      title={entry.ts}
                    >
                      {formatLogTime(entry.ts)}
                    </time>
                  </div>
                  <div className="dsh-wsa-logs-message">{entry.message}</div>
                  {metaItems.length > 0 && (
                    <div className="dsh-wsa-logs-meta">
                      {metaItems.map((item) => (
                        <span key={item.key} className="dsh-wsa-logs-chip">
                          {item.label}: {item.value}
                        </span>
                      ))}
                    </div>
                  )}
                </article>
              )
            })
          )}
        </div>

        <div className="dsh-wsa-logs-footer">
          <span className="dsh-wsa-logs-count">{t('logs.showingCount', { count: entries.length })}</span>
          {hasMore && (
            offset >= MAX_EVENT_LOG_OFFSET ? (
              <span className="dsh-wsa-logs-count">{t('logs.limitReached')}</span>
            ) : (
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={loading || loadingMore}
                className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
              >
                {loadingMore ? t('logs.loading') : t('logs.loadMore')}
              </button>
            )
          )}
        </div>
      </div>
    </section>
  )
}
