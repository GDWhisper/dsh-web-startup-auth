/**
 * Persistent journal for one DSH host upgrade.
 *
 * The running server exits before the global install starts, so the upgrade
 * worker is the only writer while the service is down. The new (or restored)
 * server reads this file on startup and serves its outcome through
 * `GET /api/dsh-upgrade/status`, which is also what makes the settings card
 * able to explain a rollback after the page reconnects.
 */
/** Override for the journal path (`DSH_WEB_UPGRADE_FILE`). */
export declare const DSH_UPGRADE_FILE_ENV = "DSH_WEB_UPGRADE_FILE";
/** Override for the worker log path (`DSH_WEB_UPGRADE_LOG_FILE`). */
export declare const DSH_UPGRADE_LOG_ENV = "DSH_WEB_UPGRADE_LOG_FILE";
export type DshUpgradePhase = 'prepared' | 'backing-up' | 'installing' | 'verifying' | 'restarting' | 'rolling-back' | 'succeeded' | 'rolled-back' | 'failed';
/**
 * Machine-readable classification of a final `failed` record, so the UI can
 * say whether the old server is still running or manual recovery may be needed
 * without parsing the technical message.
 */
export type DshUpgradeFailure = 'parent-timeout' | 'worker-start' | 'target-not-stopped' | 'rollback-failed' | 'worker-error' | 'worker-lost';
export declare const DSH_UPGRADE_TERMINAL_PHASES: ReadonlySet<DshUpgradePhase>;
/** Whether a phase is final (no worker is expected to update the journal again). */
export declare function isDshUpgradeTerminal(phase: DshUpgradePhase): boolean;
export interface DshUpgradeRecord {
    id: string;
    phase: DshUpgradePhase;
    from: string;
    to: string;
    startedAt: string;
    updatedAt: string;
    /** PID of the detached worker that owns the journal while active. */
    workerPid?: number;
    /** Bounded explanation for a failure/rollback (technical English text). */
    message?: string;
    /** Worker log file, when one was configured. */
    logFile?: string;
    finishedAt?: string;
    /** Set once the terminal outcome has been written to the structured event log. */
    notified?: boolean;
    /** Why a `failed` record ended without a restored service; absent on older records. */
    failure?: DshUpgradeFailure;
    /** Number of storage files copied into the pre-upgrade backup before install. */
    storageBackupFiles?: number;
    /** True once rollback restored the pre-upgrade storage backup. */
    storageRestored?: boolean;
}
/** Resolve the journal path from `DSH_WEB_UPGRADE_FILE` or the runtime directory. */
export declare function resolveDshUpgradeFile(env?: NodeJS.ProcessEnv): string;
/** Resolve the worker log path from `DSH_WEB_UPGRADE_LOG_FILE` or the runtime directory. */
export declare function resolveDshUpgradeLogFile(env?: NodeJS.ProcessEnv): string;
/**
 * Directory holding the single retained pre-upgrade storage backup for this
 * journal. Derived from the journal path so worker and server agree without
 * trusting a path field inside the journal JSON.
 */
export declare function dshUpgradeStorageBackupDir(journalFile: string): string;
/**
 * Defensively parse one journal payload. Returns undefined for anything that is
 * not a structurally valid upgrade record, so a corrupt file never crashes the
 * auth plugin and never invents an outcome.
 */
export declare function parseDshUpgradeRecord(raw: unknown): DshUpgradeRecord | undefined;
/** Read the journal; any read/parse failure returns undefined. */
export declare function readDshUpgradeRecord(file: string): DshUpgradeRecord | undefined;
/** Atomically persist a journal record with owner-only permissions. */
export declare function writeDshUpgradeRecord(file: string, record: DshUpgradeRecord): void;
/** Remove the journal; ignores an absent file but rethrows other I/O failures. */
export declare function clearDshUpgradeRecord(file: string): void;
