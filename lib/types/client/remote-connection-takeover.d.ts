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
import type { ReactElement } from 'react';
import { type UiLocale } from './i18n.ts';
/** Props supplied by the slot registration to the takeover panel. */
export interface RemoteConnectionTakeoverProps {
    /** Dispose the takeover registrations and show the official panel. */
    onUnlock?: () => void;
}
/** Props supplied by the slot registration to the lifecycle sentinel. */
export interface TakeoverSectionSentinelProps {
    /** Re-arm the takeover once the official settings section unmounts. */
    onLeave?: () => void;
}
/**
 * Pure presentational view for the takeover notice (hook-free for direct tests).
 */
export declare function RemoteConnectionTakeoverView({ onUnlock, locale, }?: RemoteConnectionTakeoverProps & {
    locale?: UiLocale;
}): ReactElement;
/**
 * Render the takeover notice in place of the official Remote connection panel.
 * @param props - invoked when the owner chooses the temporary unlock action.
 * @returns The visible substitution for the official settings content.
 */
export declare function RemoteConnectionTakeover({ onUnlock }?: RemoteConnectionTakeoverProps): ReactElement;
/**
 * Invisible extension that stays mounted while the official Remote connection
 * section is visible, including after unlocking. Leaving the section (switching
 * settings tabs or closing settings) runs the effect cleanup, which re-arms the
 * takeover for the next visit.
 * @param props - re-arm callback supplied by the slot registration.
 * @returns nothing; this entry only observes the section lifecycle.
 */
export declare function TakeoverSectionSentinel({ onLeave }?: TakeoverSectionSentinelProps): null;
