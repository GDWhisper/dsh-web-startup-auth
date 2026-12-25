/**
 * Update card for the settings panel ("远程&认证" tab).
 *
 * Reads the three protected `/api/plugin-update/*` endpoints through
 * `PluginUpdateClient` and never swaps files itself: the server runs
 * `pnpm add` in the profile directory, and a successful upgrade asks the user
 * to restart `dsh web` via the existing "服务控制" card. Release notes are remote text,
 * rendered by a tiny React-element markdown pass — never
 * `dangerouslySetInnerHTML`.
 */
import type { CSSProperties, ReactElement } from 'react';
import type { PluginUpdateState } from '../update.ts';
/** Prefetch carrier shape matching `Prefetch<T>` in `src/client/index.tsx`. */
export type UpdateFetchResult = {
    body?: PluginUpdateState;
} | {
    failed: true;
};
export type UpdatePrefetch = {
    settled?: UpdateFetchResult;
    pending?: Promise<UpdateFetchResult>;
};
export type UpdateCardProps = {
    /** One-shot prefetch taker created at module load in `src/client/index.tsx`. */
    takePrefetch: () => UpdatePrefetch;
    /** Whether another section action is currently busy. */
    disabled: boolean;
    /** Reports when this card starts or stops holding the tab-wide busy lock. */
    onBusyChange: (busy: boolean) => void;
    /** Tells the sibling service-control card to highlight its restart button. */
    onRestartAttention: (attention: boolean) => void;
    /** Reports whether an update is currently available (drives the tab NEW badge). */
    onUpdateAvailable?: (available: boolean) => void;
    /** Optional legacy shared card wrapper style from `AuthSection`. */
    cardStyle?: CSSProperties;
    /** Optional legacy shared button base style from `AuthSection`. */
    buttonStyle?: CSSProperties;
};
export declare function UpdateCard({ takePrefetch, disabled, onBusyChange, onRestartAttention, onUpdateAvailable, }: UpdateCardProps): ReactElement;
/** Prefetch at bundle load, mirroring `startPrefetch` in `src/client/index.tsx`. */
export declare function startUpdatePrefetch(): () => UpdatePrefetch;
