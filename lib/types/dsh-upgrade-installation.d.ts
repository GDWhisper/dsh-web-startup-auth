/**
 * Locate the running DSH launcher installation and the package manager that
 * owns it.
 *
 * The auto-upgrade only handles a global npm or pnpm install of
 * `@deepseek-ai/dsh` whose package directory still lives under that package
 * manager's global root. Desktop-embedded runtimes, source checkouts, npm/pnpm
 * links and unmanaged layouts are reported as unsupported instead of guessing:
 * replacing the wrong directory would break the running harness, and the
 * remote user might have no terminal to recover it.
 */
import { DSH_PACKAGE } from './dsh-upgrade-policy.ts';
import type { DshUpgradeInvocation } from './dsh-upgrade-engine.ts';
export { DSH_PACKAGE };
export type DshInstallManager = 'npm' | 'pnpm';
export interface DshInstallation {
    /** Lexical `package.json` inside the package manager's global root. */
    packageJsonPath: string;
    /** Lexical package directory (a pnpm symlink stays lexical, so new installs resolve through it). */
    packageRoot: string;
    version: string;
    manager: DshInstallManager;
    /** Executable to launch the package manager (node for npm-cli.js, pnpm binary, ...). */
    managerCommand: string;
    /** Arguments placed before the manager subcommand (`npm-cli.js` for npm). */
    managerPrefixArgs: string[];
    /** npm's `--prefix` derived from the global root; absent when not derivable. */
    installPrefix?: string;
    /** Global package root reported by the package manager. */
    globalRoot: string;
    /** Directory pnpm needs on PATH to run `root -g` and `add -g` (recovered from its error). */
    pathPrepend?: string;
}
export type DshInstallationFailureReason = 'no_install_anchor' | 'unreadable_install' | 'linked_install' | 'unmanaged_install';
export type DshInstallationLookup = {
    ok: true;
    installation: DshInstallation;
} | {
    ok: false;
    reason: DshInstallationFailureReason;
    current?: string;
    message?: string;
};
type ExecFileImpl = (command: string, args: readonly string[], options: {
    cwd: string;
    timeout: number;
    maxBuffer: number;
    env?: NodeJS.ProcessEnv;
}, callback: (error: Error | null, stdout: string, stderr: string) => void) => void;
export interface DshInstallationOptions {
    /** `profileContext.installAnchor` — the launcher installation's package.json. */
    anchorPath?: string;
    /** Fallback entry (`process.argv[1]`) walked upward when no anchor is provided. */
    argvEntry?: string;
    env?: NodeJS.ProcessEnv;
    nodeExecPath?: string;
    platform?: NodeJS.Platform;
    execFileImpl?: ExecFileImpl;
}
/**
 * Resolve the DSH launcher installation.
 *
 * @param options - environment facts; tests inject a fake manager runner.
 * @returns the installation, or a reason the automatic upgrade is unavailable.
 */
export declare function resolveDshInstallation(options?: DshInstallationOptions): Promise<DshInstallationLookup>;
/** Timeout for one global package-manager operation (initial install or rollback). */
export declare const DSH_INSTALL_TIMEOUT_MS: number;
/**
 * Build the exact invocation for installing one DSH version globally.
 * @param installation - the detected global installation.
 * @param version - exact version to install.
 * @param registry - optional registry base that answered the update check.
 * @returns the command and arguments for the detached worker.
 */
export declare function buildDshInstallInvocation(installation: DshInstallation, version: string, registry?: string): DshUpgradeInvocation;
