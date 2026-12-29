/**
 * Detached DSH host-upgrade worker.
 *
 * Spawned by the running `dsh web` process before that process exits. It owns
 * the global package-manager install, the replacement server process, the
 * health probe and the automatic rollback, and it is the only writer of the
 * upgrade journal while the service is down. Run with:
 *
 *   node lib/dsh-upgrade-worker.js <json payload>
 */
import { type DshUpgradeChildHandle, type DshUpgradeCommandResult, type DshUpgradeHealthTarget, type DshUpgradeInvocation, type DshUpgradePayload, type DshUpgradeStorageResult } from './dsh-upgrade-engine.ts';
/**
 * Copy the pre-upgrade storage domain files into a fresh directory and swap it
 * into place. The previous backup (if any) is only removed once the new copy
 * and manifest are completely written.
 */
export declare function backupStorageFiles(storageDir: string, backupDir: string): DshUpgradeStorageResult;
/**
 * Restore pre-upgrade storage domain files before relaunching the old DSH
 * version. All backup copies are validated and read into memory before any
 * live file is touched; only manifest-listed files whose bytes differ are
 * replaced. Storage files present now but absent from the manifest are NOT
 * deleted (they may carry writes from another process sharing DSH_HOME): they
 * are moved intact into backupDir/deferred/ so an old version never opens a
 * target-created domain file of an unknown format, and no bytes are lost.
 */
export declare function restoreStorageFiles(storageDir: string, backupDir: string): DshUpgradeStorageResult;
declare function rotateBeforeOpen(logFile: string, maxBytes: number, maxBackups: number): void;
/** Merge the recovery prefix carried by the payload into the installer env. */
declare function installerEnv(invocation: DshUpgradeInvocation, base?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
declare function runInstaller(invocation: DshUpgradeInvocation, label: 'target' | 'rollback', payload: DshUpgradePayload): Promise<DshUpgradeCommandResult>;
declare function readInstalledVersion(packageJsonPath: string): string | undefined;
declare function waitForParentExit(parentPid: number, timeoutMs: number): Promise<boolean>;
declare function launchChildProcess(spec: DshUpgradePayload['launch'], payload: DshUpgradePayload): Promise<DshUpgradeChildHandle>;
declare function probeHost(target: DshUpgradeHealthTarget, host: string, expectedHostVersion: string): Promise<boolean>;
declare function probeHealth(target: DshUpgradeHealthTarget, expectedHostVersion: string, isChildAlive: () => boolean): Promise<boolean>;
declare function validatePayload(raw: unknown): raw is DshUpgradePayload;
/** Test-only access to the worker's side-effect-free building blocks. */
export declare const internals: {
    runInstaller: typeof runInstaller;
    installerEnv: typeof installerEnv;
    launchChildProcess: typeof launchChildProcess;
    probeHealth: typeof probeHealth;
    probeHost: typeof probeHost;
    readInstalledVersion: typeof readInstalledVersion;
    waitForParentExit: typeof waitForParentExit;
    rotateBeforeOpen: typeof rotateBeforeOpen;
    validatePayload: typeof validatePayload;
    backupStorageFiles: typeof backupStorageFiles;
    restoreStorageFiles: typeof restoreStorageFiles;
};
export {};
