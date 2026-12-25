import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from 'react';
import { PluginUpdateClient, isSafeHttpUrl, pickReleaseLanguage, } from "./update-store.js";
const client = new PluginUpdateClient();
const READING_TEXT = '正在读取更新状态…';
const LOAD_FAILED_TEXT = '无法读取更新状态，请点击「检查更新」重试。';
const CHECKING_TEXT = '正在检查更新…';
const CONFIRM_TEXT = '确认升级？将在 profile 目录执行 pnpm add 更新依赖，完成后需重启 dsh web 生效。';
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
function describeState(state) {
    switch (state.status) {
        case 'current':
            return { text: `当前已是最新版本 v${state.latest ?? state.current}`, tone: 'success' };
        case 'available':
            return { text: `发现新版本 v${state.latest ?? ''}（当前 v${state.current}）`, tone: 'primary' };
        case 'applying':
            return { text: '正在升级插件…', tone: 'primary' };
        case 'applied':
        case 'restart-required':
            return { text: `已安装 v${state.installed ?? state.latest ?? ''}，请点击「重启 dsh web」使新版本生效`, tone: 'success' };
        case 'source-install':
            return { text: '当前为本地源码/链接安装，请在终端自行更新并重启', tone: 'primary' };
        case 'not-installed':
            return { text: '未检测到已安装的插件包', tone: 'primary' };
        case 'managed':
            return { text: '当前插件由宿主托管，无法在此升级', tone: 'primary' };
        case 'unsupported':
            return { text: '当前宿主不支持插件内升级，请手动更新', tone: 'primary' };
        case 'busy':
            return { text: '宿主正忙，请稍后重试', tone: 'error' };
        case 'failed':
            return { text: state.message !== undefined ? `更新检查失败：${state.message}` : '更新检查失败', tone: 'error' };
    }
}
export function UpdateCard({ takePrefetch, disabled, onBusyChange, onRestartAttention, onUpdateAvailable, }) {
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
                setNotice(reason ? `无法读取更新状态（${reason}），请稍后重试。` : '无法读取更新状态，请稍后重试。');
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
    const description = state === undefined ? undefined : describeState(state);
    const upgradeable = state?.status === 'available' && typeof state.latest === 'string';
    const noteVersion = state === undefined ? undefined : releaseNoteVersion(state);
    const toneClass = description === undefined
        ? (loadFailed ? 'dsh-wsa-status-text--error' : 'dsh-wsa-status-text--muted')
        : description.tone === 'error'
            ? 'dsh-wsa-status-text--error'
            : description.tone === 'success'
                ? 'dsh-wsa-status-text--success'
                : '';
    return (_jsxs("section", { className: "dsh-wsa-group", children: [_jsxs("div", { className: "dsh-wsa-group-head", children: [_jsx("h2", { className: "dsh-wsa-group-title", children: "\u63D2\u4EF6\u5347\u7EA7" }), _jsx("button", { type: "button", onClick: () => void refresh(), disabled: locked, className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: checking ? CHECKING_TEXT : '检查更新' })] }), _jsxs("div", { className: "dsh-wsa-list", children: [_jsxs("div", { className: "dsh-wsa-row-stack", children: [_jsxs("div", { className: "dsh-wsa-row-main", children: [_jsxs("div", { className: "dsh-wsa-row-body", children: [_jsx("div", { className: "dsh-wsa-row-label", children: "\u5F53\u524D\u72B6\u6001" }), _jsx("p", { className: `dsh-wsa-row-desc dsh-wsa-status-text ${checking ? 'dsh-wsa-status-text--muted' : toneClass}`, children: checking
                                                    ? CHECKING_TEXT
                                                    : description === undefined
                                                        ? (loadFailed
                                                            ? (loadError ? `无法读取更新状态（${loadError}），请点击「检查更新」重试。` : LOAD_FAILED_TEXT)
                                                            : READING_TEXT)
                                                        : description.text })] }), upgradeable && !confirmApply && (_jsx("div", { className: "dsh-wsa-row-control", children: _jsxs("button", { type: "button", onClick: () => setConfirmApply(true), disabled: locked, className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm", children: ["\u5347\u7EA7\u5230 v", state.latest] }) }))] }), upgradeable && confirmApply && (_jsxs("div", { className: "dsh-wsa-confirm-bar", children: [_jsx("span", { className: "dsh-wsa-confirm-text", children: CONFIRM_TEXT }), _jsxs("div", { className: "dsh-wsa-btn-group", children: [_jsx("button", { type: "button", onClick: () => setConfirmApply(false), className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm", children: "\u53D6\u6D88" }), _jsx("button", { type: "button", onClick: () => void apply(state.latest), disabled: locked, className: "dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm", children: "\u786E\u8BA4\u5347\u7EA7" })] })] }))] }), noteVersion !== undefined && (_jsxs("div", { className: "dsh-wsa-row-stack", children: [_jsxs("div", { className: "dsh-wsa-row-main", children: [_jsxs("div", { className: "dsh-wsa-row-body", children: [_jsx("div", { className: "dsh-wsa-row-label", children: "\u53D1\u5E03\u8BF4\u660E" }), _jsxs("p", { className: "dsh-wsa-row-desc", children: ["\u67E5\u770B v", noteVersion, " \u7684\u53D8\u66F4\u8BB0\u5F55\u3002"] })] }), _jsx("div", { className: "dsh-wsa-row-control", children: _jsxs("button", { type: "button", onClick: () => void toggleNotes(noteVersion), disabled: checking, "aria-expanded": notesOpen, className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm", children: [notesOpen ? '收起发布说明' : '查看发布说明', _jsx("svg", { width: 13, height: 13, viewBox: "0 0 14 14", "aria-hidden": "true", className: `dsh-wsa-chevron${notesOpen ? ' is-open' : ''}`, children: _jsx("path", { d: "M3 5 L7 9 L11 5", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }) })] }) })] }), notesOpen && (_jsx("div", { className: "dsh-wsa-notes-box", children: notesLoading ? (_jsx("span", { children: "\u6B63\u5728\u8BFB\u53D6\u53D1\u5E03\u8BF4\u660E\u2026" })) : notes !== undefined && notes.version === noteVersion && notes.body !== undefined ? (_jsxs(_Fragment, { children: [markdownNodes(pickReleaseLanguage(notes.body, 'zh')), notes.truncated === true && (_jsx("p", { style: { margin: '6px 0 0', fontSize: 12 }, children: "\u53D1\u5E03\u8BF4\u660E\u5DF2\u622A\u65AD\uFF0C\u5B8C\u6574\u5185\u5BB9\u8BF7\u6253\u5F00\u53D1\u5E03\u9875\u3002" }))] })) : (_jsxs("span", { children: ["\u6682\u65E0\u53D1\u5E03\u8BF4\u660E\u6B63\u6587\uFF0C", _jsx("a", { href: (notes?.url !== undefined && isSafeHttpUrl(notes.url) ? notes.url : undefined)
                                                ?? `https://github.com/GDWhisper/dsh-web-startup-auth/releases/tag/v${noteVersion}`, target: "_blank", rel: "noreferrer noopener", className: "dsh-wsa-link", children: "\u524D\u5F80 GitHub \u53D1\u5E03\u9875" }), "\u3002"] })) }))] }))] }), notice !== undefined && (_jsxs("div", { className: "dsh-wsa-notice dsh-wsa-notice--error", role: "alert", children: [_jsxs("svg", { className: "dsh-wsa-notice-icon", width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: [_jsx("circle", { cx: "8", cy: "8", r: "6.2", stroke: "currentColor", strokeWidth: "1.4" }), _jsx("path", { d: "M8 4.8 V8.7", stroke: "currentColor", strokeWidth: "1.5", strokeLinecap: "round" }), _jsx("circle", { cx: "8", cy: "11.1", r: "0.8", fill: "currentColor" })] }), _jsx("span", { children: notice })] }))] }));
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
