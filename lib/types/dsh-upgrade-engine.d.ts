/**
 * Orchestration engine for one detached DSH host upgrade.
 *
 * The flow is deliberately linear and journaled at every step:
 *
 *   prepared -> installing -> verifying -> restarting -> succeeded
 *                                   \-> rolling-back -> rolled-back
 *                                                      \-> failed
 *
 * The running server exits before this starts, so every decision is made from
 * facts on disk (installed package version, health endpoint) and recorded in
 * the journal the new/restored server reads. All side effects are injected so
 * the tests can exercise failure and rollback paths without touching a real
 * package manager.
 */
import { type DshUpgradeRecord } from './dsh-upgrade-journal.ts';
export interface DshUpgradeInvocation {
    command: string;
    args: string[];
    timeoutMs?: number;
    /** Directory to prepend to PATH for this package-manager invocation. */
    pathPrepend?: string;
}
export interface DshUpgradeHealthTarget {
    protocol: 'http' | 'https';
    hosts: string[];
    port: number;
    path: string;
    timeoutMs: number;
    intervalMs: number;
}
export interface DshUpgradeLaunchSpec {
    execPath: string;
    execArgv: string[];
    args: string[];
    cwd: string;
}
export interface DshUpgradePayload {
    journalFile: string;
    parentPid: number;
    id: string;
    from: string;
    to: string;
    startedAt: string;
    workerPid?: number;
    installTarget: DshUpgradeInvocation;
    installRollback: DshUpgradeInvocation;
    packageJsonPath: string;
    launch: DshUpgradeLaunchSpec;
    /** Worker log file recorded in the journal. */
    logFile?: string;
    /** Child server stdout/stderr log (`web-server.log`). */
    childLogFile?: string;
    /** Env var marking the redirected child log (`DSH_WEB_ACTIVE_LOG_FILE`). */
    activeLogEnvName?: string;
    /** Storage backend root to back up/restore (defaults to `<DSH_HOME>/storages`). */
    storageDir?: string;
    maxChildLogBytes?: number;
    maxChildLogBackups?: number;
    health: DshUpgradeHealthTarget;
    waitParentTimeoutMs: number;
}
export interface DshUpgradeCommandResult {
    ok: boolean;
    diagnostic?: string;
}
export interface DshUpgradeStorageResult {
    ok: boolean;
    diagnostic?: string;
    files?: number;
}
export interface DshUpgradeChildHandle {
    pid?: number;
    alive(): boolean;
    /** Stop the child and resolve true once it is gone. */
    stop(): Promise<boolean>;
}
export interface DshUpgradeEngineDeps {
    writeRecord(record: DshUpgradeRecord): void;
    log(line: string): void;
    waitForParentExit(parentPid: number, timeoutMs: number): Promise<boolean>;
    backupStorage(): Promise<DshUpgradeStorageResult>;
    restoreStorage(): Promise<DshUpgradeStorageResult>;
    install(invocation: DshUpgradeInvocation, label: 'target' | 'rollback'): Promise<DshUpgradeCommandResult>;
    readInstalledVersion(packageJsonPath: string): string | undefined;
    launchChild(launch: DshUpgradeLaunchSpec, payload: DshUpgradePayload): Promise<DshUpgradeChildHandle>;
    probeHealth(target: DshUpgradeHealthTarget, expectedHostVersion: string, isChildAlive: () => boolean): Promise<boolean>;
    sleep(ms: number): Promise<void>;
    now(): number;
}
/**
 * Execute the upgrade worker flow. Never throws for expected upgrade failures;
 * an unexpected deadline/programming error is returned as a terminal `failed`
 * record so the running server can still explain what happened.
 *
 * @param payload - all facts the worker needs; validated by the server before spawn.
 * @param deps - host operations (real in the worker process, faked in tests).
 * @returns the terminal journal record (also written through deps.writeRecord).
 */
export declare function runDshUpgrade(payload: DshUpgradePayload, deps: DshUpgradeEngineDeps): Promise<DshUpgradeRecord>;
