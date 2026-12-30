import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from 'react';
import { EVENT_LOG_PAGE_SIZE, LogsClient, LogsRequestError, MAX_EVENT_LOG_OFFSET, getLevelLabel, getLevelOptions, getSourceLabel, getSourceOptions, getTimeRangeOptions, formatLogTime, formatMetaEntries, formatRetentionHint, getEventLogEntrySignature, resolveTimeRange, } from "./logs-store.js";
import { getUiLocale, t as translate, useT, useUiLocale } from "./i18n.js";
const logsClient = new LogsClient();
function isAbortError(error) {
    return error instanceof Error && error.name === 'AbortError';
}
function entryKey(entry, index) {
    return `${entry.ts}|${entry.source}|${entry.event}|${String(index)}`;
}
function formatErrorMessage(error, locale) {
    if (error instanceof LogsRequestError) {
        if (error.status === 401)
            return translate('logs.errAuth', undefined, locale);
        return error.message;
    }
    if (error instanceof Error && error.message.trim().length > 0) {
        return error.message.trim();
    }
    return translate('logs.errFailed', undefined, locale);
}
function appendUniqueEntries(current, incoming) {
    if (current.length === 0)
        return incoming;
    const seen = new Set(current.map((e) => getEventLogEntrySignature(e)));
    const next = current.slice();
    for (const item of incoming) {
        const sig = getEventLogEntrySignature(item);
        if (!seen.has(sig)) {
            seen.add(sig);
            next.push(item);
        }
    }
    return next;
}
export function LogsCard({ active }) {
    const locale = useUiLocale();
    const t = useT();
    const [level, setLevel] = useState('all');
    const [source, setSource] = useState('all');
    const [timeRange, setTimeRange] = useState('all');
    const [customSince, setCustomSince] = useState('');
    const [customUntil, setCustomUntil] = useState('');
    const [appliedCustom, setAppliedCustom] = useState({ since: '', until: '' });
    const [entries, setEntries] = useState([]);
    const [hasMore, setHasMore] = useState(false);
    const [offset, setOffset] = useState(0);
    const [retention, setRetention] = useState(undefined);
    const [loading, setLoading] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState(undefined);
    const [rangeError, setRangeError] = useState(undefined);
    const [hasFetched, setHasFetched] = useState(false);
    const hasLoadedRef = useRef(false);
    const abortRef = useRef(null);
    const activeQueryWindowRef = useRef(undefined);
    const activeParamsRef = useRef({
        level: 'all',
        source: 'all',
        timeRange: 'all',
        customSince: '',
        customUntil: '',
    });
    const cancelInFlight = useCallback(() => {
        if (abortRef.current !== null) {
            abortRef.current.abort();
            abortRef.current = null;
        }
    }, []);
    const fetchPage = useCallback(async (params) => {
        let sinceMs;
        let untilMs;
        if (params.append && activeQueryWindowRef.current !== undefined) {
            sinceMs = activeQueryWindowRef.current.sinceMs;
            untilMs = activeQueryWindowRef.current.untilMs;
        }
        else {
            const resolved = resolveTimeRange(params.timeRange, params.customSince, params.customUntil, Date.now(), getUiLocale());
            if (!resolved.ok) {
                cancelInFlight();
                setLoading(false);
                setLoadingMore(false);
                setRangeError(resolved.error);
                return;
            }
            sinceMs = resolved.sinceMs;
            untilMs = resolved.untilMs;
            activeQueryWindowRef.current = {
                ...(sinceMs !== undefined ? { sinceMs } : {}),
                ...(untilMs !== undefined ? { untilMs } : {}),
            };
            activeParamsRef.current = {
                level: params.level,
                source: params.source,
                timeRange: params.timeRange,
                customSince: params.customSince,
                customUntil: params.customUntil,
            };
        }
        setRangeError(undefined);
        cancelInFlight();
        const controller = new AbortController();
        abortRef.current = controller;
        if (params.append) {
            setLoading(false);
            setLoadingMore(true);
        }
        else {
            setLoadingMore(false);
            setLoading(true);
        }
        setError(undefined);
        try {
            const result = await logsClient.fetchLogs({
                level: params.level,
                source: params.source,
                since: sinceMs,
                until: untilMs,
                limit: EVENT_LOG_PAGE_SIZE,
                offset: params.offset,
            }, controller.signal);
            if (abortRef.current !== controller)
                return;
            setEntries((prev) => (params.append ? appendUniqueEntries(prev, result.items) : result.items));
            setOffset(params.offset + result.items.length);
            setHasMore(result.hasMore);
            setRetention(result.retention);
            setHasFetched(true);
        }
        catch (err) {
            if (isAbortError(err) || abortRef.current !== controller)
                return;
            setError(formatErrorMessage(err, getUiLocale()));
            setHasFetched(true);
        }
        finally {
            if (abortRef.current === controller) {
                abortRef.current = null;
                setLoading(false);
                setLoadingMore(false);
            }
        }
    }, [cancelInFlight]);
    useEffect(() => {
        if (!active || hasLoadedRef.current)
            return;
        hasLoadedRef.current = true;
        void fetchPage({
            level,
            source,
            timeRange,
            customSince: appliedCustom.since,
            customUntil: appliedCustom.until,
            offset: 0,
            append: false,
        });
    }, [active, appliedCustom.since, appliedCustom.until, fetchPage, level, source, timeRange]);
    useEffect(() => () => {
        cancelInFlight();
    }, [cancelInFlight]);
    const handleRefresh = () => {
        const current = activeParamsRef.current;
        void fetchPage({
            level: current.level,
            source: current.source,
            timeRange: current.timeRange,
            customSince: current.customSince,
            customUntil: current.customUntil,
            offset: 0,
            append: false,
        });
    };
    const handleLevelChange = (next) => {
        setLevel(next);
        const current = activeParamsRef.current;
        void fetchPage({
            level: next,
            source: current.source,
            timeRange: current.timeRange,
            customSince: current.customSince,
            customUntil: current.customUntil,
            offset: 0,
            append: false,
        });
    };
    const handleSourceChange = (next) => {
        setSource(next);
        const current = activeParamsRef.current;
        void fetchPage({
            level: current.level,
            source: next,
            timeRange: current.timeRange,
            customSince: current.customSince,
            customUntil: current.customUntil,
            offset: 0,
            append: false,
        });
    };
    const handleTimeRangeChange = (next) => {
        setTimeRange(next);
        setRangeError(undefined);
        if (next === 'custom')
            return;
        setAppliedCustom({ since: '', until: '' });
        void fetchPage({
            level,
            source,
            timeRange: next,
            customSince: '',
            customUntil: '',
            offset: 0,
            append: false,
        });
    };
    const handleApplyCustomRange = () => {
        const resolved = resolveTimeRange('custom', customSince, customUntil, Date.now(), locale);
        if (!resolved.ok) {
            cancelInFlight();
            setLoading(false);
            setLoadingMore(false);
            setRangeError(resolved.error);
            return;
        }
        setRangeError(undefined);
        const nextCustom = { since: customSince, until: customUntil };
        setAppliedCustom(nextCustom);
        void fetchPage({
            level,
            source,
            timeRange: 'custom',
            customSince: nextCustom.since,
            customUntil: nextCustom.until,
            offset: 0,
            append: false,
        });
    };
    const handleClearCustomRange = () => {
        setCustomSince('');
        setCustomUntil('');
        setAppliedCustom({ since: '', until: '' });
        setRangeError(undefined);
        void fetchPage({
            level,
            source,
            timeRange: 'custom',
            customSince: '',
            customUntil: '',
            offset: 0,
            append: false,
        });
    };
    const handleResetFilters = () => {
        setLevel('all');
        setSource('all');
        setTimeRange('all');
        setCustomSince('');
        setCustomUntil('');
        setAppliedCustom({ since: '', until: '' });
        setRangeError(undefined);
        void fetchPage({
            level: 'all',
            source: 'all',
            timeRange: 'all',
            customSince: '',
            customUntil: '',
            offset: 0,
            append: false,
        });
    };
    const handleLoadMore = () => {
        if (loading || loadingMore || !hasMore || offset >= MAX_EVENT_LOG_OFFSET)
            return;
        const current = activeParamsRef.current;
        void fetchPage({
            level: current.level,
            source: current.source,
            timeRange: current.timeRange,
            customSince: current.customSince,
            customUntil: current.customUntil,
            offset,
            append: true,
        });
    };
    const hasActiveFilter = level !== 'all'
        || source !== 'all'
        || (timeRange !== 'all' && timeRange !== 'custom')
        || (timeRange === 'custom' && (appliedCustom.since.trim().length > 0 || appliedCustom.until.trim().length > 0));
    const retentionHint = formatRetentionHint(retention, locale);
    return (_jsxs("section", { className: "dsh-wsa-group", children: [_jsxs("div", { className: "dsh-wsa-logs-head", children: [_jsx("div", { className: "dsh-wsa-group-title", children: t('logs.title') }), _jsx("button", { type: "button", onClick: handleRefresh, disabled: loading || loadingMore, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: loading ? t('logs.loading') : t('common.refresh') })] }), _jsxs("div", { className: "dsh-wsa-list", children: [_jsxs("div", { className: "dsh-wsa-logs-intro", children: [_jsx("p", { className: "dsh-wsa-row-desc", children: t('logs.desc') }), retentionHint.length > 0 && (_jsx("span", { className: "dsh-wsa-logs-retention", children: retentionHint }))] }), _jsxs("div", { className: "dsh-wsa-logs-filters", children: [_jsx("select", { "aria-label": t('logs.levelAria'), value: level, onChange: (event) => handleLevelChange(event.target.value), className: "dsh-wsa-select dsh-wsa-logs-select", children: getLevelOptions(locale).map((option) => (_jsx("option", { value: option.value, children: option.label }, option.value))) }), _jsx("select", { "aria-label": t('logs.sourceAria'), value: source, onChange: (event) => handleSourceChange(event.target.value), className: "dsh-wsa-select dsh-wsa-logs-select", children: getSourceOptions(locale).map((option) => (_jsx("option", { value: option.value, children: option.label }, option.value))) }), _jsx("select", { "aria-label": t('logs.rangeAria'), value: timeRange, onChange: (event) => handleTimeRangeChange(event.target.value), className: "dsh-wsa-select dsh-wsa-logs-select", children: getTimeRangeOptions(locale).map((option) => (_jsx("option", { value: option.value, children: option.label }, option.value))) })] }), timeRange === 'custom' && (_jsxs("div", { className: "dsh-wsa-logs-custom-range", children: [_jsxs("label", { className: "dsh-wsa-logs-range-field", children: [_jsx("span", { children: t('logs.start') }), _jsx("input", { type: "datetime-local", step: 1, value: customSince, onChange: (event) => setCustomSince(event.target.value), className: "dsh-wsa-input dsh-wsa-logs-date-input" })] }), _jsxs("label", { className: "dsh-wsa-logs-range-field", children: [_jsx("span", { children: t('logs.end') }), _jsx("input", { type: "datetime-local", step: 1, value: customUntil, onChange: (event) => setCustomUntil(event.target.value), className: "dsh-wsa-input dsh-wsa-logs-date-input" })] }), _jsxs("div", { className: "dsh-wsa-logs-range-actions", children: [_jsx("button", { type: "button", onClick: handleApplyCustomRange, disabled: loading || loadingMore, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: t('logs.apply') }), _jsx("button", { type: "button", onClick: handleClearCustomRange, disabled: loading || loadingMore, className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm", children: t('logs.clear') })] })] })), rangeError !== undefined && (_jsx("div", { className: "dsh-wsa-notice dsh-wsa-notice--error", role: "alert", children: _jsx("span", { children: rangeError }) })), error !== undefined && (_jsxs("div", { className: "dsh-wsa-notice dsh-wsa-notice--error", role: "alert", children: [_jsx("span", { children: error }), _jsx("button", { type: "button", onClick: handleRefresh, disabled: loading || loadingMore, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm dsh-wsa-logs-retry", children: t('common.retry') })] })), _jsx("div", { className: "dsh-wsa-logs-list", children: loading && !hasFetched ? (_jsx("div", { className: "dsh-wsa-logs-empty", children: t('logs.reading') })) : entries.length === 0 ? (_jsx("div", { className: "dsh-wsa-logs-empty", children: hasActiveFilter ? (_jsxs(_Fragment, { children: [_jsx("span", { children: t('logs.emptyFiltered') }), _jsx("button", { type: "button", onClick: handleResetFilters, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: t('logs.resetFilters') })] })) : (_jsx("span", { children: t('logs.empty') })) })) : (entries.map((entry, index) => {
                            const metaItems = formatMetaEntries(entry.meta, locale);
                            return (_jsxs("article", { className: "dsh-wsa-logs-item", "data-level": entry.level, children: [_jsxs("div", { className: "dsh-wsa-logs-item-head", children: [_jsx("span", { className: `dsh-wsa-logs-badge dsh-wsa-logs-badge--${entry.level}`, children: getLevelLabel(entry.level, locale) }), _jsx("span", { className: "dsh-wsa-logs-source", children: getSourceLabel(entry.source, locale) }), _jsx("time", { className: "dsh-wsa-logs-time", dateTime: entry.ts, title: entry.ts, children: formatLogTime(entry.ts) })] }), _jsx("div", { className: "dsh-wsa-logs-message", children: entry.message }), metaItems.length > 0 && (_jsx("div", { className: "dsh-wsa-logs-meta", children: metaItems.map((item) => (_jsxs("span", { className: "dsh-wsa-logs-chip", children: [item.label, ": ", item.value] }, item.key))) }))] }, entryKey(entry, index)));
                        })) }), _jsxs("div", { className: "dsh-wsa-logs-footer", children: [_jsx("span", { className: "dsh-wsa-logs-count", children: t('logs.showingCount', { count: entries.length }) }), hasMore && (offset >= MAX_EVENT_LOG_OFFSET ? (_jsx("span", { className: "dsh-wsa-logs-count", children: t('logs.limitReached') })) : (_jsx("button", { type: "button", onClick: handleLoadMore, disabled: loading || loadingMore, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: loadingMore ? t('logs.loading') : t('logs.loadMore') })))] })] })] }));
}
