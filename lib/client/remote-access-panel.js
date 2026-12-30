import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { formatDateTime, localeFetchHeaders, t as translate, useT, useUiLocale } from "./i18n.js";
const ACCESS_POLL_MS = 5000;
const PAIRING_POLL_MS = 2000;
const REQUEST_TIMEOUT_MS = 15000;
const NOTICE_MS = 6000;
function formatRemaining(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
function shortVer(version) {
    if (version === undefined || version === '')
        return undefined;
    const parts = version.split('.');
    if (parts.length <= 2)
        return version;
    return parts[1] === '0' ? parts[0] : `${parts[0]}.${parts[1]}`;
}
function deviceLabel(device, locale) {
    const browserVer = shortVer(device.browserVersion);
    const browser = device.browser !== undefined && device.browser !== ''
        ? (browserVer !== undefined ? `${device.browser} ${browserVer}` : device.browser)
        : '';
    const platformVer = shortVer(device.platformVersion);
    const platform = device.platform !== undefined && device.platform !== ''
        ? (platformVer !== undefined ? `${device.platform} ${platformVer}` : device.platform)
        : '';
    const model = device.model ?? '';
    if (model !== '' && browser !== '')
        return `${model} · ${browser}`;
    if (model !== '' && platform !== '')
        return `${model} · ${platform}`;
    if (browser !== '' && platform !== '')
        return `${browser} · ${platform}`;
    if (browser !== '')
        return browser;
    if (platform !== '')
        return platform;
    if (model !== '')
        return model;
    return translate('remote.deviceUnknown', undefined, locale);
}
/**
 * Secondary line of a device row. A loopback-adopted row's ledger record
 * carries the lifetime of its `dsh_sid` cookie, but that cookie does not bound
 * the implicit loopback trust: when it expires the browser is adopted again on
 * its next handshake while loopback login stays off. Printing that date on a
 * 「本机免登录」 row would therefore claim an expiry that does not exist, and
 * `createdAt` is an adoption timestamp rather than a login.
 */
export function deviceMeta(device, format = formatDateTime, locale) {
    const who = device.current
        ? translate('remote.deviceWhoCurrent', undefined, locale)
        : device.origin === 'loopback'
            ? translate('remote.deviceWhoLoopback', undefined, locale)
            : translate('remote.deviceWhoOther', undefined, locale);
    if (device.origin === 'loopback') {
        return translate('remote.deviceMetaLoopback', { who, created: format(device.createdAt) }, locale);
    }
    return translate('remote.deviceMetaNormal', { who, created: format(device.createdAt), expires: format(device.expiresAt) }, locale);
}
/** Display a pairing code in two groups, matching the login page. */
function formatPairingCode(code) {
    return code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
}
/** Keep only well-formed pairing rows from a server answer. */
function pairingRequestsOf(raw) {
    if (!Array.isArray(raw))
        return [];
    const rows = [];
    for (const entry of raw) {
        if (typeof entry !== 'object' || entry === null)
            continue;
        const value = entry;
        if (typeof value.id !== 'string' || typeof value.code !== 'string' || typeof value.expiresInMs !== 'number')
            continue;
        rows.push({
            id: value.id,
            code: value.code,
            sourceIp: typeof value.sourceIp === 'string' ? value.sourceIp : null,
            expiresInMs: Math.max(0, value.expiresInMs),
        });
    }
    return rows;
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
    const locale = useUiLocale();
    const t = useT();
    const [data, setData] = useState(undefined);
    const [adopted, setAdopted] = useState(false);
    const [loadError, setLoadError] = useState(undefined);
    const [reloadToken, setReloadToken] = useState(0);
    const [invite, setInvite] = useState(undefined);
    const [now, setNow] = useState(() => Date.now());
    const [notice, setNotice] = useState(undefined);
    const [pairing, setPairing] = useState(undefined);
    const [pairingError, setPairingError] = useState(undefined);
    const [pairingReload, setPairingReload] = useState(0);
    const [pairingBusy, setPairingBusy] = useState(undefined);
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
                const res = await fetch('/api/remote/access', { cache: 'no-store', headers: localeFetchHeaders(), signal: controller.signal });
                if (res.status === 401) {
                    if (!cancelled)
                        setLoadError(translate('remote.loadExpired', undefined, locale));
                    return;
                }
                if (!res.ok)
                    throw new Error(`HTTP ${res.status}`);
                const next = await res.json();
                if (cancelled)
                    return;
                setData(next);
                setAdopted(next.adopted === true);
                setLoadError(undefined);
            }
            catch (error) {
                if (cancelled)
                    return;
                if (error instanceof DOMException && error.name === 'AbortError') {
                    setLoadError(translate('remote.loadTimeout', undefined, locale));
                    return;
                }
                setLoadError(translate('remote.loadFailed', undefined, locale));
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
    }, [active, reloadToken, locale]);
    useEffect(() => {
        if (!active)
            return;
        setNow(Date.now());
        const interval = window.setInterval(() => setNow(Date.now()), 500);
        return () => { window.clearInterval(interval); };
    }, [active]);
    useEffect(() => {
        if (invite === undefined)
            return;
        const timeout = window.setTimeout(() => {
            setInvite(current => current === invite ? undefined : current);
            showNotice({ area: 'invite', kind: 'info', text: translate('remote.inviteExpired', undefined, locale) });
        }, Math.max(0, invite.expiresAt - Date.now()));
        return () => { window.clearTimeout(timeout); };
    }, [invite, showNotice, locale]);
    useEffect(() => {
        if (!active)
            return;
        let cancelled = false;
        let inFlight = false;
        let current;
        let timer;
        const schedule = (delay) => {
            if (cancelled)
                return;
            if (timer !== undefined)
                window.clearTimeout(timer);
            timer = window.setTimeout(() => { void load(); }, Math.max(1000, delay));
        };
        async function load() {
            if (inFlight || cancelled)
                return;
            inFlight = true;
            const controller = new AbortController();
            current = controller;
            const timeout = window.setTimeout(() => { controller.abort(); }, REQUEST_TIMEOUT_MS);
            try {
                const res = await fetch('/api/remote/pairing', { cache: 'no-store', headers: localeFetchHeaders(), signal: controller.signal });
                if (cancelled)
                    return;
                if (res.status === 401) {
                    setPairing(undefined);
                    setPairingError(translate('remote.loadExpired', undefined, locale));
                    schedule(PAIRING_POLL_MS);
                    return;
                }
                if (!res.ok)
                    throw new Error(`HTTP ${res.status}`);
                const body = await res.json();
                if (cancelled)
                    return;
                setPairing({ requests: pairingRequestsOf(body.requests), fetchedAt: Date.now() });
                setPairingError(undefined);
                schedule(typeof body.pollIntervalMs === 'number' && Number.isFinite(body.pollIntervalMs) && body.pollIntervalMs >= 1000
                    ? body.pollIntervalMs
                    : PAIRING_POLL_MS);
            }
            catch (error) {
                if (cancelled)
                    return;
                setPairing(undefined);
                if (error instanceof DOMException && error.name === 'AbortError') {
                    setPairingError(translate('remote.pairingLoadTimeout', undefined, locale));
                }
                else {
                    setPairingError(translate('remote.pairingLoadFailed', undefined, locale));
                }
                schedule(PAIRING_POLL_MS);
            }
            finally {
                window.clearTimeout(timeout);
                if (current === controller)
                    current = undefined;
                inFlight = false;
            }
        }
        void load();
        return () => {
            cancelled = true;
            current?.abort();
            if (timer !== undefined)
                window.clearTimeout(timer);
        };
    }, [active, pairingReload, locale]);
    const base = normalizeBase(data?.publicUrl ?? '') ?? baseFromLocation();
    const usableBase = base !== undefined && !isUnusableHost(base.hostname);
    const baseWarning = base === undefined
        ? t('remote.addressUnparsed')
        : !usableBase
            ? t('remote.addressUnusable')
            : undefined;
    const httpWarning = base?.protocol === 'http:';
    const reload = useCallback(() => {
        setLoadError(undefined);
        setReloadToken(value => value + 1);
    }, []);
    const reloadPairing = useCallback(() => {
        setPairingError(undefined);
        setPairingReload(value => value + 1);
    }, []);
    const pairingRemainingMs = (request) => {
        if (pairing === undefined)
            return 0;
        return Math.max(0, request.expiresInMs - (now - pairing.fetchedAt));
    };
    const decidePairing = useCallback(async (request, decision) => {
        if (pairingBusy !== undefined || busy !== null)
            return;
        setPairingBusy(request.id);
        showNotice(undefined);
        const controller = new AbortController();
        const timeout = window.setTimeout(() => { controller.abort(); }, REQUEST_TIMEOUT_MS);
        try {
            const res = await fetch('/api/remote/pairing/decide', {
                method: 'POST',
                headers: localeFetchHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify({ id: request.id, decision }),
                signal: controller.signal,
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok || typeof body.result !== 'string') {
                showNotice({
                    area: 'pairing',
                    kind: 'error',
                    text: typeof body.error === 'string' ? body.error : translate('remote.pairingDecideFailed', undefined, locale),
                });
                setPairingReload(value => value + 1);
                return;
            }
            setPairing(current => current === undefined
                ? current
                : { ...current, requests: current.requests.filter(row => row.id !== request.id) });
            if (body.result === 'approved' || body.result === 'denied') {
                showNotice({
                    area: 'pairing',
                    kind: body.result === 'approved' ? 'success' : 'info',
                    text: translate(body.result === 'approved' ? 'remote.pairingApproved' : 'remote.pairingDenied', undefined, locale),
                });
            }
            else {
                showNotice({ area: 'pairing', kind: 'info', text: translate('remote.pairingGone', undefined, locale) });
            }
            setPairingReload(value => value + 1);
        }
        catch {
            showNotice({ area: 'pairing', kind: 'error', text: translate('remote.pairingDecideFailed', undefined, locale) });
            setPairingReload(value => value + 1);
        }
        finally {
            window.clearTimeout(timeout);
            setPairingBusy(undefined);
        }
    }, [busy, pairingBusy, showNotice, locale]);
    const generateInvite = useCallback(async () => {
        if (busy !== null || !usableBase || base === undefined || registrationPending)
            return;
        setBusy('invite');
        showNotice(undefined);
        try {
            const res = await fetch('/api/remote/invite', {
                method: 'POST',
                headers: localeFetchHeaders({ 'content-type': 'application/json' }),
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
                    text: typeof body.error === 'string' ? body.error : translate('remote.inviteCreateFailed', undefined, locale),
                });
                return;
            }
            const url = new URL('login', base).href + '#invite=' + body.token;
            setInvite({ url, expiresAt: Date.now() + body.ttlMs });
            setNow(Date.now());
            setConfirmingDevice(undefined);
        }
        catch {
            showNotice({ area: 'invite', kind: 'error', text: translate('remote.inviteCreateFailed', undefined, locale) });
        }
        finally {
            setBusy(null);
        }
    }, [busy, usableBase, base, registrationPending, showNotice, locale]);
    const cancelInvite = useCallback(async () => {
        if (busy !== null)
            return;
        setBusy('cancel');
        try {
            const res = await fetch('/api/remote/invite/cancel', {
                method: 'POST',
                headers: localeFetchHeaders({ 'content-type': 'application/json' }),
                body: '{}',
            });
            if (!res.ok) {
                showNotice({ area: 'invite', kind: 'error', text: translate('remote.inviteCancelFailed', undefined, locale) });
                return;
            }
            setInvite(undefined);
            showNotice({ area: 'invite', kind: 'info', text: translate('remote.inviteCancelled', undefined, locale) });
        }
        catch {
            showNotice({ area: 'invite', kind: 'error', text: translate('remote.inviteCancelFailed', undefined, locale) });
        }
        finally {
            setBusy(null);
        }
    }, [busy, showNotice, locale]);
    const copy = useCallback(async (area, text, success) => {
        const copied = await copyText(text);
        showNotice({
            area,
            kind: copied ? 'success' : 'error',
            text: copied ? success : translate('remote.copyFailed', undefined, locale),
        });
    }, [showNotice, locale]);
    const revokeDevice = useCallback(async (device) => {
        if (busy !== null)
            return;
        setBusy('revoke');
        setConfirmingDevice(undefined);
        try {
            const res = await fetch('/api/remote/devices/revoke', {
                method: 'POST',
                headers: localeFetchHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify({ id: device.id }),
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) {
                showNotice({
                    area: 'devices',
                    kind: 'error',
                    text: typeof body.error === 'string' ? body.error : translate('remote.deviceLogoutFailed', undefined, locale),
                });
                return;
            }
            showNotice({ area: 'devices', kind: 'success', text: translate('remote.deviceLogoutOk', { device: deviceLabel(device, locale) }, locale) });
            reload();
        }
        catch {
            showNotice({ area: 'devices', kind: 'error', text: translate('remote.deviceLogoutFailed', undefined, locale) });
        }
        finally {
            setBusy(null);
        }
    }, [busy, reload, showNotice, locale]);
    const loading = data === undefined && loadError === undefined;
    const remainingMs = invite === undefined ? 0 : invite.expiresAt - now;
    return (_jsxs("div", { className: "dsh-wsa-access", children: [loadError !== undefined && (_jsxs("div", { className: "dsh-wsa-notice dsh-wsa-notice--error", role: "alert", children: [_jsx("span", { children: loadError }), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", onClick: reload, children: t('common.retry') })] })), loading && (_jsx("div", { className: "dsh-wsa-list", children: _jsx("div", { className: "dsh-wsa-row", children: _jsx("div", { className: "dsh-wsa-row-body", children: _jsx("div", { className: "dsh-wsa-row-label", children: t('remote.loading') }) }) }) })), data !== undefined && (_jsxs(_Fragment, { children: [_jsxs("section", { className: "dsh-wsa-group", children: [_jsxs("div", { className: "dsh-wsa-group-head", children: [_jsx("h2", { className: "dsh-wsa-group-title", children: t('remote.addressTitle') }), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm", onClick: reload, children: t('common.refresh') })] }), _jsx("div", { className: "dsh-wsa-list", children: _jsxs("div", { className: "dsh-wsa-row-stack", children: [_jsxs("div", { className: "dsh-wsa-row-main", children: [_jsxs("div", { className: "dsh-wsa-row-body", children: [_jsx("div", { className: "dsh-wsa-row-label", children: data.publicUrl !== undefined ? t('remote.addressPublic') : t('remote.addressCurrent') }), _jsx("p", { className: "dsh-wsa-row-desc", children: _jsx("code", { className: "dsh-wsa-code", children: base?.href ?? t('remote.addressUnparsed') }) }), baseWarning !== undefined && (_jsx("p", { className: "dsh-wsa-access-warning", children: baseWarning })), httpWarning && (_jsx("p", { className: "dsh-wsa-access-warning", children: t('remote.addressHttpWarn') }))] }), _jsx("div", { className: "dsh-wsa-row-control", children: _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", disabled: base === undefined, onClick: () => { if (base !== undefined)
                                                            void copy('address', base.href, t('remote.addressCopied')); }, children: t('remote.addressCopy') }) })] }), notice?.area === 'address' && _jsx(Notice, { notice: notice })] }) })] }), _jsxs("section", { className: "dsh-wsa-group", children: [_jsx("h2", { className: "dsh-wsa-group-title", children: t('remote.inviteTitle') }), _jsx("div", { className: "dsh-wsa-list", children: _jsxs("div", { className: "dsh-wsa-row-stack", children: [_jsxs("div", { className: "dsh-wsa-row-main", children: [_jsxs("div", { className: "dsh-wsa-row-body", children: [_jsx("div", { className: "dsh-wsa-row-label", children: t('remote.inviteLabel') }), _jsx("p", { className: "dsh-wsa-row-desc", children: t('remote.inviteDesc') }), registrationPending && (_jsx("p", { className: "dsh-wsa-row-hint", children: t('remote.inviteNeedsAdmin') })), !usableBase && !registrationPending && (_jsx("p", { className: "dsh-wsa-row-hint", children: t('remote.inviteBadAddress') }))] }), _jsxs("div", { className: "dsh-wsa-row-control", children: [invite !== undefined && (_jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm", disabled: busy !== null, onClick: () => { void cancelInvite(); }, children: t('common.cancel') })), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm", disabled: busy !== null || !usableBase || registrationPending, onClick: () => { void generateInvite(); }, children: busy === 'invite' ? t('remote.inviteGenerating') : invite !== undefined ? t('remote.inviteRegenerate') : t('remote.inviteGenerate') })] })] }), invite !== undefined && (_jsxs("div", { className: "dsh-wsa-invite", children: [_jsx("div", { className: "dsh-wsa-invite-qr", role: "img", "aria-label": t('remote.inviteQrAria'), children: _jsx(QRCodeSVG, { value: invite.url, size: 196, marginSize: 3, level: "M", bgColor: "#ffffff", fgColor: "#111111", "aria-hidden": "true" }) }), _jsxs("div", { className: "dsh-wsa-invite-body", children: [_jsx("p", { className: "dsh-wsa-invite-countdown", children: (() => {
                                                                const [before = '', after = ''] = translate('remote.inviteRemaining', { remaining: '\u0000' }, locale).split('\u0000');
                                                                return _jsxs(_Fragment, { children: [before, _jsx("strong", { children: formatRemaining(remainingMs) }), after] });
                                                            })() }), _jsxs("div", { className: "dsh-wsa-invite-linkrow", children: [_jsx("code", { className: "dsh-wsa-invite-link", children: invite.url }), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", onClick: () => { void copy('invite', invite.url, t('remote.inviteCopied')); }, children: t('remote.inviteCopy') })] })] })] })), notice?.area === 'invite' && _jsx(Notice, { notice: notice })] }) })] }), _jsxs("section", { className: "dsh-wsa-group", children: [_jsxs("div", { className: "dsh-wsa-group-head", children: [_jsx("h2", { className: "dsh-wsa-group-title", children: t('remote.pairingTitle') }), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm", onClick: reloadPairing, children: t('common.refresh') })] }), notice?.area === 'pairing' && _jsx(Notice, { notice: notice }), _jsxs("div", { className: "dsh-wsa-list", children: [_jsx("div", { className: "dsh-wsa-row-stack", children: _jsx("div", { className: "dsh-wsa-row-main", children: _jsxs("div", { className: "dsh-wsa-row-body", children: [_jsx("div", { className: "dsh-wsa-row-label", children: t('remote.pairingLabel') }), _jsx("p", { className: "dsh-wsa-row-desc", children: t('remote.pairingDesc') }), registrationPending && (_jsx("p", { className: "dsh-wsa-row-hint", children: t('remote.pairingNeedsAdmin') })), pairingError !== undefined && (_jsxs("div", { className: "dsh-wsa-notice dsh-wsa-notice--error", role: "alert", children: [_jsx("span", { children: pairingError }), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", onClick: reloadPairing, children: t('common.retry') })] })), pairing !== undefined && pairing.requests.length > 0 && (_jsx("p", { className: "dsh-wsa-access-warning", children: t('remote.pairingWarn') }))] }) }) }), pairing !== undefined && pairing.requests.length === 0 && (_jsx("div", { className: "dsh-wsa-row", children: _jsxs("div", { className: "dsh-wsa-row-body", children: [_jsx("div", { className: "dsh-wsa-row-label", children: t('remote.pairingEmptyTitle') }), _jsx("p", { className: "dsh-wsa-row-desc", children: t('remote.pairingEmptyDesc') })] }) })), pairing !== undefined && pairing.requests.map(request => (_jsxs("div", { className: "dsh-wsa-row", children: [_jsxs("div", { className: "dsh-wsa-row-body", children: [_jsxs("div", { className: "dsh-wsa-device-title", children: [_jsx("code", { className: "dsh-wsa-pairing-code", children: formatPairingCode(request.code) }), _jsx("span", { className: "dsh-wsa-tag dsh-wsa-tag--current", children: t('remote.pairingWaiting') })] }), _jsx("p", { className: "dsh-wsa-row-desc", children: t('remote.pairingMeta', {
                                                            ip: request.sourceIp ?? t('remote.pairingUnknownIp'),
                                                            remaining: formatRemaining(pairingRemainingMs(request)),
                                                        }) })] }), _jsx("div", { className: "dsh-wsa-row-control", children: _jsxs("span", { className: "dsh-wsa-btn-group", children: [_jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", disabled: pairingBusy !== undefined || busy !== null, onClick: () => { void decidePairing(request, 'deny'); }, children: t('remote.pairingDeny') }), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm", disabled: pairingBusy !== undefined || busy !== null, onClick: () => { void decidePairing(request, 'allow'); }, children: pairingBusy === request.id ? t('remote.pairingProcessing') : t('remote.pairingApprove') })] }) })] }, request.id)))] })] }), _jsxs("section", { className: "dsh-wsa-group", children: [_jsxs("div", { className: "dsh-wsa-group-head", children: [_jsx("h2", { className: "dsh-wsa-group-title", children: t('remote.devicesTitle') }), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm", onClick: reload, children: t('common.refresh') })] }), notice?.area === 'devices' && _jsx(Notice, { notice: notice }), _jsx("div", { className: "dsh-wsa-list", children: data.devices.length === 0
                                    ? (_jsx("div", { className: "dsh-wsa-row", children: _jsxs("div", { className: "dsh-wsa-row-body", children: [_jsx("div", { className: "dsh-wsa-row-label", children: t('remote.devicesEmptyTitle') }), _jsx("p", { className: "dsh-wsa-row-desc", children: t('remote.devicesEmptyDesc') })] }) }))
                                    : data.devices.map((device) => {
                                        const loopback = device.origin === 'loopback';
                                        const label = deviceLabel(device, locale);
                                        return (_jsxs("div", { className: "dsh-wsa-row", children: [_jsxs("div", { className: "dsh-wsa-row-body", children: [_jsxs("div", { className: "dsh-wsa-device-title", children: [_jsx("span", { className: "dsh-wsa-row-label", children: label }), device.current && _jsx("span", { className: "dsh-wsa-tag dsh-wsa-tag--current", children: t('remote.deviceCurrent') }), loopback && _jsx("span", { className: "dsh-wsa-tag dsh-wsa-tag--loopback", children: t('remote.deviceLoopbackTag') }), _jsx("span", { className: `dsh-wsa-tag ${device.online ? 'dsh-wsa-tag--online' : 'dsh-wsa-tag--offline'}`, children: device.online ? t('remote.deviceOnline') : t('remote.deviceOffline') })] }), _jsx("p", { className: "dsh-wsa-row-desc", children: deviceMeta(device, ms => formatDateTime(ms, locale), locale) })] }), _jsx("div", { className: "dsh-wsa-row-control", children: !device.current && !loopback && (confirmingDevice === device.id
                                                        ? (_jsxs("span", { className: "dsh-wsa-btn-group", children: [_jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", "aria-label": t('remote.deviceCancelLogoutAria', { device: label }), onClick: () => setConfirmingDevice(undefined), children: t('common.cancel') }), _jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm", "aria-label": t('remote.deviceConfirmLogoutAria', { device: label }), disabled: busy !== null, onClick: () => { void revokeDevice(device); }, children: t('remote.deviceConfirmLogout') })] }))
                                                        : (_jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--danger-outline dsh-wsa-btn--sm", "aria-label": t('remote.deviceLogoutAria', { device: label }), disabled: busy !== null, onClick: () => setConfirmingDevice(device.id), children: t('remote.deviceLogout') }))) })] }, device.id));
                                    }) }), adopted && (_jsx("p", { className: "dsh-wsa-row-hint", children: t('remote.adoptedNotice') })), data.devices.some(device => device.origin === 'loopback') && (_jsx("p", { className: "dsh-wsa-row-hint", children: t('remote.loopbackHint') })), !data.currentManaged && (_jsx("p", { className: "dsh-wsa-row-hint", children: t('remote.unmanagedHint') }))] })] }))] }));
}
