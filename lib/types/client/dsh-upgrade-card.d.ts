/**
 * DSH host upgrade card for the settings panel ("远程&认证" → "更新与服务").
 *
 * Reads the protected `/api/dsh-upgrade/*` endpoints through
 * `DshUpgradeClient`. A confirmed upgrade starts a detached worker after the
 * server exits, so the card hands the tab-wide busy lock to a reconnect poller:
 * it waits for `/api/dsh-upgrade/status` to report no active upgrade, then
 * reloads so the refreshed card shows the new version or the rolled-back
 * outcome. All reads are prefetched at bundle load like the rest of the tab.
 */
import type { ReactElement } from 'react';
import type { DshUpgradeCheckState } from '../dsh-upgrade.ts';
/** Prefetch carrier shape matching `Prefetch<T>` in `src/client/index.tsx`. */
export type DshUpgradeFetchResult = {
    body?: DshUpgradeCheckState;
} | {
    failed: true;
};
export type DshUpgradePrefetch = {
    settled?: DshUpgradeFetchResult;
    pending?: Promise<DshUpgradeFetchResult>;
};
export type DshUpgradeCardProps = {
    /** One-shot prefetch taker created at module load in `src/client/index.tsx`. */
    takePrefetch: () => DshUpgradePrefetch;
    /** Whether another section action is currently busy. */
    disabled: boolean;
    /** Reports when this card starts or stops holding the tab-wide busy lock. */
    onBusyChange: (busy: boolean) => void;
    /** Reports whether a safe host upgrade is available (drives the tab NEW badge). */
    onUpdateAvailable?: (available: boolean) => void;
};
/**
 * Renders the "DSH 升级" card with pre-flight status awareness, a confirm bar,
 * snapshotted upgrade outcomes, and recovery polling until the worker finishes.
 */
export declare function DshUpgradeCard({ takePrefetch, disabled, onBusyChange, onUpdateAvailable }: DshUpgradeCardProps): ReactElement;
/** Prefetch at bundle load, mirroring `startUpdatePrefetch` in `update-card.tsx`. */
export declare function startDshUpgradePrefetch(): () => DshUpgradePrefetch;
