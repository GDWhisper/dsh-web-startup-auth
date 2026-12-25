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
import type { Context } from '@deepseek-ai/cordis';
import { type UpdateInstallResult } from './update.ts';
type ExecOptions = {
    cwd: string;
    timeout: number;
    maxBuffer: number;
    env?: NodeJS.ProcessEnv;
};
type ExecFileImpl = (command: string, args: readonly string[], options: ExecOptions, callback: (error: Error | null, stdout: string, stderr: string) => void) => void;
export interface ProfileInstallerOptions {
    /** Overrides the profile directory lookup (tests / isolated hosts). */
    profileDir?: string;
    /** Injectable command runner (tests). */
    execFileImpl?: ExecFileImpl;
    /** Overrides the pnpm executable resolved from `profileContext.packageManager`. */
    pnpmCommand?: string;
}
/** Build the exact-version installer bound to this process's active profile. */
export declare function createProfileInstaller(ctx: Context, options?: ProfileInstallerOptions): (version: string, registry?: string) => Promise<UpdateInstallResult>;
export {};
