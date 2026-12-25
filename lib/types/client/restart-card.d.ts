/**
 * Server control card for the settings panel ("远程&认证" tab).
 *
 * Talks to `/api/remote/restart/status` (GET), `/api/remote/restart` (POST),
 * and `/api/remote/stop` (POST) using same-origin cookies. Initial status is
 * prefetched at bundle load by `src/client/index.tsx` and handed in once on
 * mount so the card follows the same prefetch + unknown-state rules as every
 * other setting on the tab.
 */
import type { CSSProperties, ReactElement } from 'react';
/** Restart execution mode reported by `/api/remote/restart/status`. */
export type RestartMode = 'self-respawn' | 'exit';
/** Why the current runtime cannot restart in place. */
export type RestartUnsupportedReason = 'missing_app_exit' | 'random_port' | 'invalid_exit_code';
/** The answer shape of `GET /api/remote/restart/status`. */
export type RestartStatusBody = {
    supported: boolean;
    mode: RestartMode;
    exitCode?: number;
    reason?: RestartUnsupportedReason;
    restarting: boolean;
    stopping?: boolean;
    canStop?: boolean;
    bootId: string;
};
/** One status read: the parsed answer, or a failure that leaves it unknown. */
export type RestartStatusRead = {
    body: RestartStatusBody;
} | {
    failed: true;
};
/** Prefetch carrier shape matching `Prefetch<T>` in `src/client/index.tsx`. */
export type RestartStatusPrefetch = {
    settled?: RestartStatusRead;
    pending?: Promise<RestartStatusRead>;
};
/**
 * Confirms a 401 response came from `web-auth` itself (JSON `{ error: 'unauthorized' }`)
 * rather than the upstream webserver's plain-text `"unauthorized"` during startup.
 */
export declare function isConfirmedWebAuthUnauthorized(status: number, contentType: string | null, body: unknown): boolean;
/**
 * Decides whether a 200 status poll during restart recovery should reload the page.
 * Keeps waiting when a transient outage is followed by the same process still
 * reporting `restarting: true`.
 */
export declare function shouldReloadAfterPoll(parsed: RestartStatusBody | undefined, initialBootId: string | undefined, sawOffline: boolean): boolean;
/** Reads `GET /api/remote/restart/status`; never rejects so callers need no try/catch. */
export declare function readRestartStatus(): Promise<RestartStatusRead>;
export type RestartCardProps = {
    /** One-shot prefetch taker created at module load in `src/client/index.tsx`. */
    takePrefetch: () => RestartStatusPrefetch;
    /** Whether another section action is currently busy. */
    disabled: boolean;
    /** Reports when this card starts or stops holding the tab-wide busy lock. */
    onBusyChange: (busy: boolean) => void;
    /** Optional legacy shared card wrapper style from `AuthSection`. */
    cardStyle?: CSSProperties;
    /** Optional legacy shared button base style from `AuthSection`. */
    buttonStyle?: CSSProperties;
    /** Highlight the restart button after an in-app plugin upgrade. */
    attention?: boolean;
};
/**
 * Renders the "服务控制" card with pre-flight status awareness, anchored
 * confirmation popovers for restart and stop, and bounded recovery polling
 * until the server returns after a restart.
 */
export declare function RestartCard({ takePrefetch, disabled, onBusyChange, attention, }: RestartCardProps): ReactElement;
