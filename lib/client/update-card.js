import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from 'react';
import { PluginUpdateClient, isSafeHttpUrl, pickReleaseLanguage, } from "./update-store.js";
const client = new PluginUpdateClient();
const READING_TEXT = '正在读取更新状态…';
const CHECKING_TEXT = '正在检查更新…';
const UPGRADE_BUTTON = '升级';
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
export function UpdateCard({ takePrefetch, disabled, onBusyChange, onRestartAttention, cardStyle, buttonStyle, }) {
    const [prefetch] = useState(takePrefetch);
    const [state, setState] = useState(() => {
        const settled = prefetch.settled;
        return settled !== undefined && 'body' in settled && settled.body !== undefined
            ? settled.body
            : undefined;
    });
    const [checking, setChecking] = useState(false);
    const [confirmApply, setConfirmApply] = useState(false);
    const [notesOpen, setNotesOpen] = useState(false);
    const [notes, setNotes] = useState(undefined);
    const [notesLoading, setNotesLoading] = useState(false);
    const [notice, setNotice] = useState(undefined);
    useEffect(() => {
        let active = true;
        if (prefetch.pending !== undefined) {
            void prefetch.pending.then((result) => {
                if (!active)
                    return;
                if ('body' in result && result.body !== undefined) {
                    setState(result.body);
                }
            });
        }
        return () => { active = false; };
    }, [prefetch.pending]);
    useEffect(() => {
        onRestartAttention(state?.status === 'applied' || state?.status === 'restart-required');
    }, [onRestartAttention, state?.status]);
    const refresh = useCallback(async () => {
        setChecking(true);
        setNotice(undefined);
        setConfirmApply(false);
        try {
            const result = await client.check(true);
            if (result !== undefined)
                setState(result);
            else
                setNotice('无法读取更新状态，请稍后重试。');
        }
        finally {
            setChecking(false);
        }
    }, []);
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
    const simpleButton = {
        ...buttonStyle,
        padding: '5px 12px',
        fontSize: 13,
        background: 'none',
        borderColor: 'var(--dsw-alias-border-l2, #d9d9d9)',
        color: 'var(--dsw-alias-label-primary, #333)',
        opacity: locked ? 0.5 : 1,
        cursor: locked ? 'default' : 'pointer',
    };
    return (_jsxs("section", { style: cardStyle, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, children: [_jsx("h2", { style: { fontSize: 16, fontWeight: 600, margin: 0, color: 'var(--dsw-alias-label-primary, #333)' }, children: "\u63D2\u4EF6\u5347\u7EA7" }), _jsx("button", { type: "button", onClick: () => void refresh(), disabled: locked, style: simpleButton, children: checking ? CHECKING_TEXT : '检查更新' })] }), _jsx("p", { style: {
                    fontSize: 13,
                    margin: '10px 0 0',
                    color: description?.tone === 'error'
                        ? 'var(--dsw-alias-state-error-primary, #d4380d)'
                        : description?.tone === 'success'
                            ? 'var(--dsw-alias-state-success-primary, #237804)'
                            : 'var(--dsw-alias-label-tertiary, #666)',
                }, children: description === undefined ? READING_TEXT : description.text }), state?.status === 'failed' && state.message !== undefined && (_jsx("p", { style: { fontSize: 12, margin: '4px 0 0', color: 'var(--dsw-alias-label-tertiary, #666)' }, children: state.message })), upgradeable && (_jsx("div", { style: { marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }, children: !confirmApply ? (_jsxs("button", { type: "button", onClick: () => setConfirmApply(true), disabled: locked, style: {
                        ...buttonStyle,
                        padding: '5px 12px',
                        fontSize: 13,
                        background: 'var(--dsw-alias-button-info-fill, #4d6bfe)',
                        color: '#ffffff',
                        opacity: locked ? 0.5 : 1,
                        cursor: locked ? 'default' : 'pointer',
                    }, children: ["\u5347\u7EA7\u5230 v", state.latest] })) : (_jsxs("span", { style: { display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }, children: [_jsx("span", { style: { fontSize: 13, color: 'var(--dsw-alias-label-primary, #333)' }, children: CONFIRM_TEXT }), _jsx("button", { type: "button", onClick: () => void apply(state.latest), disabled: locked, style: {
                                ...buttonStyle,
                                padding: '4px 12px',
                                fontSize: 13,
                                background: 'var(--dsw-alias-state-error-primary, #d4380d)',
                                color: '#ffffff',
                                cursor: locked ? 'default' : 'pointer',
                            }, children: "\u786E\u8BA4\u5347\u7EA7" }), _jsx("button", { type: "button", onClick: () => setConfirmApply(false), style: simpleButton, children: "\u53D6\u6D88" })] })) })), noteVersion !== undefined && (_jsxs("div", { style: { marginTop: 10 }, children: [_jsx("button", { type: "button", onClick: () => void toggleNotes(noteVersion), disabled: checking, style: {
                            background: 'none',
                            border: 'none',
                            padding: 0,
                            fontSize: 13,
                            cursor: 'pointer',
                            color: 'var(--dsw-alias-link, #4d6bfe)',
                            fontFamily: 'inherit',
                        }, children: notesOpen ? '收起发布说明' : '查看发布说明' }), notesOpen && (_jsx("div", { style: {
                            marginTop: 8,
                            padding: '10px 12px',
                            borderRadius: 6,
                            background: 'var(--dsw-alias-bg-layer-2, #f7f7f7)',
                            fontSize: 13,
                            lineHeight: 1.6,
                            color: 'var(--dsw-alias-label-primary, #333)',
                            maxHeight: 280,
                            overflowY: 'auto',
                        }, children: notesLoading ? (_jsx("span", { children: "\u6B63\u5728\u8BFB\u53D6\u53D1\u5E03\u8BF4\u660E\u2026" })) : notes !== undefined && notes.version === noteVersion && notes.body !== undefined ? (_jsxs(_Fragment, { children: [markdownNodes(pickReleaseLanguage(notes.body, 'zh')), notes.truncated === true && _jsx("p", { style: { margin: '6px 0 0', fontSize: 12 }, children: "\u53D1\u5E03\u8BF4\u660E\u5DF2\u622A\u65AD\uFF0C\u5B8C\u6574\u5185\u5BB9\u8BF7\u6253\u5F00\u53D1\u5E03\u9875\u3002" })] })) : (_jsxs("span", { children: ["\u6682\u65E0\u53D1\u5E03\u8BF4\u660E\u6B63\u6587\uFF0C", _jsx("a", { href: (notes?.url !== undefined && isSafeHttpUrl(notes.url) ? notes.url : undefined)
                                        ?? `https://github.com/GDWhisper/dsh-web-startup-auth/releases/tag/v${noteVersion}`, target: "_blank", rel: "noreferrer noopener", style: { color: 'var(--dsw-alias-link, #4d6bfe)' }, children: "\u524D\u5F80 GitHub \u53D1\u5E03\u9875" }), "\u3002"] })) }))] })), notice !== undefined && (_jsx("p", { style: { fontSize: 13, margin: '8px 0 0', color: 'var(--dsw-alias-state-error-primary, #d4380d)' }, children: notice }))] }));
}
/** Prefetch at bundle load, mirroring `startPrefetch` in `src/client/index.tsx`. */
export function startUpdatePrefetch() {
    let inflight = client.check().then((body) => ({ body }), () => ({ failed: true }));
    let settled;
    void inflight.then((value) => { settled = value; });
    return () => {
        const taken = { settled, pending: inflight };
        settled = undefined;
        inflight = undefined;
        return taken;
    };
}
