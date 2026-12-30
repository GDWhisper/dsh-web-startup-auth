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
import { t as translate, useUiLocale } from "./i18n.js";
/**
 * Pure presentational view for the takeover notice (hook-free for direct tests).
 */
export function RemoteConnectionTakeoverView({ onUnlock, locale, } = {}) {
    const t = (key) => translate(key, undefined, locale);
    return (_jsxs("section", { className: "dsh-wsa-rc-takeover", "aria-labelledby": "dsh-wsa-rc-takeover-title", children: [_jsx("span", { className: "dsh-wsa-rc-takeover-icon", "aria-hidden": "true", children: _jsxs("svg", { width: "20", height: "20", viewBox: "0 0 24 24", fill: "none", children: [_jsx("rect", { x: "5", y: "10", width: "14", height: "10", rx: "2.5", stroke: "currentColor", strokeWidth: "1.5" }), _jsx("path", { d: "M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10", stroke: "currentColor", strokeWidth: "1.5" }), _jsx("circle", { cx: "12", cy: "15", r: "1.2", fill: "currentColor" })] }) }), _jsxs("div", { className: "dsh-wsa-rc-takeover-body", children: [_jsx("h2", { id: "dsh-wsa-rc-takeover-title", className: "dsh-wsa-rc-takeover-title", children: t('takeover.title') }), _jsx("p", { className: "dsh-wsa-rc-takeover-copy", children: t('takeover.copy') }), _jsx("p", { className: "dsh-wsa-rc-takeover-note", children: t('takeover.note') }), _jsxs("div", { className: "dsh-wsa-rc-takeover-actions", children: [_jsx("button", { type: "button", className: "dsh-wsa-btn dsh-wsa-btn--sm dsh-wsa-btn--warn-outline", onClick: () => onUnlock?.(), disabled: onUnlock === undefined, children: t('takeover.unlock') }), _jsx("span", { className: "dsh-wsa-rc-takeover-hint", children: t('takeover.hint') })] })] })] }));
}
/**
 * Render the takeover notice in place of the official Remote connection panel.
 * @param props - invoked when the owner chooses the temporary unlock action.
 * @returns The visible substitution for the official settings content.
 */
export function RemoteConnectionTakeover({ onUnlock } = {}) {
    const locale = useUiLocale();
    return _jsx(RemoteConnectionTakeoverView, { onUnlock: onUnlock, locale: locale });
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
