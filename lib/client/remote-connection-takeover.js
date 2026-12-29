import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * Takeover panel for the official “Remote connection” settings section.
 *
 * Replacing the official content slot keeps the official navigation entry
 * visible while this package owns the remote-access flow. The official
 * Device management extension is shadowed in its list slot by
 * `EmptyRemoteConnectionExtension`; this component stays purely presentational.
 * Its unlock button temporarily exposes the official panel for the current
 * page view; re-locking is handled by the slot registrar when the section
 * unmounts.
 */
import { useEffect } from 'react';
/**
 * Render the takeover notice in place of the official Remote connection panel.
 * @param props - invoked when the owner chooses the temporary unlock action.
 * @returns The visible substitution for the official settings content.
 */
export function RemoteConnectionTakeover({ onUnlock } = {}) {
    return (_jsxs("section", { className: "dsh-wsa-rc-takeover", "aria-labelledby": "dsh-wsa-rc-takeover-title", children: [_jsx("span", { className: "dsh-wsa-rc-takeover-icon", "aria-hidden": "true", children: _jsxs("svg", { width: "20", height: "20", viewBox: "0 0 24 24", fill: "none", children: [_jsx("rect", { x: "5", y: "10", width: "14", height: "10", rx: "2.5", stroke: "currentColor", strokeWidth: "1.5" }), _jsx("path", { d: "M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10", stroke: "currentColor", strokeWidth: "1.5" }), _jsx("circle", { cx: "12", cy: "15", r: "1.2", fill: "currentColor" })] }) }), _jsxs("div", { className: "dsh-wsa-rc-takeover-body", children: [_jsx("h2", { id: "dsh-wsa-rc-takeover-title", className: "dsh-wsa-rc-takeover-title", children: "\u8FDC\u7A0B\u529F\u80FD\u5DF2\u88AB\u300C\u8FDC\u7A0B&\u8BA4\u8BC1\u300D\u63D2\u4EF6\u63A5\u7BA1" }), _jsx("p", { className: "dsh-wsa-rc-takeover-copy", children: "\u5B98\u65B9\u300C\u8FDC\u7A0B\u8FDE\u63A5\u300D\u5165\u53E3\u5DF2\u5728\u6B64\u5B9E\u4F8B\u505C\u7528\uFF1B\u8BBF\u95EE\u5730\u5740\u3001\u4E00\u6B21\u6027\u4E8C\u7EF4\u7801/\u767B\u5F55\u94FE\u63A5\u4E0E\u8BBE\u5907\u7BA1\u7406\u5DF2\u7531\u300C\u8FDC\u7A0B&\u8BA4\u8BC1\u300D\u63D2\u4EF6\u63D0\u4F9B\uFF0C\u8BF7\u524D\u5F80\u300C\u8FDC\u7A0B&\u8BA4\u8BC1 \u2192 \u8FDC\u7A0B\u8BBF\u95EE\u300D\u4F7F\u7528\u3002\u5B98\u65B9\u914D\u5BF9\u7533\u8BF7\u6682\u672A\u8FC1\u79FB\u3002" }), _jsx("p", { className: "dsh-wsa-rc-takeover-note", children: "\u6B64\u5165\u53E3\u9ED8\u8BA4\u4EC5\u4FDD\u7559\u8BF4\u660E\uFF1B\u9700\u8981\u67E5\u770B\u5B98\u65B9\u754C\u9762\u65F6\u53EF\u4E34\u65F6\u89E3\u9501\uFF0C\u5237\u65B0\u9875\u9762\u6216\u91CD\u65B0\u8FDB\u5165\u8BBE\u7F6E\u540E\u6062\u590D\u63A5\u7BA1\u3002" }), _jsxs("div", { className: "dsh-wsa-rc-takeover-actions", children: [_jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--sm dsh-wsa-btn--warn-outline", onClick: () => onUnlock?.(), disabled: onUnlock === undefined, children: "\u89E3\u9501" }), _jsx("span", { className: "dsh-wsa-rc-takeover-hint", children: "\u4EC5\u5BF9\u5F53\u524D\u9875\u9762\u751F\u6548" })] })] })] }));
}
/**
 * Invisible extension that stays mounted while the official Remote connection
 * section is visible, including after unlocking. Leaving the section (switching
 * settings tabs or closing settings) runs the effect cleanup, which re-arms the
 * takeover for the next visit.
 * @param props - re-arm callback supplied by the slot registration.
 * @returns nothing; this entry only observes the section lifecycle.
 */
export function TakeoverSectionSentinel({ onLeave } = {}) {
    useEffect(() => () => { onLeave?.(); }, [onLeave]);
    return null;
}
