import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from 'react';
/** Initial delay before polling the server after a restart begins. */
const INITIAL_POLL_DELAY_MS = 1500;
/** Delay between consecutive recovery poll requests. */
const POLL_INTERVAL_MS = 1000;
/** Per-request timeout for recovery polling. */
const POLL_REQUEST_TIMEOUT_MS = 2500;
/** Overall recovery window before giving up and unlocking the UI. */
const POLL_TIMEOUT_MS = 45_000;
const REQUESTING_TEXT = '正在发送重启请求…';
const WAITING_TEXT = '正在重启 dsh web，等待服务恢复…';
const TIMEOUT_TEXT = '重启后 45 秒内未检测到服务恢复，请检查运行终端或服务管理器。';
const STOPPING_TEXT = '正在发送停止请求…';
const STOPPED_TEXT = 'dsh web 已停止，如需再次使用请从终端或服务管理器重新启动。';
const UNSUPPORTED_REASON_TEXT = {
    missing_app_exit: '当前宿主不支持退出重启。',
    random_port: '当前使用随机端口（--port 0），不支持原地重启。',
    invalid_exit_code: '环境变量 DSH_WEB_RESTART_EXIT_CODE 无效（需为 0-255 整数）。',
};
function isUnsupportedReason(value) {
    return value === 'missing_app_exit' || value === 'random_port' || value === 'invalid_exit_code';
}
function parseRestartStatus(raw) {
    if (typeof raw !== 'object' || raw === null)
        return undefined;
    const data = raw;
    if (typeof data.supported !== 'boolean')
        return undefined;
    if (data.mode !== 'self-respawn' && data.mode !== 'exit')
        return undefined;
    if (typeof data.restarting !== 'boolean')
        return undefined;
    if (typeof data.bootId !== 'string' || data.bootId.length === 0)
        return undefined;
    const exitCode = typeof data.exitCode === 'number' && Number.isInteger(data.exitCode)
        ? data.exitCode
        : undefined;
    const reason = isUnsupportedReason(data.reason) ? data.reason : undefined;
    const stopping = typeof data.stopping === 'boolean' ? data.stopping : undefined;
    const canStop = typeof data.canStop === 'boolean' ? data.canStop : undefined;
    return {
        supported: data.supported,
        mode: data.mode,
        ...(exitCode !== undefined ? { exitCode } : {}),
        ...(reason !== undefined ? { reason } : {}),
        restarting: data.restarting,
        ...(stopping !== undefined ? { stopping } : {}),
        ...(canStop !== undefined ? { canStop } : {}),
        bootId: data.bootId,
    };
}
function isJsonMediaType(contentType) {
    if (contentType === null)
        return false;
    const mediaType = (contentType.split(';', 1)[0] ?? '').trim().toLowerCase();
    return mediaType === 'application/json';
}
/**
 * Confirms a 401 response came from `web-auth` itself (JSON `{ error: 'unauthorized' }`)
 * rather than the upstream webserver's plain-text `"unauthorized"` during startup.
 */
export function isConfirmedWebAuthUnauthorized(status, contentType, body) {
    if (status !== 401 || !isJsonMediaType(contentType))
        return false;
    if (typeof body !== 'object' || body === null || Array.isArray(body))
        return false;
    return body.error === 'unauthorized';
}
/**
 * Decides whether a 200 status poll during restart recovery should reload the page.
 * Keeps waiting when a transient outage is followed by the same process still
 * reporting `restarting: true`.
 */
export function shouldReloadAfterPoll(parsed, initialBootId, sawOffline) {
    if (parsed === undefined)
        return false;
    if (initialBootId === undefined)
        return sawOffline;
    return parsed.bootId !== initialBootId || (sawOffline && !parsed.restarting);
}
/** Reads `GET /api/remote/restart/status`; never rejects so callers need no try/catch. */
export async function readRestartStatus() {
    try {
        const res = await fetch('/api/remote/restart/status', {
            credentials: 'same-origin',
            cache: 'no-store',
        });
        if (!res.ok)
            return { failed: true };
        const body = parseRestartStatus(await res.json());
        if (body === undefined)
            return { failed: true };
        return { body };
    }
    catch {
        return { failed: true };
    }
}
function describeUnsupported(reason) {
    if (reason !== undefined && reason in UNSUPPORTED_REASON_TEXT) {
        return UNSUPPORTED_REASON_TEXT[reason];
    }
    return '当前运行环境不支持重启。';
}
function describeStopUnsupported(reason) {
    if (reason === 'missing_app_exit') {
        return '当前宿主不支持停止服务。';
    }
    return '当前运行环境不支持停止服务。';
}
function describeMode(status) {
    if (status.mode === 'self-respawn') {
        return '自重启模式：退出后自动在后台重新启动（日志写入 web-server.log，可用 dsh web status / stop 管理）。';
    }
    if (typeof status.exitCode === 'number') {
        return `托管模式：以退出码 ${status.exitCode} 退出，等待外部管理器拉起。`;
    }
    return '托管模式：退出后等待外部管理器拉起。';
}
function readErrorPayload(raw) {
    if (typeof raw !== 'object' || raw === null)
        return {};
    const data = raw;
    return {
        ...(typeof data.error === 'string' ? { error: data.error } : {}),
        ...(isUnsupportedReason(data.reason) ? { reason: data.reason } : {}),
        ...(typeof data.bootId === 'string' && data.bootId.length > 0 ? { bootId: data.bootId } : {}),
    };
}
const POPOVER_STYLE = {
    position: 'absolute',
    top: 'calc(100% + 10px)',
    left: 0,
    zIndex: 10,
    minWidth: 260,
    maxWidth: 'min(300px, calc(100vw - 48px))',
    padding: '12px 14px',
    background: 'var(--dsw-alias-bg-layer-2, #ffffff)',
    border: '1px solid var(--dsw-alias-border-l3, #e5e5e5)',
    borderRadius: 8,
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.12)',
};
const POPOVER_ARROW_STYLE = {
    position: 'absolute',
    top: -6,
    left: 28,
    width: 10,
    height: 10,
    background: 'var(--dsw-alias-bg-layer-2, #ffffff)',
    borderLeft: '1px solid var(--dsw-alias-border-l3, #e5e5e5)',
    borderTop: '1px solid var(--dsw-alias-border-l3, #e5e5e5)',
    transform: 'rotate(45deg)',
};
/**
 * Renders the "服务控制" card with pre-flight status awareness, anchored
 * confirmation popovers for restart and stop, and bounded recovery polling
 * until the server returns after a restart.
 */
export function RestartCard({ takePrefetch, disabled, onBusyChange, cardStyle, buttonStyle, attention = false, }) {
    const [prefetch] = useState(takePrefetch);
    const initialBody = prefetch.settled !== undefined && 'body' in prefetch.settled
        ? prefetch.settled.body
        : undefined;
    const initialFailed = prefetch.settled !== undefined && 'failed' in prefetch.settled;
    const [status, setStatus] = useState(initialBody);
    const [statusFailed, setStatusFailed] = useState(initialFailed);
    const [statusLoading, setStatusLoading] = useState(prefetch.settled === undefined);
    const [statusNonce, setStatusNonce] = useState(0);
    const [confirmAction, setConfirmAction] = useState(null);
    const [requesting, setRequesting] = useState(false);
    const [polling, setPolling] = useState(false);
    const [stopping, setStopping] = useState(false);
    const [stopped, setStopped] = useState(initialBody?.stopping === true);
    const [notice, setNotice] = useState(undefined);
    const mountedRef = useRef(true);
    const pollingActiveRef = useRef(false);
    const pollTimedOutRef = useRef(false);
    const pollTimerRef = useRef(undefined);
    const reqTimerRef = useRef(undefined);
    const deadlineTimerRef = useRef(undefined);
    const pollAbortRef = useRef(undefined);
    const cleanupPolling = useCallback(() => {
        pollingActiveRef.current = false;
        if (pollTimerRef.current !== undefined) {
            window.clearTimeout(pollTimerRef.current);
            pollTimerRef.current = undefined;
        }
        if (reqTimerRef.current !== undefined) {
            window.clearTimeout(reqTimerRef.current);
            reqTimerRef.current = undefined;
        }
        if (deadlineTimerRef.current !== undefined) {
            window.clearTimeout(deadlineTimerRef.current);
            deadlineTimerRef.current = undefined;
        }
        if (pollAbortRef.current !== undefined) {
            pollAbortRef.current.abort();
            pollAbortRef.current = undefined;
        }
    }, []);
    const enterStopped = useCallback(() => {
        cleanupPolling();
        setConfirmAction(null);
        setRequesting(false);
        setPolling(false);
        setStopping(false);
        setStopped(true);
        setNotice(undefined);
        onBusyChange(true);
    }, [cleanupPolling, onBusyChange]);
    const startPolling = useCallback((initialBootId) => {
        if (pollingActiveRef.current || !mountedRef.current)
            return;
        pollingActiveRef.current = true;
        pollTimedOutRef.current = false;
        setConfirmAction(null);
        setRequesting(false);
        setStopping(false);
        setPolling(true);
        setNotice(undefined);
        onBusyChange(true);
        const deadline = Date.now() + POLL_TIMEOUT_MS;
        let sawOffline = false;
        const failTimeout = () => {
            if (!pollingActiveRef.current || !mountedRef.current)
                return;
            pollTimedOutRef.current = true;
            cleanupPolling();
            setPolling(false);
            onBusyChange(false);
            setNotice({ kind: 'error', text: TIMEOUT_TEXT });
        };
        const scheduleNext = (delayMs) => {
            if (!pollingActiveRef.current || !mountedRef.current)
                return;
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
                failTimeout();
                return;
            }
            pollTimerRef.current = window.setTimeout(() => {
                pollTimerRef.current = undefined;
                void runPoll();
            }, Math.min(delayMs, remaining));
        };
        const runPoll = async () => {
            if (!pollingActiveRef.current || !mountedRef.current)
                return;
            if (Date.now() >= deadline) {
                failTimeout();
                return;
            }
            const controller = new AbortController();
            pollAbortRef.current = controller;
            reqTimerRef.current = window.setTimeout(() => {
                controller.abort();
            }, POLL_REQUEST_TIMEOUT_MS);
            try {
                const res = await fetch('/api/remote/restart/status', {
                    credentials: 'same-origin',
                    cache: 'no-store',
                    signal: controller.signal,
                });
                if (!pollingActiveRef.current || !mountedRef.current)
                    return;
                if (res.status === 401) {
                    const contentType = res.headers.get('content-type');
                    let body;
                    if (isJsonMediaType(contentType)) {
                        try {
                            body = await res.json();
                        }
                        catch {
                            body = undefined;
                        }
                    }
                    if (!pollingActiveRef.current || !mountedRef.current)
                        return;
                    if (isConfirmedWebAuthUnauthorized(res.status, contentType, body)) {
                        cleanupPolling();
                        window.location.reload();
                        return;
                    }
                    sawOffline = true;
                }
                else if (res.status === 502 || res.status === 503 || res.status === 504) {
                    sawOffline = true;
                }
                else if (res.status === 200) {
                    let parsed;
                    try {
                        parsed = parseRestartStatus(await res.json());
                    }
                    catch {
                        parsed = undefined;
                    }
                    if (!pollingActiveRef.current || !mountedRef.current)
                        return;
                    if (shouldReloadAfterPoll(parsed, initialBootId, sawOffline)) {
                        cleanupPolling();
                        window.location.reload();
                        return;
                    }
                }
            }
            catch {
                if (!pollingActiveRef.current || !mountedRef.current)
                    return;
                sawOffline = true;
            }
            finally {
                if (reqTimerRef.current !== undefined) {
                    window.clearTimeout(reqTimerRef.current);
                    reqTimerRef.current = undefined;
                }
                if (pollAbortRef.current === controller) {
                    pollAbortRef.current = undefined;
                }
            }
            if (!pollingActiveRef.current || !mountedRef.current)
                return;
            scheduleNext(POLL_INTERVAL_MS);
        };
        deadlineTimerRef.current = window.setTimeout(failTimeout, POLL_TIMEOUT_MS);
        scheduleNext(INITIAL_POLL_DELAY_MS);
    }, [cleanupPolling, onBusyChange]);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            cleanupPolling();
            onBusyChange(false);
        };
    }, [cleanupPolling, onBusyChange]);
    useEffect(() => {
        if (initialBody?.stopping === true) {
            enterStopped();
            return;
        }
        if (initialBody?.restarting === true && !pollTimedOutRef.current) {
            startPolling(initialBody.bootId);
        }
    }, [enterStopped, initialBody, startPolling]);
    useEffect(() => {
        if (statusNonce === 0 && prefetch.settled !== undefined)
            return;
        let cancelled = false;
        setStatusLoading(true);
        const source = statusNonce === 0 && prefetch.pending !== undefined
            ? prefetch.pending
            : readRestartStatus();
        void source.then((result) => {
            if (cancelled || !mountedRef.current)
                return;
            setStatusLoading(false);
            if ('failed' in result) {
                setStatusFailed(true);
                return;
            }
            setStatus(result.body);
            setStatusFailed(false);
            if (result.body.stopping === true) {
                enterStopped();
            }
            else if (result.body.restarting) {
                startPolling(result.body.bootId);
            }
        });
        return () => { cancelled = true; };
    }, [enterStopped, statusNonce, prefetch, startPolling]);
    const retryStatus = useCallback(() => {
        pollTimedOutRef.current = false;
        setNotice(undefined);
        setStatusFailed(false);
        setStatusNonce((value) => value + 1);
    }, []);
    const triggerRestart = useCallback(async () => {
        if (requesting || stopping || stopped || pollingActiveRef.current)
            return;
        setConfirmAction(null);
        setNotice(undefined);
        setRequesting(true);
        onBusyChange(true);
        try {
            const res = await fetch('/api/remote/restart', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: '{}',
            });
            if (!mountedRef.current)
                return;
            let payload = {};
            try {
                payload = readErrorPayload(await res.json());
            }
            catch {
                payload = {};
            }
            if (!mountedRef.current)
                return;
            if (res.status === 202) {
                startPolling(payload.bootId ?? status?.bootId);
                return;
            }
            if (res.status === 409) {
                if (payload.error === 'already_stopping') {
                    enterStopped();
                    return;
                }
                const bootId = payload.bootId ?? status?.bootId;
                if (bootId !== undefined) {
                    startPolling(bootId);
                    return;
                }
                setRequesting(false);
                onBusyChange(false);
                setNotice({ kind: 'error', text: '服务已在重启中，请稍候。' });
                setStatusNonce((value) => value + 1);
                return;
            }
            setRequesting(false);
            onBusyChange(false);
            if (res.status === 401) {
                setNotice({ kind: 'error', text: '未登录或登录已失效，请重新登录后再试。' });
                return;
            }
            if (res.status === 403) {
                setNotice({ kind: 'error', text: '请求未通过同源校验，请刷新页面后重试。' });
                return;
            }
            if (res.status === 415) {
                setNotice({ kind: 'error', text: '请求格式不受支持，请刷新页面后重试。' });
                return;
            }
            if (res.status === 503) {
                setNotice({ kind: 'error', text: describeUnsupported(payload.reason) });
                setStatusNonce((value) => value + 1);
                return;
            }
            if (res.status === 500 && payload.error === 'restart_spawn_failed') {
                setNotice({ kind: 'error', text: '启动新进程失败，请检查运行终端或服务日志。' });
                return;
            }
            setNotice({ kind: 'error', text: '重启失败，请检查运行终端或服务日志后重试。' });
        }
        catch {
            if (!mountedRef.current)
                return;
            setRequesting(false);
            onBusyChange(false);
            setNotice({ kind: 'error', text: '重启请求失败，请检查网络连接或服务状态后重试。' });
        }
    }, [enterStopped, onBusyChange, requesting, startPolling, status?.bootId, stopped, stopping]);
    const triggerStop = useCallback(async () => {
        if (requesting || stopping || stopped || pollingActiveRef.current)
            return;
        setConfirmAction(null);
        setNotice(undefined);
        setStopping(true);
        onBusyChange(true);
        try {
            const res = await fetch('/api/remote/stop', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: '{}',
            });
            if (!mountedRef.current)
                return;
            let payload = {};
            try {
                payload = readErrorPayload(await res.json());
            }
            catch {
                payload = {};
            }
            if (!mountedRef.current)
                return;
            if (res.status === 202 || (res.status === 409 && payload.error === 'already_stopping')) {
                enterStopped();
                return;
            }
            if (res.status === 409 && payload.error === 'already_restarting') {
                const bootId = payload.bootId ?? status?.bootId;
                if (bootId !== undefined) {
                    startPolling(bootId);
                    return;
                }
                setStopping(false);
                onBusyChange(false);
                setNotice({ kind: 'error', text: '服务已在重启中，请稍候。' });
                setStatusNonce((value) => value + 1);
                return;
            }
            setStopping(false);
            onBusyChange(false);
            if (res.status === 401) {
                setNotice({ kind: 'error', text: '未登录或登录已失效，请重新登录后再试。' });
                return;
            }
            if (res.status === 403) {
                setNotice({ kind: 'error', text: '请求未通过同源校验，请刷新页面后重试。' });
                return;
            }
            if (res.status === 415) {
                setNotice({ kind: 'error', text: '请求格式不受支持，请刷新页面后重试。' });
                return;
            }
            if (res.status === 503) {
                setNotice({ kind: 'error', text: describeStopUnsupported(payload.reason) });
                setStatusNonce((value) => value + 1);
                return;
            }
            setNotice({ kind: 'error', text: '停止失败，请检查运行终端或服务日志后重试。' });
        }
        catch {
            if (!mountedRef.current)
                return;
            setStopping(false);
            onBusyChange(false);
            setNotice({ kind: 'error', text: '停止请求失败，请检查网络连接或服务状态后重试。' });
        }
    }, [enterStopped, onBusyChange, requesting, startPolling, status?.bootId, stopped, stopping]);
    const locked = disabled || requesting || polling || stopping || stopped;
    const canRestart = status !== undefined && status.supported && !statusFailed;
    const canStop = status !== undefined && !statusFailed && (status.canStop ?? status.reason !== 'missing_app_exit');
    const restartButtonDisabled = locked || statusLoading || !canRestart;
    const stopButtonDisabled = locked || status === undefined || statusLoading || statusFailed || !canStop;
    return (_jsxs("section", { style: attention
            ? { ...cardStyle, borderColor: 'var(--dsw-alias-state-warning-primary, #d48806)' }
            : cardStyle, children: [_jsx("h2", { style: { fontSize: 16, fontWeight: 600, margin: '0 0 4px', color: 'var(--dsw-alias-label-primary, #333)' }, children: "\u670D\u52A1\u63A7\u5236" }), attention && (_jsx("p", { style: { fontSize: 13, margin: '0 0 10px', color: 'var(--dsw-alias-state-warning-primary, #d48806)' }, children: "\u63D2\u4EF6\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u70B9\u51FB\u300C\u91CD\u542F dsh web\u300D\u4F7F\u65B0\u7248\u672C\u751F\u6548\u3002" })), statusFailed ? (_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }, children: [_jsx("p", { style: { fontSize: 13, color: 'var(--dsw-alias-label-tertiary, #666)', margin: 0 }, children: "\u65E0\u6CD5\u8BFB\u53D6\u670D\u52A1\u72B6\u6001\uFF0C\u8BF7\u91CD\u8BD5\u3002" }), _jsx("button", { type: "button", onClick: retryStatus, disabled: locked || statusLoading, style: {
                            ...buttonStyle,
                            padding: '4px 12px',
                            background: 'none',
                            borderColor: 'var(--dsw-alias-border-l2, #d9d9d9)',
                            color: 'var(--dsw-alias-label-primary, #333)',
                            opacity: locked || statusLoading ? 0.5 : 1,
                            cursor: locked || statusLoading ? 'default' : 'pointer',
                        }, children: "\u91CD\u8BD5" })] })) : status === undefined ? (_jsx("p", { style: { fontSize: 13, color: 'var(--dsw-alias-label-tertiary, #666)', margin: 0 }, children: "\u6B63\u5728\u8BFB\u53D6\u670D\u52A1\u72B6\u6001\u2026" })) : (_jsxs(_Fragment, { children: [_jsx("p", { style: { fontSize: 13, color: 'var(--dsw-alias-label-tertiary, #666)', margin: '0 0 12px' }, children: status.supported ? describeMode(status) : describeUnsupported(status.reason) }), _jsxs("div", { style: { display: 'flex', gap: 8, flexWrap: 'wrap' }, children: [_jsxs("div", { style: { position: 'relative', display: 'inline-block' }, children: [_jsx("button", { type: "button", onClick: () => setConfirmAction('restart'), disabled: restartButtonDisabled, style: {
                                            ...buttonStyle,
                                            background: 'none',
                                            borderColor: 'var(--dsw-alias-state-error-primary, #d4380d)',
                                            color: 'var(--dsw-alias-state-error-primary, #d4380d)',
                                            opacity: restartButtonDisabled ? 0.5 : 1,
                                            cursor: restartButtonDisabled ? 'default' : 'pointer',
                                        }, children: "\u91CD\u542F dsh web" }), confirmAction === 'restart' && !restartButtonDisabled && (_jsxs("div", { role: "alertdialog", "aria-label": "\u786E\u8BA4\u91CD\u542F dsh web", style: POPOVER_STYLE, children: [_jsx("div", { "aria-hidden": true, style: POPOVER_ARROW_STYLE }), _jsx("div", { style: { fontSize: 13, color: 'var(--dsw-alias-label-primary, #333)', marginBottom: 10 }, children: "\u91CD\u542F\u671F\u95F4\u8FDE\u63A5\u4F1A\u77ED\u6682\u4E2D\u65AD\uFF0C\u6062\u590D\u540E\u9875\u9762\u5C06\u81EA\u52A8\u5237\u65B0\u3002" }), _jsxs("div", { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 }, children: [_jsx("button", { type: "button", onClick: () => setConfirmAction(null), disabled: locked, style: {
                                                            ...buttonStyle,
                                                            padding: '4px 12px',
                                                            background: 'none',
                                                            borderColor: 'var(--dsw-alias-border-l2, #d9d9d9)',
                                                            color: 'var(--dsw-alias-label-primary, #333)',
                                                        }, children: "\u53D6\u6D88" }), _jsx("button", { type: "button", onClick: () => void triggerRestart(), disabled: locked, style: {
                                                            ...buttonStyle,
                                                            padding: '4px 12px',
                                                            background: 'var(--dsw-alias-state-error-primary, #d4380d)',
                                                            color: '#ffffff',
                                                        }, children: "\u786E\u8BA4\u91CD\u542F" })] })] }))] }), _jsxs("div", { style: { position: 'relative', display: 'inline-block' }, children: [_jsx("button", { type: "button", onClick: () => setConfirmAction('stop'), disabled: stopButtonDisabled, style: {
                                            ...buttonStyle,
                                            background: 'none',
                                            borderColor: 'var(--dsw-alias-state-error-primary, #d4380d)',
                                            color: 'var(--dsw-alias-state-error-primary, #d4380d)',
                                            opacity: stopButtonDisabled ? 0.5 : 1,
                                            cursor: stopButtonDisabled ? 'default' : 'pointer',
                                        }, children: "\u505C\u6B62 dsh web" }), confirmAction === 'stop' && !stopButtonDisabled && (_jsxs("div", { role: "alertdialog", "aria-label": "\u786E\u8BA4\u505C\u6B62 dsh web", style: POPOVER_STYLE, children: [_jsx("div", { "aria-hidden": true, style: POPOVER_ARROW_STYLE }), _jsx("div", { style: { fontSize: 13, color: 'var(--dsw-alias-label-primary, #333)', marginBottom: 10 }, children: "\u505C\u6B62\u540E\u7F51\u9875\u8FDE\u63A5\u4F1A\u65AD\u5F00\uFF0C\u9700\u8981\u56DE\u5230\u7EC8\u7AEF\uFF08dsh web\uFF09\u6216\u670D\u52A1\u7BA1\u7406\u5668\u91CD\u65B0\u542F\u52A8\u3002" }), _jsxs("div", { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 }, children: [_jsx("button", { type: "button", onClick: () => setConfirmAction(null), disabled: locked, style: {
                                                            ...buttonStyle,
                                                            padding: '4px 12px',
                                                            background: 'none',
                                                            borderColor: 'var(--dsw-alias-border-l2, #d9d9d9)',
                                                            color: 'var(--dsw-alias-label-primary, #333)',
                                                        }, children: "\u53D6\u6D88" }), _jsx("button", { type: "button", onClick: () => void triggerStop(), disabled: locked, style: {
                                                            ...buttonStyle,
                                                            padding: '4px 12px',
                                                            background: 'var(--dsw-alias-state-error-primary, #d4380d)',
                                                            color: '#ffffff',
                                                        }, children: "\u786E\u8BA4\u505C\u6B62" })] })] }))] })] })] })), (requesting || polling || stopping || stopped) && (_jsx("p", { style: { fontSize: 13, color: 'var(--dsw-alias-label-tertiary, #666)', margin: '8px 0 0' }, children: stopped
                    ? STOPPED_TEXT
                    : stopping
                        ? STOPPING_TEXT
                        : polling
                            ? WAITING_TEXT
                            : REQUESTING_TEXT })), notice !== undefined && (_jsx("p", { style: { fontSize: 13, color: notice.kind === 'ok' ? 'var(--dsw-alias-state-success-primary, #237804)' : 'var(--dsw-alias-state-error-primary, #d4380d)', margin: '8px 0 0' }, children: notice.text }))] }));
}
