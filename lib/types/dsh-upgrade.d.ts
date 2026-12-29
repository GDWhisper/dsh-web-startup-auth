/**
 * DSH host upgrade service ("DeepSeek Harness 升级").
 *
 * Checks the registry for a newer official `@deepseek-ai/dsh` release, runs
 * safety gates (plugin compatibility range, rollback availability, restart
 * capability, plus a non-blocking `engines.node` advisory), and starts a detached worker that
 * performs the global install, launches the replacement server, verifies it
 * through the auth plugin's own public endpoint, and rolls back on failure.
 *
 * The running process never installs the host package itself: doing so under a
 * live server breaks the loader's file watching and leaves the process on a
 * half-replaced package. The server exits first; the worker owns the rest.
 */
import { type DshInstallationLookup } from './dsh-upgrade-installation.ts';
import { type DshPluginFixKind } from './dsh-upgrade-policy.ts';
import { type DshUpgradeRecord } from './dsh-upgrade-journal.ts';
import type { DshUpgradePayload } from './dsh-upgrade-engine.ts';
import { type UpdateManagerLike } from './update.ts';
/** Path the worker probes after launching the replacement server. */
export declare const DSH_UPGRADE_HEALTH_PATH = "/api/auth/about";
export declare const DSH_UPGRADE_WORKER_SCRIPT = "dsh-upgrade-worker.js";
/** Every refusal/failure reason the UI may localize. */
export type DshUpgradeReason = 'missing_app_exit' | 'random_port' | 'exit_mode' | 'no_install_anchor' | 'unreadable_install' | 'linked_install' | 'unmanaged_install' | 'plugin-incompatible' | 'rollback-unavailable' | 'target-unavailable' | 'restart_in_progress' | 'plugin_update_in_progress' | 'plugin-manifest-unreadable' | 'no_plugin_manager' | 'no_registry' | 'host-version-unavailable';
export type DshUpgradeCheckStatus = 'unsupported' | 'current' | 'available' | 'blocked' | 'applying' | 'busy' | 'failed';
export interface DshUpgradeCapability {
    supported: boolean;
    reason?: DshUpgradeReason;
    manager?: 'npm' | 'pnpm';
}
/** Answer of `GET /api/dsh-upgrade/check`. */
export interface DshUpgradeCheckState {
    status: DshUpgradeCheckStatus;
    /** Version installed on disk (the running CLI before restart). */
    current: string;
    capability: DshUpgradeCapability;
    upgrade?: DshUpgradeRecord;
    latest?: string;
    channel?: 'latest' | 'next';
    publishedAt?: string;
    reason?: DshUpgradeReason;
    message?: string;
    /** Effective compatibility ranges declared by this plugin. */
    dshRanges?: string[];
    pluginVersion?: string;
    /**
     * Soft, non-blocking advisory (`node-incompatible` = running Node is outside
     * the target's declared `engines.node`). Upgrade remains allowed; UI shows
     * `nodeRange` / `nodeVersion` with an explanation before confirming.
     */
    warning?: 'node-incompatible';
    nodeRange?: string;
    nodeVersion?: string;
    registries?: string[];
    /** For `plugin-incompatible`: whether npm's offered plugin release resolves it. */
    pluginFix?: DshPluginFixKind;
    latestPluginVersion?: string;
    latestPluginDshRanges?: string[];
}
/** Answer of `GET /api/dsh-upgrade/status` (no registry traffic). */
export interface DshUpgradeStatusState {
    current: string;
    capability: DshUpgradeCapability;
    active: boolean;
    upgrade?: DshUpgradeRecord;
}
export type DshUpgradeApplyResult = {
    kind: 'accepted';
    record: DshUpgradeRecord;
} | {
    kind: 'refused';
    status: number;
    error: string;
    reason?: DshUpgradeReason;
    message?: string;
};
export type DshUpgradeDismissResult = {
    ok: true;
    backupRetained?: boolean;
} | {
    ok: false;
    reason: 'active' | 'io';
    message?: string;
};
/** Structural subset of the restart controller status used here. */
export interface DshUpgradeRestartSnapshot {
    mode: 'self-respawn' | 'exit';
    reason?: string;
    restarting: boolean;
    stopping?: boolean;
    canStop?: boolean;
}
export interface DshUpgradeHealthSnapshot {
    protocol: 'http' | 'https';
    hosts: string[];
    port: number;
    /** The configured port before binding; 0 means the listener chose a random port. */
    configuredPort?: number;
}
export type DshUpgradeEvent = {
    level: 'info' | 'warn' | 'error';
    event: string;
    message: string;
    meta?: Record<string, string | number | boolean>;
};
export interface DshUpgradeServiceOptions {
    env?: NodeJS.ProcessEnv;
    now?: () => number;
    fetchImpl?: typeof fetch;
    /** Overrides the journal path (tests). */
    journalFile?: string;
    /** Overrides the worker log path (tests). */
    logFile?: string;
    /** Overrides the storage root to back up (defaults to `<DSH_HOME>/storages`). */
    storageDir?: string;
    installAnchorPath?: string;
    argvEntry?: string;
    pluginVersion?: string;
    /**
     * Host version reported by this server's `/api/auth/about` (`hostVersion`).
     * Upgrades fail closed with `host-version-unavailable` when it is unknown,
     * because the worker's health probes verify `hostVersion` for both target
     * and rollback.
     */
    hostVersion?: string;
    pluginDshRanges?: readonly string[];
    nodeVersion?: string;
    platform?: NodeJS.Platform;
    execPath?: string;
    execArgv?: readonly string[];
    argv?: readonly string[];
    cwd?: string;
    resolveManager: () => UpdateManagerLike | undefined;
    getRestartStatus: () => DshUpgradeRestartSnapshot;
    getHealth: () => DshUpgradeHealthSnapshot;
    /** Override installation discovery (tests). */
    detectInstallation?: () => Promise<DshInstallationLookup>;
    /** Override the detached worker launcher (tests). */
    spawnWorker?: (payload: DshUpgradePayload) => Promise<unknown>;
    /** True while the plugin update service is installing into the profile. */
    isPluginUpdateApplying?: () => boolean;
    /** Status from UpdateService.onlineIneligibilityStatus() (undefined when online plugin upgrade is supported). */
    getPluginOnlineIneligibility?: () => Promise<string | undefined>;
    /** Set when this plugin's own manifest cannot supply its DSH compatibility range. */
    pluginManifestError?: string;
    isWorkerAlive?: (pid: number) => boolean;
    /** Journal I/O overrides (tests). */
    writeRecord?: (file: string, record: DshUpgradeRecord) => void;
    readRecord?: (file: string) => DshUpgradeRecord | undefined;
    clearRecord?: (file: string) => void;
    onEvent?: (event: DshUpgradeEvent) => void;
    workerWaitTimeoutMs?: number;
    /** How long apply waits for the worker to write its PID into the journal. */
    workerReadyTimeoutMs?: number;
}
/** Compute local probe addresses for a bound host; never returns empty. */
export declare function dshUpgradeHealthHosts(bindHost: string | undefined): string[];
/** Structural check of a health snapshot. */
export declare function isValidDshUpgradeHealth(health: DshUpgradeHealthSnapshot | undefined): health is DshUpgradeHealthSnapshot;
/** Why the current deployment cannot perform a safe self-managed upgrade. */
export declare function dshUpgradeDeploymentReason(status: DshUpgradeRestartSnapshot, health: DshUpgradeHealthSnapshot | undefined): DshUpgradeReason | undefined;
/** On Linux, guard a recorded worker PID against reuse by an unrelated process. */
export declare function isDshUpgradeWorkerAlive(pid: number): boolean;
export declare class DshUpgradeService {
    private readonly options;
    private readonly env;
    private readonly now;
    private readonly fetchImpl;
    private readonly journalFile;
    private readonly logFile;
    private readonly storageDir;
    private readonly readRecordImpl;
    private readonly writeRecordImpl;
    private readonly clearRecordImpl;
    private readonly isWorkerAlive;
    private installation?;
    private installationInflight?;
    private checkInflight?;
    private checkInflightForce;
    private readonly packuments;
    private lastTarget?;
    private applyInFlight;
    constructor(options: DshUpgradeServiceOptions);
    /** Whether a host upgrade is in flight (used to block restart/stop). */
    isInProgress(): boolean;
    /** Read the journal without mutating it; an orphaned active worker becomes a failed record. */
    private readJournalRaw;
    private readJournalNotifying;
    private announceOutcome;
    private emit;
    private safeRestartStatus;
    private safeHealth;
    private pluginUpdateBusy;
    /** Resolve and cache the running installation; failures are not cached. */
    private lookupInstallation;
    private capabilityOf;
    /** Fetch (or reuse) one registry's packument (cached ten minutes per package). */
    private packumentFor;
    /**
     * Predict whether the plugin-update card can offer a plugin release that
     * supports targetVersion. Mirrors UpdateService.check's registry walk
     * (registryPlan order, skip unreachable/no stable version, stop at first
     * version > current) so latestPluginVersion is the exact release the plugin
     * card would pin into apply's lastTarget — never a version another source
     * offers that the plugin card itself would not install.
     */
    private lookupPluginFix;
    private restartBusy;
    /**
     * Check for an official DSH upgrade and run all pre-flight safety gates.
     * Registry reads are cached for ten minutes per registry base.
     */
    check(force?: boolean): Promise<DshUpgradeCheckState>;
    private runCheck;
    /** Cheap runtime status used while reconnecting after the restart. */
    status(): Promise<DshUpgradeStatusState>;
    private launchSpec;
    /** Poll the journal until the detached worker has acknowledged with its PID. */
    private waitForWorkerReady;
    /** Refuse if anything about the deployment changed since the pre-flight. */
    private deploymentIssue;
    private hasHostVersion;
    /**
     * Start the upgrade. On acceptance the caller must schedule process exit
     * after the HTTP response; this method only writes the journal and spawns
     * the worker. A refusal leaves the service untouched.
     */
    apply(version: string): Promise<DshUpgradeApplyResult>;
    /** Clear a terminal outcome banner; an active upgrade cannot be dismissed. */
    dismiss(): DshUpgradeDismissResult;
}
