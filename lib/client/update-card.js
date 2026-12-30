import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from 'react';
import { getUiLocale, t as translate, useT, useUiLocale } from "./i18n.js";
import { PluginUpdateClient, isSafeHttpUrl, pickReleaseLanguage, } from "./update-store.js";
const client = new PluginUpdateClient();
/** Which version's release notes the card should show, per state. */
function releaseNoteVersion(update) {
    switch (update.status) {
        case 'available':
        case 'applying':
            return update.latest ?? update.installed;
        case 'applied':
        case 'restart-required':
            return update.installed ?? update.latest;
        case 'current':
            return update.latest ?? update.current;
        case 'failed':
        case 'busy':
            return update.latest;
        default:
            return undefined;
    }
}
/** One inline run: everything the tiny pass understands, else plain text. */
function inlineNodes(text, keyPrefix) {
    const pattern = /\[([^\]]*)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;
    const nodes = [];
    let last = 0;
    let index = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
        if (match.index > last)
            nodes.push(text.slice(last, match.index));
        const [, linkText, href, strong, code] = match;
        const key = `${keyPrefix}-${String(index)}`;
        if (linkText !== undefined && href !== undefined) {
            nodes.push(isSafeHttpUrl(href)
                ? _jsx("a", { href: href, target: "_blank", rel: "noreferrer noopener", children: linkText }, key)
                : match[0]);
        }
        else if (strong !== undefined) {
            nodes.push(_jsx("strong", { children: strong }, key));
        }
        else if (code !== undefined) {
            nodes.push(_jsx("code", { children: code }, key));
        }
        last = match.index + match[0].length;
        index += 1;
    }
    if (last < text.length)
        nodes.push(text.slice(last));
    return nodes;
}
/** Heading at h4–h6: a release body must not outrank the page it sits in. */
function headingNode(hashes, text, key) {
    const level = Math.min(6, Math.max(4, hashes + 2));
    const content = inlineNodes(text, key);
    if (level === 4)
        return _jsx("h4", { style: { margin: '10px 0 4px', fontSize: 14 }, children: content }, key);
    if (level === 5)
        return _jsx("h5", { style: { margin: '8px 0 4px', fontSize: 13 }, children: content }, key);
    return _jsx("h6", { style: { margin: '8px 0 4px', fontSize: 13 }, children: content }, key);
}
/** The tiny markdown pass: headings, `- ` lists, blank-line paragraphs. */
function markdownNodes(body) {
    const blocks = [];
    let paragraph = [];
    let list = [];
    let seq = 0;
    const flushParagraph = () => {
        if (paragraph.length === 0)
            return;
        const key = `p${String(seq++)}`;
        blocks.push(_jsx("p", { style: { margin: '6px 0' }, children: inlineNodes(paragraph.join(' '), key) }, key));
        paragraph = [];
    };
    const flushList = () => {
        if (list.length === 0)
            return;
        const key = `ul${String(seq++)}`;
        blocks.push(_jsx("ul", { style: { margin: '6px 0', paddingLeft: 20 }, children: list.map((item, i) => _jsx("li", { style: { margin: '2px 0' }, children: inlineNodes(item, `${key}-${String(i)}`) }, `${key}-${String(i)}`)) }, key));
        list = [];
    };
    for (const line of body.split(/\r?\n/)) {
        const heading = /^(#{1,6})\s+(.*)$/.exec(line);
        if (heading !== null) {
            flushParagraph();
            flushList();
            blocks.push(headingNode(heading[1].length, heading[2], `h${String(seq++)}`));
            continue;
        }
        const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
        if (bullet !== null) {
            flushParagraph();
            list.push(bullet[1]);
            continue;
        }
        if (line.trim() === '') {
            flushParagraph();
            flushList();
            continue;
        }
        flushList();
        paragraph.push(line.trim());
    }
    flushParagraph();
    flushList();
    return blocks;
}
function describeState(state, locale) {
    switch (state.status) {
        case 'current':
            return { text: translate('update.upToDate', { version: state.latest ?? state.current }, locale), tone: 'success' };
        case 'available':
            return { text: translate('update.available', { latest: state.latest ?? '', current: state.current }, locale), tone: 'primary' };
        case 'applying':
            return { text: translate('update.applying', undefined, locale), tone: 'primary' };
        case 'applied':
        case 'restart-required':
            return { text: translate('update.restartRequired', { version: state.installed ?? state.latest ?? '' }, locale), tone: 'success' };
        case 'source-install':
            return { text: translate('update.sourceInstall', undefined, locale), tone: 'primary' };
        case 'not-installed':
            return { text: translate('update.notInstalled', undefined, locale), tone: 'primary' };
        case 'managed':
            return { text: translate('update.managed', undefined, locale), tone: 'primary' };
        case 'unsupported':
            return { text: translate('update.unsupported', undefined, locale), tone: 'primary' };
        case 'busy':
            return { text: translate('update.busy', undefined, locale), tone: 'error' };
        case 'failed':
            return { text: state.message !== undefined ? translate('update.errorWithMessage', { message: state.message }, locale) : translate('update.error', undefined, locale), tone: 'error' };
    }
}
export function UpdateCard({ takePrefetch, disabled, onBusyChange, onRestartAttention, onUpdateAvailable, }) {
    const locale = useUiLocale();
    const t = useT();
    const [prefetch] = useState(takePrefetch);
    const [state, setState] = useState(() => {
        const settled = prefetch.settled;
        return settled !== undefined && 'body' in settled && settled.body !== undefined
            ? settled.body
            : undefined;
    });
    const [loadFailed, setLoadFailed] = useState(() => {
        const settled = prefetch.settled;
        return settled !== undefined && !('body' in settled && settled.body !== undefined);
    });
    const [loadError, setLoadError] = useState(() => {
        const settled = prefetch.settled;
        return settled !== undefined && !('body' in settled && settled.body !== undefined)
            ? client.lastError()
            : undefined;
    });
    const [checking, setChecking] = useState(false);
    const [confirmApply, setConfirmApply] = useState(false);
    const [notesOpen, setNotesOpen] = useState(false);
    const [notes, setNotes] = useState(undefined);
    const [notesLoading, setNotesLoading] = useState(false);
    const [notice, setNotice] = useState(undefined);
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
        onRestartAttention(state?.status === 'applied' || state?.status === 'restart-required');
    }, [onRestartAttention, state?.status]);
    useEffect(() => {
        onUpdateAvailable?.(state?.status === 'available');
        return () => { onUpdateAvailable?.(false); };
    }, [onUpdateAvailable, state?.status]);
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
            }
            else if (state === undefined) {
                setLoadFailed(true);
                setLoadError(client.lastError());
            }
            else {
                const reason = client.lastError();
                const active = getUiLocale();
                setNotice(reason ? translate('update.loadFailedWithReason', { reason }, active) : translate('update.loadFailed', undefined, active));
            }
        }
        finally {
            setChecking(false);
        }
    }, [state]);
    const apply = useCallback(async (version) => {
        setConfirmApply(false);
        setNotice(undefined);
        onBusyChange(true);
        try {
            const result = await client.apply(version);
            if (result !== undefined)
                setState(result);
        }
        finally {
            onBusyChange(false);
        }
    }, [onBusyChange]);
    const toggleNotes = useCallback(async (version) => {
        if (notesOpen) {
            setNotesOpen(false);
            return;
        }
        setNotesOpen(true);
        if (notes !== undefined && notes.version === version)
            return;
        setNotesLoading(true);
        try {
            setNotes(await client.releaseNotes(version));
        }
        finally {
            setNotesLoading(false);
        }
    }, [notes, notesOpen]);
    const locked = disabled || checking || state?.status === 'applying';
    const description = state === undefined ? undefined : describeState(state, locale);
    const upgradeable = state?.status === 'available' && typeof state.latest === 'string';
    const noteVersion = state === undefined ? undefined : releaseNoteVersion(state);
    const toneClass = description === undefined
        ? (loadFailed ? 'dsh-wsa-status-text--error' : 'dsh-wsa-status-text--muted')
        : description.tone === 'error'
            ? 'dsh-wsa-status-text--error'
            : description.tone === 'success'
                ? 'dsh-wsa-status-text--success'
                : '';
    return (_jsxs("section", { className: "dsh-wsa-group", children: [_jsxs("div", { className: "dsh-wsa-group-head", children: [_jsx("h2", { className: "dsh-wsa-group-title", children: t('update.title') }), _jsx("button", { type: "button", onClick: () => void refresh(), disabled: locked, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: checking ? t('update.checking') : t('update.check') })] }), _jsxs("div", { className: "dsh-wsa-list", children: [_jsxs("div", { className: "dsh-wsa-row-stack", children: [_jsxs("div", { className: "dsh-wsa-row-main", children: [_jsxs("div", { className: "dsh-wsa-row-body", children: [_jsx("div", { className: "dsh-wsa-row-label", children: t('update.currentStatus') }), _jsx("p", { className: `dsh-wsa-row-desc dsh-wsa-status-text ${checking ? 'dsh-wsa-status-text--muted' : toneClass}`, children: checking
                                                    ? t('update.checking')
                                                    : description === undefined
                                                        ? (loadFailed
                                                            ? (loadError ? t('update.loadFailedRetryReason', { reason: loadError }) : t('update.loadFailed'))
                                                            : t('update.reading'))
                                                        : description.text })] }), upgradeable && !confirmApply && (_jsx("div", { className: "dsh-wsa-row-control", children: _jsx("button", { type: "button", onClick: () => setConfirmApply(true), disabled: locked, className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm", children: t('update.upgradeTo', { version: state.latest ?? '' }) }) }))] }), upgradeable && confirmApply && (_jsxs("div", { className: "dsh-wsa-confirm-bar", children: [_jsx("span", { className: "dsh-wsa-confirm-text", children: t('update.confirmText') }), _jsxs("div", { className: "dsh-wsa-btn-group", children: [_jsx("button", { type: "button", onClick: () => setConfirmApply(false), className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: t('common.cancel') }), _jsx("button", { type: "button", onClick: () => void apply(state.latest), disabled: locked, className: "dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm", children: t('update.confirmBtn') })] })] }))] }), noteVersion !== undefined && (_jsxs("div", { className: "dsh-wsa-row-stack", children: [_jsxs("div", { className: "dsh-wsa-row-main", children: [_jsxs("div", { className: "dsh-wsa-row-body", children: [_jsx("div", { className: "dsh-wsa-row-label", children: t('update.notesTitle') }), _jsx("p", { className: "dsh-wsa-row-desc", children: t('update.notesDesc', { version: noteVersion }) })] }), _jsx("div", { className: "dsh-wsa-row-control", children: _jsxs("button", { type: "button", onClick: () => void toggleNotes(noteVersion), disabled: checking, "aria-expanded": notesOpen, className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm", children: [notesOpen ? t('update.notesHide') : t('update.notesShow'), _jsx("svg", { width: 13, height: 13, viewBox: "0 0 14 14", "aria-hidden": "true", className: `dsh-wsa-chevron${notesOpen ? ' is-open' : ''}`, children: _jsx("path", { d: "M3 5 L7 9 L11 5", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }) })] }) })] }), notesOpen && (_jsx("div", { className: "dsh-wsa-notes-box", children: notesLoading ? (_jsx("span", { children: t('update.notesLoading') })) : notes !== undefined && notes.version === noteVersion && notes.body !== undefined ? (_jsxs(_Fragment, { children: [markdownNodes(pickReleaseLanguage(notes.body, locale)), notes.truncated === true && (_jsx("p", { style: { margin: '6px 0 0', fontSize: 12 }, children: t('update.notesTruncated') }))] })) : (_jsxs("span", { children: [t('update.notesEmpty'), _jsx("a", { href: (notes?.url !== undefined && isSafeHttpUrl(notes.url) ? notes.url : undefined)
                                                ?? `https://github.com/GDWhisper/dsh-web-startup-auth/releases/tag/v${noteVersion}`, target: "_blank", rel: "noreferrer noopener", className: "dsh-wsa-link", children: t('update.notesOpenGithub') }), locale === 'en' ? '.' : '。'] })) }))] }))] }), notice !== undefined && (_jsxs("div", { className: "dsh-wsa-notice dsh-wsa-notice--error", role: "alert", children: [_jsxs("svg", { className: "dsh-wsa-notice-icon", width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: [_jsx("circle", { cx: "8", cy: "8", r: "6.2", stroke: "currentColor", strokeWidth: "1.4" }), _jsx("path", { d: "M8 4.8 V8.7", stroke: "currentColor", strokeWidth: "1.5", strokeLinecap: "round" }), _jsx("circle", { cx: "8", cy: "11.1", r: "0.8", fill: "currentColor" })] }), _jsx("span", { children: notice })] }))] }));
}
/** Prefetch at bundle load, mirroring `startPrefetch` in `src/client/index.tsx`. */
export function startUpdatePrefetch() {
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
