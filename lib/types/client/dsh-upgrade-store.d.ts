/**
 * Browser half of the DSH host upgrade channel (pure TS, no React).
 *
 * Wraps `/api/dsh-upgrade/{check,status,apply,ack}` with a ten-minute check
 * throttle, shared in-flight reads, an apply re-entry guard, and defensive
 * parsing of every response shape so a partially upgraded server cannot make
 * the settings card render an unfounded claim.
 */
import type { DshUpgradeCheckState, DshUpgradeReason, DshUpgradeStatusState } from '../dsh-upgrade.ts';
import type { DshUpgradeRecord, DshUpgradePhase } from '../dsh-upgrade-journal.ts';
import { type UiLocale } from './i18n.ts';
export declare const DSH_UPGRADE_CHECK_PATH = "/api/dsh-upgrade/check";
export declare const DSH_UPGRADE_STATUS_PATH = "/api/dsh-upgrade/status";
export declare const DSH_UPGRADE_APPLY_PATH = "/api/dsh-upgrade/apply";
export declare const DSH_UPGRADE_ACK_PATH = "/api/dsh-upgrade/ack";
export declare function isDshUpgradeTerminalPhase(phase: DshUpgradePhase): boolean;
/** Parse one journal record from a JSON answer; undefined when malformed. */
export declare function sanitizeDshUpgradeRecord(value: unknown): DshUpgradeRecord | undefined;
/** Parse the check answer; undefined when the minimum contract is missing. */
export declare function parseDshUpgradeCheckState(value: unknown): DshUpgradeCheckState | undefined;
/** Parse the cheap polling answer; undefined when malformed. */
export declare function parseDshUpgradeStatusState(value: unknown): DshUpgradeStatusState | undefined;
/**
 * User-facing explanation for plugin-incompatible. Only tells the user to
 * upgrade the plugin when the registry pre-flight actually confirmed that
 * npm's offered plugin release supports the target DSH version.
 */
export declare function formatPluginIncompatibleReason(state: DshUpgradeCheckState | undefined, locale?: UiLocale): string;
/**
 * Soft advisory for a target whose declared `engines.node` excludes the
 * running Node. Never blocks upgrade; explains official declared range, that
 * npm does not hard-enforce it, and that the worker reuses current Node binary.
 */
export declare function formatNodeWarning(state: Pick<DshUpgradeCheckState, 'nodeRange' | 'nodeVersion'>, locale?: UiLocale): string;
export type DshUpgradeApplyOutcome = {
    kind: 'accepted';
} | {
    kind: 'refused';
    status: number;
    error?: string;
    reason?: DshUpgradeReason;
    message?: string;
}
/** Transport interruption: the upgrade may already be running. */
 | {
    kind: 'unknown';
    message: string;
};
export type DshUpgradeDismissOutcome = {
    kind: 'cleared';
} | {
    kind: 'active';
} | {
    kind: 'failed';
    message?: string;
};
export interface DshUpgradeClientOptions {
    fetchImpl?: typeof fetch;
    now?: () => number;
}
export declare class DshUpgradeClient {
    private readonly fetchImpl;
    private readonly now;
    private state?;
    private fetchedAt;
    private inflight?;
    private lastCheckError?;
    private applying;
    private generation;
    constructor(options?: DshUpgradeClientOptions);
    currentState(): DshUpgradeCheckState | undefined;
    lastError(): string | undefined;
    /** Read the check state, throttled to ten minutes unless `force`. */
    check(force?: boolean): Promise<DshUpgradeCheckState | undefined>;
    /** Request the host upgrade; only `accepted` starts the worker. */
    apply(version: string): Promise<DshUpgradeApplyOutcome>;
    /** Clear a terminal outcome banner. */
    dismiss(): Promise<DshUpgradeDismissOutcome>;
}
