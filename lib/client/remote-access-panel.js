import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
const ACCESS_POLL_MS = 5000;
const REQUEST_TIMEOUT_MS = 15000;
const NOTICE_MS = 6000;
function formatTime(ms) {
    try {
        return new Intl.DateTimeFormat('zh-CN', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
        }).format(new Date(ms));
    }
    catch {
        return new Date(ms).toLocaleString();
    }
}
function formatRemaining(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
function deviceLabel(device) {
    const browser = device.browser ?? '';
    const platform = device.platform ?? '';
    if (browser !== '' && platform !== '')
        return `${browser} · ${platform}`;
    if (browser !== '')
        return browser;
    if (platform !== '')
        return platform;
    return '未知设备';
}
/** Normalize an absolute HTTP(S) root to a trailing-slash URL. */
function normalizeBase(raw) {
    try {
        const url = new URL(raw);
        if (url.protocol !== 'http:' && url.protocol !== 'https:')
            return undefined;
        url.search = '';
        url.hash = '';
        if (!url.pathname.endsWith('/'))
            url.pathname += '/';
        return url;
    }
    catch {
        return undefined;
    }
}
function baseFromLocation() {
    if (typeof window === 'undefined')
        return undefined;
    return normalizeBase(`${window.location.origin}/`);
}
/** Whether a hostname cannot be reached by another device. */
function isUnusableHost(hostname) {
    let host = hostname.toLowerCase();
    if (host.endsWith('.'))
        host = host.slice(0, -1);
    if (host.startsWith('[') && host.endsWith(']'))
        host = host.slice(1, -1);
    if (host === 'localhost'
        || host.endsWith('.localhost')
        || host === '0.0.0.0'
        || host.startsWith('127.'))
        return true;
    if (host === '::' || host === '::1' || /^0+(?::0+){7}$/.test(host))
        return true;
    if (host.startsWith('::ffff:')) {
        const tail = host.slice('::ffff:'.length);
        if (tail.startsWith('127.'))
            return true;
        const groups = tail.split(':');
        if (groups.length === 2 && /^7f[0-9a-f]{2}$/.test(groups[0] ?? '') && /^[0-9a-f]{1,4}$/.test(groups[1] ?? ''))
            return true;
    }
    return false;
}
async function copyText(text) {
    try {
        if (typeof navigator !== 'undefined' && navigator.clipboard !== undefined) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    }
    catch {
        // Clipboard API is frequently blocked on plain HTTP; fall through.
    }
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let area;
    try {
        area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const copied = typeof document.execCommand === 'function' && document.execCommand('copy');
        return copied;
    }
    catch {
        return false;
    }
    finally {
        area?.remove();
        previousFocus?.focus?.();
    }
}
function Notice({ notice }) {
    if (notice === undefined)
        return null;
    const className = notice.kind === 'success'
        ? 'dsh-wsa-notice dsh-wsa-notice--success'
        : notice.kind === 'error'
            ? 'dsh-wsa-notice dsh-wsa-notice--error'
            : 'dsh-wsa-notice dsh-wsa-notice--info';
    return (_jsx("div", { className: className, role: notice.kind === 'error' ? 'alert' : 'status', children: _jsx("span", { children: notice.text }) }));
}
/**
 * Render the remote-access tab content.
 * @param props - active-tab flag and whether admin registration is still pending.
 * @returns the address card, invitation card and device list.
 */
export function RemoteAccessPanel({ active, registrationPending }) {
    const [data, setData] = useState(undefined);
    const [loadError, setLoadError] = useState(undefined);
    const [reloadToken, setReloadToken] = useState(0);
    const [invite, setInvite] = useState(undefined);
    const [now, setNow] = useState(() => Date.now());
    const [notice, setNotice] = useState(undefined);
    const [confirmingDevice, setConfirmingDevice] = useState(undefined);
    const [busy, setBusy] = useState(null);
    const noticeTimer = useRef(undefined);
    const showNotice = useCallback((next) => {
        if (noticeTimer.current !== undefined) {
            window.clearTimeout(noticeTimer.current);
            noticeTimer.current = undefined;
        }
        setNotice(next);
        if (next !== undefined) {
            noticeTimer.current = window.setTimeout(() => {
                noticeTimer.current = undefined;
                setNotice(undefined);
            }, NOTICE_MS);
        }
    }, []);
    useEffect(() => {
        return () => {
            if (noticeTimer.current !== undefined)
                window.clearTimeout(noticeTimer.current);
        };
    }, []);
    useEffect(() => {
        if (!active)
            return;
        let cancelled = false;
        let inFlight = false;
        let current;
        const load = async () => {
            if (inFlight)
                return;
            inFlight = true;
            const controller = new AbortController();
            current = controller;
            const timeout = window.setTimeout(() => { controller.abort(); }, REQUEST_TIMEOUT_MS);
            try {
                const res = await fetch('/api/remote/access', { cache: 'no-store', signal: controller.signal });
                if (res.status === 401) {
                    if (!cancelled)
                        setLoadError('登录状态已失效，请重新登录。');
                    return;
                }
                if (!res.ok)
                    throw new Error(`HTTP ${res.status}`);
                const next = await res.json();
                if (cancelled)
                    return;
                setData(next);
                setLoadError(undefined);
            }
            catch (error) {
                if (cancelled)
                    return;
                if (error instanceof DOMException && error.name === 'AbortError') {
                    setLoadError('读取远程访问状态超时，请重试。');
                    return;
                }
                setLoadError('无法读取远程访问状态，请重试。');
            }
            finally {
                window.clearTimeout(timeout);
                if (current === controller)
                    current = undefined;
                inFlight = false;
            }
        };
        void load();
        const timer = window.setInterval(() => { void load(); }, ACCESS_POLL_MS);
        return () => {
            cancelled = true;
            current?.abort();
            window.clearInterval(timer);
        };
    }, [active, reloadToken]);
    useEffect(() => {
        if (invite === undefined)
            return;
        setNow(Date.now());
        const interval = window.setInterval(() => setNow(Date.now()), 500);
        const timeout = window.setTimeout(() => {
            setInvite(current => current === invite ? undefined : current);
            showNotice({ area: 'invite', kind: 'info', text: '一次性登录邀请已过期，请重新生成。' });
        }, Math.max(0, invite.expiresAt - Date.now()));
        return () => {
            window.clearInterval(interval);
            window.clearTimeout(timeout);
        };
    }, [invite, showNotice]);
    const base = normalizeBase(data?.publicUrl ?? '') ?? baseFromLocation();
    const usableBase = base !== undefined && !isUnusableHost(base.hostname);
    const baseWarning = base === undefined
        ? '无法解析当前访问地址。'
        : !usableBase
            ? '当前访问地址是回环或通配地址，另一台设备无法访问。请用局域网 IP 访问，或启动时设置 --public-url。'
            : undefined;
    const httpWarning = base?.protocol === 'http:';
    const reload = useCallback(() => {
        setLoadError(undefined);
        setReloadToken(value => value + 1);
    }, []);
    const generateInvite = useCallback(async () => {
        if (busy !== null || !usableBase || base === undefined || registrationPending)
            return;
        setBusy('invite');
        showNotice(undefined);
        try {
            const res = await fetch('/api/remote/invite', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: '{}',
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok
                || typeof body.token !== 'string'
                || body.token === ''
                || typeof body.ttlMs !== 'number'
                || !Number.isFinite(body.ttlMs)
                || body.ttlMs <= 0) {
                showNotice({
                    area: 'invite',
                    kind: 'error',
                    text: typeof body.error === 'string' ? body.error : '生成登录邀请失败，请重试',
                });
                return;
            }
            const url = new URL('login', base).href + '#invite=' + body.token;
            setInvite({ url, expiresAt: Date.now() + body.ttlMs });
            setNow(Date.now());
            setConfirmingDevice(undefined);
        }
        catch {
            showNotice({ area: 'invite', kind: 'error', text: '生成登录邀请失败，请重试' });
        }
        finally {
            setBusy(null);
        }
    }, [busy, usableBase, base, registrationPending, showNotice]);
    const cancelInvite = useCallback(async () => {
        if (busy !== null)
            return;
        setBusy('cancel');
        try {
            const res = await fetch('/api/remote/invite/cancel', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: '{}',
            });
            if (!res.ok) {
                showNotice({ area: 'invite', kind: 'error', text: '取消登录邀请失败，请重试' });
                return;
            }
            setInvite(undefined);
            showNotice({ area: 'invite', kind: 'info', text: '已取消一次性登录邀请。' });
        }
        catch {
            showNotice({ area: 'invite', kind: 'error', text: '取消登录邀请失败，请重试' });
        }
        finally {
            setBusy(null);
        }
    }, [busy, showNotice]);
    const copy = useCallback(async (area, text, success) => {
        const copied = await copyText(text);
        showNotice({
            area,
            kind: copied ? 'success' : 'error',
            text: copied ? success : '复制失败，请手动选择并复制。',
        });
    }, [showNotice]);
    const revokeDevice = useCallback(async (device) => {
        if (busy !== null)
            return;
        setBusy('revoke');
        setConfirmingDevice(undefined);
        try {
            const res = await fetch('/api/remote/devices/revoke', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ id: device.id }),
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) {
                showNotice({
                    area: 'devices',
                    kind: 'error',
                    text: typeof body.error === 'string' ? body.error : '退出设备失败，请重试',
                });
                return;
            }
            showNotice({ area: 'devices', kind: 'success', text: `已退出 ${deviceLabel(device)} 的登录。` });
            reload();
        }
        catch {
            showNotice({ area: 'devices', kind: 'error', text: '退出设备失败，请重试' });
        }
        finally {
            setBusy(null);
        }
    }, [busy, reload, showNotice]);
    const loading = data === undefined && loadError === undefined;
    const remainingMs = invite === undefined ? 0 : invite.expiresAt - now;
    return (_jsxs("div", { className: "dsh-wsa-access", children: [loadError !== undefined && (_jsxs("div", { className: "dsh-wsa-notice dsh-wsa-notice--error", role: "alert", children: [_jsx("span", { children: loadError }), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", onClick: reload, children: "\u91CD\u8BD5" })] })), loading && (_jsx("div", { className: "dsh-wsa-list", children: _jsx("div", { className: "dsh-wsa-row", children: _jsx("div", { className: "dsh-wsa-row-body", children: _jsx("div", { className: "dsh-wsa-row-label", children: "\u6B63\u5728\u8BFB\u53D6\u8FDC\u7A0B\u8BBF\u95EE\u72B6\u6001\u2026" }) }) }) })), data !== undefined && (_jsxs(_Fragment, { children: [_jsxs("section", { className: "dsh-wsa-group", children: [_jsxs("div", { className: "dsh-wsa-group-head", children: [_jsx("h2", { className: "dsh-wsa-group-title", children: "\u8BBF\u95EE\u5730\u5740" }), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm", onClick: reload, children: "\u5237\u65B0" })] }), _jsx("div", { className: "dsh-wsa-list", children: _jsxs("div", { className: "dsh-wsa-row-stack", children: [_jsxs("div", { className: "dsh-wsa-row-main", children: [_jsxs("div", { className: "dsh-wsa-row-body", children: [_jsx("div", { className: "dsh-wsa-row-label", children: data.publicUrl !== undefined ? '对外访问地址' : '当前访问地址' }), _jsx("p", { className: "dsh-wsa-row-desc", children: _jsx("code", { className: "dsh-wsa-code", children: base?.href ?? '无法解析访问地址' }) }), baseWarning !== undefined && (_jsx("p", { className: "dsh-wsa-access-warning", children: baseWarning })), httpWarning && (_jsx("p", { className: "dsh-wsa-access-warning", children: "\u5F53\u524D\u4E3A HTTP \u660E\u6587\u8FDE\u63A5\uFF0C\u767B\u5F55\u51ED\u636E\u4F1A\u660E\u6587\u4F20\u8F93\uFF1B\u8BF7\u4EC5\u5728\u53EF\u4FE1\u5C40\u57DF\u7F51\u4F7F\u7528\uFF0C\u6216\u914D\u7F6E HTTPS\u3002" }))] }), _jsx("div", { className: "dsh-wsa-row-control", children: _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", disabled: base === undefined, onClick: () => { if (base !== undefined)
                                                            void copy('address', base.href, '已复制访问地址。'); }, children: "\u590D\u5236\u5730\u5740" }) })] }), notice?.area === 'address' && _jsx(Notice, { notice: notice })] }) })] }), _jsxs("section", { className: "dsh-wsa-group", children: [_jsx("h2", { className: "dsh-wsa-group-title", children: "\u4E00\u6B21\u6027\u767B\u5F55" }), _jsx("div", { className: "dsh-wsa-list", children: _jsxs("div", { className: "dsh-wsa-row-stack", children: [_jsxs("div", { className: "dsh-wsa-row-main", children: [_jsxs("div", { className: "dsh-wsa-row-body", children: [_jsx("div", { className: "dsh-wsa-row-label", children: "\u4E8C\u7EF4\u7801 / \u767B\u5F55\u94FE\u63A5" }), _jsx("p", { className: "dsh-wsa-row-desc", children: "\u5728\u53E6\u4E00\u53F0\u8BBE\u5907\u7684\u6D4F\u89C8\u5668\u4E2D\u626B\u7801\u6216\u6253\u5F00\u94FE\u63A5\u5373\u53EF\u767B\u5F55\u4E00\u6B21\uFF1B\u9080\u8BF7\u53EA\u80FD\u4F7F\u7528\u4E00\u6B21\uFF0C\u9ED8\u8BA4 2 \u5206\u949F\u5185\u6709\u6548\u3002" }), registrationPending && (_jsx("p", { className: "dsh-wsa-row-hint", children: "\u5C1A\u672A\u8BBE\u7F6E\u7BA1\u7406\u5458\u8D26\u53F7\uFF0C\u65E0\u6CD5\u751F\u6210\u767B\u5F55\u9080\u8BF7\u3002" })), !usableBase && !registrationPending && (_jsx("p", { className: "dsh-wsa-row-hint", children: "\u5F53\u524D\u8BBF\u95EE\u5730\u5740\u65E0\u6CD5\u4F9B\u53E6\u4E00\u53F0\u8BBE\u5907\u4F7F\u7528\uFF0C\u8BF7\u5148\u4FEE\u6B63\u8BBF\u95EE\u5730\u5740\u3002" }))] }), _jsxs("div", { className: "dsh-wsa-row-control", children: [invite !== undefined && (_jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm", disabled: busy !== null, onClick: () => { void cancelInvite(); }, children: "\u53D6\u6D88" })), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm", disabled: busy !== null || !usableBase || registrationPending, onClick: () => { void generateInvite(); }, children: busy === 'invite' ? '生成中…' : invite !== undefined ? '重新生成' : '生成二维码' })] })] }), invite !== undefined && (_jsxs("div", { className: "dsh-wsa-invite", children: [_jsx("div", { className: "dsh-wsa-invite-qr", role: "img", "aria-label": "\u4E00\u6B21\u6027\u767B\u5F55\u4E8C\u7EF4\u7801", children: _jsx(QRCodeSVG, { value: invite.url, size: 196, marginSize: 3, level: "M", bgColor: "#ffffff", fgColor: "#111111", "aria-hidden": "true" }) }), _jsxs("div", { className: "dsh-wsa-invite-body", children: [_jsxs("p", { className: "dsh-wsa-invite-countdown", children: ["\u6709\u6548\u671F\u8FD8\u5269 ", _jsx("strong", { children: formatRemaining(remainingMs) }), "\uFF0C\u53EA\u80FD\u4F7F\u7528\u4E00\u6B21\u3002"] }), _jsxs("div", { className: "dsh-wsa-invite-linkrow", children: [_jsx("code", { className: "dsh-wsa-invite-link", children: invite.url }), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", onClick: () => { void copy('invite', invite.url, '已复制一次性登录链接。'); }, children: "\u590D\u5236\u767B\u5F55\u94FE\u63A5" })] })] })] })), notice?.area === 'invite' && _jsx(Notice, { notice: notice })] }) })] }), _jsxs("section", { className: "dsh-wsa-group", children: [_jsxs("div", { className: "dsh-wsa-group-head", children: [_jsx("h2", { className: "dsh-wsa-group-title", children: "\u8BBE\u5907\u7BA1\u7406" }), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm", onClick: reload, children: "\u5237\u65B0" })] }), notice?.area === 'devices' && _jsx(Notice, { notice: notice }), _jsx("div", { className: "dsh-wsa-list", children: data.devices.length === 0
                                    ? (_jsx("div", { className: "dsh-wsa-row", children: _jsxs("div", { className: "dsh-wsa-row-body", children: [_jsx("div", { className: "dsh-wsa-row-label", children: "\u6682\u65E0\u53EF\u7BA1\u7406\u7684\u767B\u5F55\u8BBE\u5907" }), _jsx("p", { className: "dsh-wsa-row-desc", children: "\u4F7F\u7528\u7BA1\u7406\u5458\u8D26\u53F7\u767B\u5F55\u540E\uFF0C\u4F1A\u8BDD\u4F1A\u51FA\u73B0\u5728\u8FD9\u91CC\u3002" })] }) }))
                                    : data.devices.map(device => (_jsxs("div", { className: "dsh-wsa-row", children: [_jsxs("div", { className: "dsh-wsa-row-body", children: [_jsxs("div", { className: "dsh-wsa-device-title", children: [_jsx("span", { className: "dsh-wsa-row-label", children: deviceLabel(device) }), device.current && _jsx("span", { className: "dsh-wsa-tag dsh-wsa-tag--current", children: "\u5F53\u524D\u8BBE\u5907" }), _jsx("span", { className: `dsh-wsa-tag ${device.online ? 'dsh-wsa-tag--online' : 'dsh-wsa-tag--offline'}`, children: device.online ? '在线' : '离线' })] }), _jsxs("p", { className: "dsh-wsa-row-desc", children: [device.current ? '当前浏览器' : '其他设备', " \u00B7 \u6700\u8FD1\u767B\u5F55 ", formatTime(device.createdAt), " \u00B7 \u5230\u671F ", formatTime(device.expiresAt)] })] }), _jsx("div", { className: "dsh-wsa-row-control", children: !device.current && (confirmingDevice === device.id
                                                    ? (_jsxs("span", { className: "dsh-wsa-btn-group", children: [_jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", "aria-label": `取消退出 ${deviceLabel(device)}`, onClick: () => setConfirmingDevice(undefined), children: "\u53D6\u6D88" }), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm", "aria-label": `确认退出 ${deviceLabel(device)}`, disabled: busy !== null, onClick: () => { void revokeDevice(device); }, children: "\u786E\u8BA4\u9000\u51FA" })] }))
                                                    : (_jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--danger-outline dsh-wsa-btn--sm", "aria-label": `退出 ${deviceLabel(device)} 的登录`, disabled: busy !== null, onClick: () => setConfirmingDevice(device.id), children: "\u9000\u51FA\u767B\u5F55" }))) })] }, device.id))) }), !data.currentManaged && (_jsx("p", { className: "dsh-wsa-row-hint", children: "\u5F53\u524D\u6D4F\u89C8\u5668\u7684\u4F1A\u8BDD\u4E0D\u662F\u53D7\u7BA1\u4F1A\u8BDD\uFF08\u672C\u673A\u514D\u767B\u5F55\u6216\u65E7\u7248\u4F1A\u8BDD\uFF09\uFF1B\u91CD\u65B0\u767B\u5F55\u540E\u53EF\u5728\u6B64\u7BA1\u7406\u6216\u9000\u51FA\u672C\u8BBE\u5907\u3002" }))] })] }))] }));
}
