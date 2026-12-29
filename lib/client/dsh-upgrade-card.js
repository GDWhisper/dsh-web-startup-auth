import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from 'react';
import { isConfirmedWebAuthUnauthorized } from "./restart-card.js";
import { DSH_UPGRADE_STATUS_PATH, DshUpgradeClient, formatNodeWarning, formatPluginIncompatibleReason, isDshUpgradeTerminalPhase, parseDshUpgradeStatusState, } from "./dsh-upgrade-store.js";
const client = new DshUpgradeClient();
const READING_TEXT = '正在读取 DSH 升级状态…';
const CHECKING_TEXT = '正在检查 DSH 版本…';
const LOAD_FAILED_TEXT = '无法读取 DSH 升级状态，请点击「检查更新」重试。';
const WAITING_TEXT = '正在升级 DSH 并重启服务，等待服务恢复…';
const TIMEOUT_TEXT = '升级后 15 分钟内未检测到服务恢复，请检查运行终端、服务日志或执行 dsh web status；也可点击「检查更新」重试。';
/** Initial delay before polling the server after an upgrade starts. */
const INITIAL_POLL_DELAY_MS = 2000;
/** Delay between consecutive recovery poll requests. */
const POLL_INTERVAL_MS = 1500;
/** Per-request timeout for recovery polling. */
const POLL_REQUEST_TIMEOUT_MS = 2500;
/** Overall recovery window before giving up and unlocking the UI. */
const POLL_TIMEOUT_MS = 15 * 60 * 1000;
const REASON_TEXT = {
    missing_app_exit: '当前宿主不支持退出重启，无法自动升级。',
    random_port: '当前使用随机端口（--port 0）或未正常监听，不支持自动升级。',
    exit_mode: '当前为退出码托管模式（DSH_WEB_RESTART_MODE=exit），外部管理器可能在安装中途重启服务，无法保证安全；请改用默认自重启模式或在终端手动升级。',
    no_install_anchor: '无法定位 DSH 的安装位置，无法自动升级，请手动升级后重启。',
    unreadable_install: '无法读取 DSH 安装信息，无法自动升级，请手动升级后重启。',
    linked_install: '当前 DSH 为链接安装（npm/pnpm link），请更新链接的源码目录后重启。',
    unmanaged_install: '未检测到由 npm/pnpm 全局安装的 DSH（例如桌面版内置运行时），无法自动升级，请手动升级。',
    restart_in_progress: '服务正在重启或停止，请稍后再试。',
    plugin_update_in_progress: '插件更新正在进行，请稍后再试。',
    'plugin-manifest-unreadable': '无法读取本插件的 DSH 兼容范围，为避免升级后插件失效，已阻止升级；请重新安装本插件后重试。',
    no_plugin_manager: '无法读取宿主的 registry 配置，暂时无法检查更新。',
    no_registry: '未配置 npm registry，无法检查更新。',
    'host-version-unavailable': '无法读取当前 DSH 宿主版本（升级/回滚健康检查需核对版本号），为避免误判已阻止自动升级，请在终端手动升级。',
};
function reasonText(reason, state) {
    if (reason === undefined)
        return undefined;
    if (reason === 'plugin-incompatible') {
        return formatPluginIncompatibleReason(state);
    }
    if (reason === 'rollback-unavailable') {
        return `当前版本${state?.current === undefined ? '' : ` v${state.current}`} 不在 registry 的可用版本中，无法保证升级失败时自动回滚，已阻止升级。`;
    }
    if (reason === 'target-unavailable') {
        return `目标版本${state?.latest === undefined ? '' : ` v${state.latest}`} 在 registry 中不可用，请稍后重试。`;
    }
    return REASON_TEXT[reason];
}
function describeState(state) {
    switch (state.status) {
        case 'current':
            return { text: `当前已是最新可用版本 v${state.latest ?? state.current}（${state.channel === 'next' ? 'next' : state.channel === 'latest' ? 'latest' : '官方'} 通道）。`, tone: 'success' };
        case 'available':
            return { text: `发现新版本 v${state.latest ?? ''}（当前 v${state.current}，${state.channel === 'next' ? 'next' : state.channel === 'latest' ? 'latest' : '官方'} 通道）。`, tone: 'primary' };
        case 'blocked':
            return { text: `发现 v${state.latest ?? ''}，但无法安全升级：${reasonText(state.reason, state) ?? state.message ?? '预检未通过。'}`, tone: 'error' };
        case 'unsupported':
            return { text: reasonText(state.reason, state) ?? state.message ?? '当前环境不支持自动升级。', tone: 'primary' };
        case 'applying':
            return { text: '正在升级 DSH 并重启服务…', tone: 'primary' };
        case 'busy':
            return {
                text: state.reason === 'plugin_update_in_progress'
                    ? '插件更新正在进行，请稍后再试。'
                    : '服务正在重启或停止，请稍后再试。',
                tone: 'muted',
            };
        case 'failed':
            return { text: state.message !== undefined ? `检查更新失败：${state.message}` : '检查更新失败。', tone: 'error' };
    }
}
function toneClass(tone) {
    return tone === 'primary' ? '' : `dsh-wsa-status-text--${tone}`;
}
function terminalBanner(record) {
    if (record === undefined || !isDshUpgradeTerminalPhase(record.phase))
        return undefined;
    if (record.phase === 'succeeded') {
        return { tone: 'success', title: `已从 v${record.from} 升级到 v${record.to}` };
    }
    if (record.phase === 'rolled-back') {
        return {
            tone: 'warning',
            title: `升级到 v${record.to} 失败，已自动回滚到 v${record.from}`,
            ...(record.message === undefined ? {} : { detail: record.message }),
        };
    }
    switch (record.failure) {
        case 'parent-timeout':
            return {
                tone: 'error',
                title: `升级到 v${record.to} 未执行（未修改任何文件）`,
                detail: '等待当前 DSH 进程退出超时；旧进程可能仍在运行，也可能随后停止。请确认当前服务状态。',
            };
        case 'worker-start':
            return {
                tone: 'error',
                title: `升级到 v${record.to} 未能启动，当前服务未受影响`,
                detail: record.message ?? '后台升级进程未能启动或未响应，可稍后重试。',
            };
        case 'target-not-stopped':
            return {
                tone: 'error',
                title: `升级到 v${record.to} 失败，新服务未退出且未能自动回滚`,
                ...(record.message === undefined ? {} : { detail: record.message }),
            };
        case 'rollback-failed':
            return {
                tone: 'error',
                title: `升级到 v${record.to} 失败，且未能恢复旧版本`,
                detail: `${record.message ?? '请在终端运行 dsh web status 并查看升级日志。'} 点「知道了」仅关闭此提示，存储备份目录（.storage-backup）会保留供人工恢复，完成恢复后请手动删除该备份目录。`,
            };
        case 'worker-error':
            return {
                tone: 'error',
                title: `升级到 v${record.to} 失败（状态未知）`,
                ...(record.message === undefined ? {} : { detail: record.message }),
            };
        case 'worker-lost':
            return {
                tone: 'error',
                title: `升级到 v${record.to} 中断（状态未知）`,
                detail: record.message ?? '升级 worker 提前退出，请在终端确认服务状态与升级日志。',
            };
        default:
            return {
                tone: 'error',
                title: `升级到 v${record.to} 失败`,
                detail: record.message ?? '请查看升级日志或运行 dsh web status 确认当前服务状态。',
            };
    }
}
function refusalText(outcome, state) {
    if (outcome.error === 'upgrade_in_progress')
        return 'DSH 升级已在进行中，请稍候。';
    if (outcome.error === 'restart_in_progress')
        return '服务正在重启或停止，请稍后再试。';
    if (outcome.error === 'version_changed')
        return '可用版本已变化，请点击「检查更新」后重试。';
    if (outcome.error === 'version_not_newer')
        return '该版本不高于当前运行的 DSH 版本。';
    if (outcome.error === 'invalid_version')
        return '目标版本格式无效，请重新检查更新。';
    if (outcome.reason !== undefined) {
        const text = reasonText(outcome.reason, state);
        if (text !== undefined)
            return text;
    }
    if (outcome.error === 'worker_spawn_failed' || outcome.error === 'journal_write_failed' || outcome.error === 'install_plan_failed') {
        return outcome.message !== undefined ? `无法启动升级：${outcome.message}` : '无法启动升级，请稍后重试。';
    }
    if (outcome.error === 'worker_not_ready')
        return '升级后台进程未能启动，当前服务未受影响。请重试或检查升级日志。';
    if (outcome.error === 'check_failed') {
        return outcome.message !== undefined ? `检查更新失败：${outcome.message}` : '检查更新失败，请稍后重试。';
    }
    return outcome.message !== undefined ? `升级请求被拒绝：${outcome.message}` : '升级请求被拒绝，请稍后重试。';
}
/**
 * Renders the "DSH 升级" card with pre-flight status awareness, a confirm bar,
 * snapshotted upgrade outcomes, and recovery polling until the worker finishes.
 */
export function DshUpgradeCard({ takePrefetch, disabled, onBusyChange, onUpdateAvailable }) {
    const [prefetch] = useState(takePrefetch);
    const [state, setState] = useState(() => {
        const settled = prefetch.settled;
        return settled !== undefined && 'body' in settled && settled.body !== undefined ? settled.body : undefined;
    });
    const [loadFailed, setLoadFailed] = useState(() => {
        const settled = prefetch.settled;
        return settled !== undefined && !('body' in settled && settled.body !== undefined);
    });
    const [loadError, setLoadError] = useState(() => {
        const settled = prefetch.settled;
        return settled !== undefined && !('body' in settled && settled.body !== undefined) ? client.lastError() : undefined;
    });
    const [checking, setChecking] = useState(false);
    const [confirmApply, setConfirmApply] = useState(false);
    const [requesting, setRequesting] = useState(false);
    const [polling, setPolling] = useState(false);
    const [pollTimedOut, setPollTimedOut] = useState(false);
    const [dismissing, setDismissing] = useState(false);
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
    const startPolling = useCallback(() => {
        if (pollingActiveRef.current || !mountedRef.current)
            return;
        pollingActiveRef.current = true;
        pollTimedOutRef.current = false;
        setPollTimedOut(false);
        setConfirmApply(false);
        setRequesting(false);
        setPolling(true);
        setNotice(undefined);
        onBusyChange(true);
        const deadline = Date.now() + POLL_TIMEOUT_MS;
        const failTimeout = () => {
            if (!pollingActiveRef.current || !mountedRef.current)
                return;
            pollTimedOutRef.current = true;
            cleanupPolling();
            setPolling(false);
            setPollTimedOut(true);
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
                const res = await fetch(DSH_UPGRADE_STATUS_PATH, {
                    credentials: 'same-origin',
                    cache: 'no-store',
                    signal: controller.signal,
                });
                if (!pollingActiveRef.current || !mountedRef.current)
                    return;
                if (res.status === 200) {
                    let parsed;
                    try {
                        parsed = parseDshUpgradeStatusState(await res.json());
                    }
                    catch {
                        parsed = undefined;
                    }
                    if (!pollingActiveRef.current || !mountedRef.current)
                        return;
                    if (parsed !== undefined && !parsed.active) {
                        cleanupPolling();
                        window.location.reload();
                        return;
                    }
                }
                else if (res.status === 401) {
                    const contentType = res.headers.get('content-type');
                    let body;
                    try {
                        body = await res.json();
                    }
                    catch {
                        body = undefined;
                    }
                    if (!pollingActiveRef.current || !mountedRef.current)
                        return;
                    if (isConfirmedWebAuthUnauthorized(res.status, contentType, body)) {
                        cleanupPolling();
                        window.location.reload();
                        return;
                    }
                }
            }
            catch {
                // Server is down or the request timed out; keep polling.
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
        if (prefetch.settled !== undefined)
            return;
        let cancelled = false;
        if (prefetch.pending !== undefined) {
            void prefetch.pending.then((result) => {
                if (cancelled)
                    return;
                if ('body' in result && result.body !== undefined) {
                    setState(result.body);
                    setLoadFailed(false);
                    setLoadError(undefined);
                }
                else {
                    setLoadFailed(true);
                    setLoadError(client.lastError());
                }
            });
        }
        else {
            void client.check().then((result) => {
                if (cancelled)
                    return;
                if (result !== undefined) {
                    setState(result);
                    setLoadFailed(false);
                    setLoadError(undefined);
                }
                else {
                    setLoadFailed(true);
                    setLoadError(client.lastError());
                }
            });
        }
        return () => { cancelled = true; };
    }, [prefetch.pending, prefetch.settled]);
    useEffect(() => {
        onUpdateAvailable?.(state?.status === 'available');
        return () => { onUpdateAvailable?.(false); };
    }, [onUpdateAvailable, state?.status]);
    useEffect(() => {
        if (state?.status === 'applying' && !pollTimedOut)
            startPolling();
    }, [pollTimedOut, state?.status, startPolling]);
    const refresh = useCallback(async () => {
        setChecking(true);
        setNotice(undefined);
        setConfirmApply(false);
        try {
            const result = await client.check(true);
            if (result !== undefined) {
                setState(result);
                setLoadFailed(false);
                setLoadError(undefined);
                setPollTimedOut(false);
            }
            else if (state === undefined) {
                setLoadFailed(true);
                setLoadError(client.lastError());
            }
            else {
                const reason = client.lastError();
                setNotice({ kind: 'error', text: reason !== undefined ? `无法读取 DSH 升级状态（${reason}），请稍后重试。` : '无法读取 DSH 升级状态，请稍后重试。' });
            }
        }
        finally {
            setChecking(false);
        }
    }, [state]);
    const startUpgrade = useCallback(async (version) => {
        if (requesting || pollingActiveRef.current)
            return;
        setConfirmApply(false);
        setNotice(undefined);
        setRequesting(true);
        onBusyChange(true);
        try {
            const outcome = await client.apply(version);
            if (!mountedRef.current)
                return;
            if (outcome.kind === 'accepted' || outcome.kind === 'unknown') {
                startPolling();
                return;
            }
            setRequesting(false);
            onBusyChange(false);
            setNotice({ kind: 'error', text: refusalText(outcome, state) });
            void client.check(true).then((next) => {
                if (!mountedRef.current)
                    return;
                if (next !== undefined) {
                    setState(next);
                    setLoadFailed(false);
                    setLoadError(undefined);
                }
            });
        }
        catch (error) {
            if (!mountedRef.current)
                return;
            setRequesting(false);
            onBusyChange(false);
            setNotice({ kind: 'error', text: `升级请求失败：${error instanceof Error ? error.message : String(error)}` });
        }
    }, [onBusyChange, requesting, startPolling, state]);
    const dismissOutcome = useCallback(async () => {
        if (dismissing)
            return;
        setDismissing(true);
        setNotice(undefined);
        try {
            const result = await client.dismiss();
            if (!mountedRef.current)
                return;
            if (result.kind === 'cleared') {
                setState(previous => previous === undefined ? previous : { ...previous, upgrade: undefined });
                return;
            }
            if (result.kind === 'active') {
                setNotice({ kind: 'warning', text: '升级仍在进行中，暂时无法清除记录。' });
                return;
            }
            setNotice({ kind: 'error', text: result.message !== undefined ? `清除记录失败：${result.message}` : '清除记录失败，请重试。' });
        }
        finally {
            if (mountedRef.current)
                setDismissing(false);
        }
    }, [dismissing]);
    const locked = disabled || checking || requesting || polling || dismissing
        || (state?.status === 'applying' && !pollTimedOut);
    const description = state === undefined ? undefined : describeState(state);
    const upgradeable = state?.status === 'available' && typeof state.latest === 'string';
    const nodeWarning = upgradeable && state?.warning === 'node-incompatible' ? formatNodeWarning(state) : undefined;
    const banner = terminalBanner(state?.upgrade);
    const currentLabel = state !== undefined && state.current !== '' ? `（当前 v${state.current}）` : '';
    const managerHint = state?.capability.manager !== undefined
        ? (state.capability.supported
            ? `${state.capability.manager} 全局安装 · 升级会替换全局 @deepseek-ai/dsh 并自动重启。`
            : `${state.capability.manager} 全局安装；当前环境暂不支持自动升级。`)
        : '需要由 npm/pnpm 全局安装的 DSH（自重启模式）才能自动升级。';
    return (_jsxs("section", { className: "dsh-wsa-group", children: [_jsxs("div", { className: "dsh-wsa-group-head", children: [_jsx("h2", { className: "dsh-wsa-group-title", children: "DSH \u5347\u7EA7" }), _jsx("button", { type: "button", onClick: () => void refresh(), disabled: locked, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: checking ? CHECKING_TEXT : '检查更新' })] }), _jsx("div", { className: "dsh-wsa-list", children: _jsxs("div", { className: "dsh-wsa-row-stack", children: [_jsxs("div", { className: "dsh-wsa-row-main", children: [_jsxs("div", { className: "dsh-wsa-row-body", children: [_jsxs("div", { className: "dsh-wsa-row-label", children: ["DeepSeek Harness", currentLabel] }), _jsx("p", { className: `dsh-wsa-row-desc dsh-wsa-status-text ${checking ? 'dsh-wsa-status-text--muted' : description === undefined ? (loadFailed ? 'dsh-wsa-status-text--error' : 'dsh-wsa-status-text--muted') : toneClass(description.tone)}`, children: checking
                                                ? CHECKING_TEXT
                                                : description === undefined
                                                    ? (loadFailed
                                                        ? (loadError !== undefined ? `无法读取 DSH 升级状态（${loadError}），请点击「检查更新」重试。` : LOAD_FAILED_TEXT)
                                                        : READING_TEXT)
                                                    : description.text }), _jsx("p", { className: "dsh-wsa-row-hint", children: managerHint })] }), upgradeable && !confirmApply && !polling && (_jsx("div", { className: "dsh-wsa-row-control", children: _jsxs("button", { type: "button", onClick: () => { setNotice(undefined); setConfirmApply(true); }, disabled: locked, className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm", children: ["\u5347\u7EA7\u5230 v", state.latest] }) }))] }), nodeWarning !== undefined && !polling && (_jsx("div", { className: "dsh-wsa-notice dsh-wsa-notice--warning", role: "status", children: _jsx("span", { children: nodeWarning }) })), upgradeable && confirmApply && (_jsxs("div", { className: "dsh-wsa-confirm-bar", children: [_jsxs("span", { className: "dsh-wsa-confirm-text", children: ["\u5C06\u505C\u6B62\u5F53\u524D\u670D\u52A1\u3001\u5168\u5C40\u5B89\u88C5 @deepseek-ai/dsh@", state.latest, " \u5E76\u91CD\u542F\uFF0C\u671F\u95F4\u7F51\u9875\u8FDE\u63A5\u4F1A\u4E2D\u65AD\uFF0C\u53EF\u80FD\u9700\u8981\u6570\u5206\u949F\uFF1B\u5347\u7EA7\u524D\u4F1A\u81EA\u52A8\u5907\u4EFD\u5B58\u50A8\u6587\u4EF6\uFF08\u5DE5\u4F5C\u533A\u3001\u5B9A\u65F6\u4EFB\u52A1\u7B49\uFF09\uFF0C\u5B89\u88C5\u6216\u542F\u52A8\u5931\u8D25\u4F1A\u5C1D\u8BD5\u81EA\u52A8\u56DE\u6EDA\u5230 v", state.current, " \u5E76\u6062\u590D\u8FD9\u4E9B\u5907\u4EFD\u3002"] }), _jsxs("div", { className: "dsh-wsa-btn-group", children: [_jsx("button", { type: "button", onClick: () => setConfirmApply(false), className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: "\u53D6\u6D88" }), _jsx("button", { type: "button", onClick: () => void startUpgrade(state.latest), disabled: locked, className: "dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm", children: "\u786E\u8BA4\u5347\u7EA7\u5E76\u91CD\u542F" })] })] })), polling && (_jsx("div", { className: "dsh-wsa-notice dsh-wsa-notice--info", role: "status", children: _jsx("span", { children: WAITING_TEXT }) })), banner !== undefined && !polling && (_jsxs("div", { className: `dsh-wsa-notice dsh-wsa-notice--${banner.tone}`, role: banner.tone === 'success' ? 'status' : 'alert', children: [_jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }, children: [_jsx("span", { className: "dsh-wsa-notice-title", children: banner.title }), banner.detail !== undefined && _jsx("span", { className: "dsh-wsa-row-hint", children: banner.detail })] }), _jsx("button", { type: "button", onClick: () => void dismissOutcome(), disabled: disabled || dismissing, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", style: { flexShrink: 0 }, children: dismissing ? '清除中…' : '知道了' })] }))] }) }), notice !== undefined && (_jsx("div", { className: `dsh-wsa-notice dsh-wsa-notice--${notice.kind}`, role: notice.kind === 'info' ? 'status' : 'alert', children: _jsx("span", { children: notice.text }) }))] }));
}
/** Prefetch at bundle load, mirroring `startUpdatePrefetch` in `update-card.tsx`. */
export function startDshUpgradePrefetch() {
    let inflight = client.check().then((body) => (body !== undefined ? { body } : { failed: true }), () => ({ failed: true }));
    let settled;
    void inflight.then((value) => { settled = value; });
    return () => {
        const taken = { settled, pending: inflight };
        settled = undefined;
        inflight = undefined;
        return taken;
    };
}
