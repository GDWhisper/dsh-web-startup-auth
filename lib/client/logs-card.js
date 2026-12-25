import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from 'react';
import { EVENT_LOG_PAGE_SIZE, LEVEL_LABELS, LEVEL_OPTIONS, LogsClient, LogsRequestError, MAX_EVENT_LOG_OFFSET, SOURCE_LABELS, SOURCE_OPTIONS, TIME_RANGE_OPTIONS, formatLogTime, formatMetaEntries, formatRetentionHint, getEventLogEntrySignature, resolveTimeRange, } from "./logs-store.js";
const logsClient = new LogsClient();
function isAbortError(error) {
    return error instanceof Error && error.name === 'AbortError';
}
function entryKey(entry, index) {
    return `${entry.ts}|${entry.source}|${entry.event}|${String(index)}`;
}
function formatErrorMessage(error) {
    if (error instanceof LogsRequestError) {
        if (error.status === 401)
            return '登录状态已失效，请重新登录后重试。';
        return error.message;
    }
    if (error instanceof Error && error.message.trim().length > 0) {
        return error.message.trim();
    }
    return '读取日志失败，请稍后重试。';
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
            const resolved = resolveTimeRange(params.timeRange, params.customSince, params.customUntil);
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
            setError(formatErrorMessage(err));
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
        const resolved = resolveTimeRange('custom', customSince, customUntil);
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
    const retentionHint = formatRetentionHint(retention);
    return (_jsxs("section", { className: "dsh-wsa-group", children: [_jsxs("div", { className: "dsh-wsa-logs-head", children: [_jsx("div", { className: "dsh-wsa-group-title", children: "\u4E8B\u4EF6\u65E5\u5FD7" }), _jsx("button", { type: "button", onClick: handleRefresh, disabled: loading || loadingMore, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: loading ? '加载中…' : '刷新' })] }), _jsxs("div", { className: "dsh-wsa-list", children: [_jsxs("div", { className: "dsh-wsa-logs-intro", children: [_jsx("p", { className: "dsh-wsa-row-desc", children: "\u8BB0\u5F55\u672C\u63D2\u4EF6\u7684\u8BA4\u8BC1\u3001\u7B56\u7565\u3001\u670D\u52A1\u3001\u66F4\u65B0\u4E0E\u8F6E\u8F6C\u4E8B\u4EF6\uFF08\u524D\u540E\u53F0\u542F\u52A8\u5747\u751F\u6548\uFF09\uFF0C\u4E0D\u542B\u5BBF\u4E3B\u6216\u5176\u4ED6\u63D2\u4EF6\u8F93\u51FA\u3002" }), retentionHint.length > 0 && (_jsx("span", { className: "dsh-wsa-logs-retention", children: retentionHint }))] }), _jsxs("div", { className: "dsh-wsa-logs-filters", children: [_jsx("select", { "aria-label": "\u65E5\u5FD7\u7EA7\u522B", value: level, onChange: (event) => handleLevelChange(event.target.value), className: "dsh-wsa-select dsh-wsa-logs-select", children: LEVEL_OPTIONS.map((option) => (_jsx("option", { value: option.value, children: option.label }, option.value))) }), _jsx("select", { "aria-label": "\u65E5\u5FD7\u6765\u6E90", value: source, onChange: (event) => handleSourceChange(event.target.value), className: "dsh-wsa-select dsh-wsa-logs-select", children: SOURCE_OPTIONS.map((option) => (_jsx("option", { value: option.value, children: option.label }, option.value))) }), _jsx("select", { "aria-label": "\u65F6\u95F4\u8303\u56F4", value: timeRange, onChange: (event) => handleTimeRangeChange(event.target.value), className: "dsh-wsa-select dsh-wsa-logs-select", children: TIME_RANGE_OPTIONS.map((option) => (_jsx("option", { value: option.value, children: option.label }, option.value))) })] }), timeRange === 'custom' && (_jsxs("div", { className: "dsh-wsa-logs-custom-range", children: [_jsxs("label", { className: "dsh-wsa-logs-range-field", children: [_jsx("span", { children: "\u5F00\u59CB" }), _jsx("input", { type: "datetime-local", step: 1, value: customSince, onChange: (event) => setCustomSince(event.target.value), className: "dsh-wsa-input dsh-wsa-logs-date-input" })] }), _jsxs("label", { className: "dsh-wsa-logs-range-field", children: [_jsx("span", { children: "\u7ED3\u675F" }), _jsx("input", { type: "datetime-local", step: 1, value: customUntil, onChange: (event) => setCustomUntil(event.target.value), className: "dsh-wsa-input dsh-wsa-logs-date-input" })] }), _jsxs("div", { className: "dsh-wsa-logs-range-actions", children: [_jsx("button", { type: "button", onClick: handleApplyCustomRange, disabled: loading || loadingMore, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: "\u5E94\u7528" }), _jsx("button", { type: "button", onClick: handleClearCustomRange, disabled: loading || loadingMore, className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm", children: "\u6E05\u9664" })] })] })), rangeError !== undefined && (_jsx("div", { className: "dsh-wsa-notice dsh-wsa-notice--error", role: "alert", children: _jsx("span", { children: rangeError }) })), error !== undefined && (_jsxs("div", { className: "dsh-wsa-notice dsh-wsa-notice--error", role: "alert", children: [_jsx("span", { children: error }), _jsx("button", { type: "button", onClick: handleRefresh, disabled: loading || loadingMore, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm dsh-wsa-logs-retry", children: "\u91CD\u8BD5" })] })), _jsx("div", { className: "dsh-wsa-logs-list", children: loading && !hasFetched ? (_jsx("div", { className: "dsh-wsa-logs-empty", children: "\u6B63\u5728\u8BFB\u53D6\u4E8B\u4EF6\u65E5\u5FD7\u2026" })) : entries.length === 0 ? (_jsx("div", { className: "dsh-wsa-logs-empty", children: hasActiveFilter ? (_jsxs(_Fragment, { children: [_jsx("span", { children: "\u5F53\u524D\u7B5B\u9009\u6761\u4EF6\u4E0B\u65E0\u5339\u914D\u65E5\u5FD7" }), _jsx("button", { type: "button", onClick: handleResetFilters, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: "\u91CD\u7F6E\u7B5B\u9009" })] })) : (_jsx("span", { children: "\u6682\u65E0\u4E8B\u4EF6\u8BB0\u5F55" })) })) : (entries.map((entry, index) => {
                            const metaItems = formatMetaEntries(entry.meta);
                            return (_jsxs("article", { className: "dsh-wsa-logs-item", "data-level": entry.level, children: [_jsxs("div", { className: "dsh-wsa-logs-item-head", children: [_jsx("span", { className: `dsh-wsa-logs-badge dsh-wsa-logs-badge--${entry.level}`, children: LEVEL_LABELS[entry.level] }), _jsx("span", { className: "dsh-wsa-logs-source", children: SOURCE_LABELS[entry.source] }), _jsx("time", { className: "dsh-wsa-logs-time", dateTime: entry.ts, title: entry.ts, children: formatLogTime(entry.ts) })] }), _jsx("div", { className: "dsh-wsa-logs-message", children: entry.message }), metaItems.length > 0 && (_jsx("div", { className: "dsh-wsa-logs-meta", children: metaItems.map((item) => (_jsxs("span", { className: "dsh-wsa-logs-chip", children: [item.label, ": ", item.value] }, item.key))) }))] }, entryKey(entry, index)));
                        })) }), _jsxs("div", { className: "dsh-wsa-logs-footer", children: [_jsxs("span", { className: "dsh-wsa-logs-count", children: ["\u5DF2\u663E\u793A ", entries.length, " \u6761"] }), hasMore && (offset >= MAX_EVENT_LOG_OFFSET ? (_jsx("span", { className: "dsh-wsa-logs-count", children: "\u5DF2\u8FBE\u6700\u5927\u7FFB\u9875\u4E0A\u9650\uFF0C\u8BF7\u7F29\u5C0F\u65F6\u95F4\u8303\u56F4\u6216\u7B5B\u9009\u6761\u4EF6" })) : (_jsx("button", { type: "button", onClick: handleLoadMore, disabled: loading || loadingMore, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: loadingMore ? '加载中…' : '加载更多' })))] })] })] }));
}
