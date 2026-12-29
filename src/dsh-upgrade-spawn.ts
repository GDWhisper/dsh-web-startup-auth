/**
 * Spawn the detached DSH host-upgrade worker.
 *
 * The worker is a separate compiled file in this package's `lib/` payload. It
 * is launched with the same Node executable and environment as the running
 * server, detached so it survives the server's exit while the global install
 * runs. Only the worker's own log file is shared with it; its stdio is ignored.
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { DshUpgradePayload } from './dsh-upgrade-engine.ts'

/** Default compiled worker path next to this module (`lib/dsh-upgrade-worker.js`). */
export function defaultDshUpgradeWorkerPath(): string {
  return fileURLToPath(new URL('./dsh-upgrade-worker.js', import.meta.url))
}

export interface SpawnDshUpgradeWorkerOptions {
  workerPath?: string
  nodeExecPath?: string
  env?: NodeJS.ProcessEnv
  cwd?: string
}

export interface SpawnedDshUpgradeWorker {
  pid?: number
}

/**
 * Launch the worker and resolve once the OS reports it spawned. Rejects when
 * the worker file is missing or the process could not start, before any server
 * shutdown is scheduled.
 */
export function spawnDshUpgradeWorker(
  payload: DshUpgradePayload,
  options: SpawnDshUpgradeWorkerOptions = {},
): Promise<SpawnedDshUpgradeWorker> {
  return new Promise((resolve, reject) => {
    const workerPath = options.workerPath ?? defaultDshUpgradeWorkerPath()
    if (!existsSync(workerPath)) {
      reject(new Error(`DSH upgrade worker not found at ${workerPath}`))
      return
    }
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(options.nodeExecPath ?? process.execPath, [workerPath, JSON.stringify(payload)], {
        cwd: options.cwd ?? process.cwd(),
        env: options.env ?? process.env,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)))
      return
    }
    let settled = false
    child.once('error', (error) => {
      if (settled) return
      settled = true
      reject(error instanceof Error ? error : new Error(String(error)))
    })
    child.once('spawn', () => {
      if (settled) return
      settled = true
      child.unref()
      resolve(child.pid === undefined ? {} : { pid: child.pid })
    })
  })
}
