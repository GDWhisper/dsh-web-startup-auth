/**
 * Spawn the detached DSH host-upgrade worker.
 *
 * The worker is a separate compiled file in this package's `lib/` payload. It
 * is launched with the same Node executable and environment as the running
 * server, detached so it survives the server's exit while the global install
 * runs. Only the worker's own log file is shared with it; its stdio is ignored.
 */
import type { DshUpgradePayload } from './dsh-upgrade-engine.ts';
/** Default compiled worker path next to this module (`lib/dsh-upgrade-worker.js`). */
export declare function defaultDshUpgradeWorkerPath(): string;
export interface SpawnDshUpgradeWorkerOptions {
    workerPath?: string;
    nodeExecPath?: string;
    env?: NodeJS.ProcessEnv;
    cwd?: string;
}
export interface SpawnedDshUpgradeWorker {
    pid?: number;
}
/**
 * Launch the worker and resolve once the OS reports it spawned. Rejects when
 * the worker file is missing or the process could not start, before any server
 * shutdown is scheduled.
 */
export declare function spawnDshUpgradeWorker(payload: DshUpgradePayload, options?: SpawnDshUpgradeWorkerOptions): Promise<SpawnedDshUpgradeWorker>;
