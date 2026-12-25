/**
 * Profile installer for the built-in update channel.
 *
 * Runs `pnpm add <package>@<version>` inside the active profile directory.
 * Deliberately NOT the host's `updateBundle`: under HMR that removes the live
 * bundle first, and since this plugin owns the wildcard `--host` startup entry
 * the stock startup then rejects `0.0.0.0`/`::` and terminates the process
 * mid-upgrade. `pnpm add` only changes the profile's dependency on disk; the
 * running process keeps serving the old code until `dsh web` restarts.
 */

import { execFile } from 'node:child_process'
import type { Context } from '@deepseek-ai/cordis'
import { UPDATE_PACKAGE, safeRegistryBase, type UpdateInstallResult } from './update.ts'

const INSTALL_TIMEOUT_MS = 120_000
const MAX_DIAGNOSTIC_CHARS = 500

type ExecOptions = {
  cwd: string
  timeout: number
  maxBuffer: number
  env?: NodeJS.ProcessEnv
}

type ExecFileImpl = (
  command: string,
  args: readonly string[],
  options: ExecOptions,
  callback: (error: Error | null, stdout: string, stderr: string) => void,
) => void

export interface ProfileInstallerOptions {
  /** Overrides the profile directory lookup (tests / isolated hosts). */
  profileDir?: string
  /** Injectable command runner (tests). */
  execFileImpl?: ExecFileImpl
  /** Overrides the pnpm executable resolved from `profileContext.packageManager`. */
  pnpmCommand?: string
}

interface ProfileContextLike {
  dir?: unknown
  packageManager?: {
    command?: unknown
    args?: unknown
    env?: unknown
  }
}

function profileContextOf(ctx: Context): ProfileContextLike | undefined {
  const profile = (ctx as unknown as { get(key: string): unknown }).get('profileContext')
  return typeof profile === 'object' && profile !== null ? profile as ProfileContextLike : undefined
}

function invocationOf(ctx: Context): { dir?: string; command?: string; args: string[]; env?: NodeJS.ProcessEnv } {
  const profile = profileContextOf(ctx)
  const dir = typeof profile?.dir === 'string' && profile.dir.trim() !== '' ? profile.dir : undefined
  const pm = profile?.packageManager
  const command = typeof pm?.command === 'string' && pm.command.trim() !== '' ? pm.command : undefined
  const args = Array.isArray(pm?.args) ? pm.args.filter((arg): arg is string => typeof arg === 'string') : []
  const env = typeof pm?.env === 'object' && pm.env !== null && !Array.isArray(pm.env)
    ? Object.fromEntries(Object.entries(pm.env).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
    : undefined
  return { dir, command, args, env }
}

function diagnosticOf(error: Error, stdout: string, stderr: string): string {
  const text = (stderr.trim() || stdout.trim() || error.message)
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line !== '')
    .slice(-4)
    .join(' | ')
  const message = text === '' ? error.message : text
  return message.length > MAX_DIAGNOSTIC_CHARS
    ? `${message.slice(0, MAX_DIAGNOSTIC_CHARS - 1)}…`
    : message
}

/** Build the exact-version installer bound to this process's active profile. */
export function createProfileInstaller(
  ctx: Context,
  options: ProfileInstallerOptions = {},
): (version: string, registry?: string) => Promise<UpdateInstallResult> {
  const run: ExecFileImpl = options.execFileImpl ?? execFile
  const invocation = invocationOf(ctx)
  const command = options.pnpmCommand ?? invocation.command ?? 'pnpm'
  return async (version, registry) => {
    const dir = options.profileDir ?? invocation.dir
    if (dir === undefined) {
      return { error: 'host does not expose the profile directory' }
    }
    const args = [...invocation.args, 'add', `${UPDATE_PACKAGE}@${version}`]
    if (registry !== undefined && registry !== '') {
      const safe = safeRegistryBase(registry)
      if (safe === undefined) return { error: 'invalid registry URL' }
      args.push(`--registry=${safe}`)
    }
    const execOptions: ExecOptions = {
      cwd: dir,
      timeout: INSTALL_TIMEOUT_MS,
      maxBuffer: 2 * 1024 * 1024,
      ...(invocation.env === undefined ? {} : { env: { ...process.env, ...invocation.env } }),
    }
    return new Promise<UpdateInstallResult>((resolve) => {
      run(command, args, execOptions, (error, stdout, stderr) => {
        if (error !== null) {
          resolve({ error: diagnosticOf(error, stdout, stderr) })
          return
        }
        resolve({ version })
      })
    })
  }
}
