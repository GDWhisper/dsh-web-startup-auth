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

import { execFile } from 'node:child_process'
import { accessSync, constants as fsConstants, existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { DSH_PACKAGE, isDshVersion } from './dsh-upgrade-policy.ts'
import { safeRegistryBase } from './update.ts'
import type { DshUpgradeInvocation } from './dsh-upgrade-engine.ts'

export { DSH_PACKAGE }

export type DshInstallManager = 'npm' | 'pnpm'

export interface DshInstallation {
  /** Lexical `package.json` inside the package manager's global root. */
  packageJsonPath: string
  /** Lexical package directory (a pnpm symlink stays lexical, so new installs resolve through it). */
  packageRoot: string
  version: string
  manager: DshInstallManager
  /** Executable to launch the package manager (node for npm-cli.js, pnpm binary, ...). */
  managerCommand: string
  /** Arguments placed before the manager subcommand (`npm-cli.js` for npm). */
  managerPrefixArgs: string[]
  /** npm's `--prefix` derived from the global root; absent when not derivable. */
  installPrefix?: string
  /** Global package root reported by the package manager. */
  globalRoot: string
  /** Directory pnpm needs on PATH to run `root -g` and `add -g` (recovered from its error). */
  pathPrepend?: string
}

export type DshInstallationFailureReason =
  | 'no_install_anchor'
  | 'unreadable_install'
  | 'linked_install'
  | 'unmanaged_install'

export type DshInstallationLookup =
  | { ok: true; installation: DshInstallation }
  | { ok: false; reason: DshInstallationFailureReason; current?: string; message?: string }

type ExecFileImpl = (
  command: string,
  args: readonly string[],
  options: { cwd: string; timeout: number; maxBuffer: number; env?: NodeJS.ProcessEnv },
  callback: (error: Error | null, stdout: string, stderr: string) => void,
) => void

export interface DshInstallationOptions {
  /** `profileContext.installAnchor` — the launcher installation's package.json. */
  anchorPath?: string
  /** Fallback entry (`process.argv[1]`) walked upward when no anchor is provided. */
  argvEntry?: string
  env?: NodeJS.ProcessEnv
  nodeExecPath?: string
  platform?: NodeJS.Platform
  execFileImpl?: ExecFileImpl
}

interface Runner {
  kind: 'npm' | 'pnpm'
  command: string
  prefixArgs: string[]
}

function nonBlank(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown
  } catch {
    return undefined
  }
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function safeRealpath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

function isExecutableFile(path: string, platform: NodeJS.Platform): boolean {
  try {
    if (!statSync(path).isFile()) return false
    if (platform !== 'win32') accessSync(path, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Walk upward from a CLI entry looking for the DSH package manifest. */
function findPackageUpFromEntry(entry: string): string | undefined {
  let current: string
  try {
    const real = safeRealpath(entry)
    current = statSync(real).isDirectory() ? real : dirname(real)
  } catch {
    current = dirname(resolve(entry))
  }
  for (let depth = 0; depth < 40; depth += 1) {
    const candidate = join(current, 'package.json')
    const manifest = recordOf(readJson(candidate))
    if (manifest?.name === DSH_PACKAGE) return candidate
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return undefined
}

function readPackageVersion(packageJsonPath: string): string | undefined {
  const manifest = recordOf(readJson(packageJsonPath))
  if (manifest?.name !== DSH_PACKAGE || !isDshVersion(manifest.version)) return undefined
  return manifest.version
}

function findOnPath(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | undefined {
  const rawPath = env.PATH ?? env.Path ?? ''
  const extensions = platform === 'win32'
    ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(part => part !== '')
    : ['']
  for (const dir of rawPath.split(delimiter)) {
    if (dir === '') continue
    for (const extension of extensions) {
      const candidate = join(dir, name + extension)
      if (isExecutableFile(candidate, platform)) return candidate
    }
  }
  return undefined
}

function resolveNpmRunner(env: NodeJS.ProcessEnv, nodeExecPath: string, platform: NodeJS.Platform): Runner | undefined {
  const nodeDir = dirname(nodeExecPath)
  const adjacentCli = [
    nonBlank(env.npm_execpath),
    join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(nodeDir, '..', 'libexec', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ]
  for (const candidate of adjacentCli) {
    if (candidate === undefined) continue
    if (!/npm-cli\.js$/i.test(candidate)) continue
    if (existsSync(candidate)) return { kind: 'npm', command: nodeExecPath, prefixArgs: [candidate] }
  }
  const npmBin = findOnPath('npm', env, platform)
  return npmBin === undefined ? undefined : { kind: 'npm', command: npmBin, prefixArgs: [] }
}

function resolvePnpmRunner(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): Runner | undefined {
  if (platform === 'win32') return undefined
  const pnpmBin = findOnPath('pnpm', env, platform)
  return pnpmBin === undefined ? undefined : { kind: 'pnpm', command: pnpmBin, prefixArgs: [] }
}

interface RootQueryResult {
  root?: string
  error?: string
  /** Set when pnpm's root lookup only succeeded after prepending its global bin dir. */
  pathPrepend?: string
}

function boundedText(text: string, max: number): string {
  const trimmed = text.replace(/\s+/g, ' ').trim()
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`
}

function queryRootOnce(
  runner: Runner,
  run: ExecFileImpl,
  env: NodeJS.ProcessEnv,
): Promise<RootQueryResult> {
  return new Promise((resolvePromise) => {
    try {
      run(runner.command, [...runner.prefixArgs, 'root', '-g'], {
        cwd: homedir(),
        timeout: 5000,
        maxBuffer: 1024 * 1024,
        env,
      }, (error, stdout, stderr) => {
        if (error !== null) {
          resolvePromise({
            error: boundedText(stderr.trim() || stdout.trim() || error.message, 1000) || 'package manager root lookup failed',
          })
          return
        }
        const line = stdout
          .split(/\r?\n/)
          .map(part => part.trim())
          .filter(part => part !== '')
          .pop()
        resolvePromise(line === undefined
          ? { error: 'package manager returned an empty global root' }
          : { root: resolve(line) })
      })
    } catch (error) {
      resolvePromise({ error: boundedText(error instanceof Error ? error.message : String(error), 1000) })
    }
  })
}

/**
 * Query a package manager's global root. pnpm refuses `root -g` while its
 * configured global bin directory is missing from PATH (common on fresh
 * setups); retry once with the directory named by that error prepended.
 */
async function queryGlobalRoot(
  runner: Runner,
  run: ExecFileImpl,
  env: NodeJS.ProcessEnv,
): Promise<RootQueryResult> {
  const first = await queryRootOnce(runner, run, env)
  if (first.root !== undefined || runner.kind !== 'pnpm') return first
  const errorText = first.error ?? ''
  const missing = /global bin directory\s+"([^"]+)"/i.exec(errorText)
  if (missing?.[1] === undefined) return first
  if (!/ERR_PNPM_GLOBAL_BIN_DIR_NOT_IN_PATH|not\s+in\s+PATH/i.test(errorText)) return first
  const previous = env.PATH ?? env.Path ?? ''
  const retryEnv = { ...env, PATH: previous === '' ? missing[1] : `${missing[1]}${delimiter}${previous}` }
  const retry = await queryRootOnce(runner, run, retryEnv)
  return retry.root === undefined ? retry : { ...retry, pathPrepend: missing[1] }
}

function isInsideDirectory(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return rel !== '' && !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)
}

function deriveNpmPrefix(globalRoot: string): string | undefined {
  const normalized = globalRoot.replace(/\\/g, '/').replace(/\/+$/, '')
  if (normalized.endsWith('/lib/node_modules')) {
    return normalized.slice(0, -'/lib/node_modules'.length)
  }
  if (normalized.endsWith('/node_modules')) {
    return normalized.slice(0, -'/node_modules'.length)
  }
  return undefined
}

/**
 * Resolve the DSH launcher installation.
 *
 * @param options - environment facts; tests inject a fake manager runner.
 * @returns the installation, or a reason the automatic upgrade is unavailable.
 */
export async function resolveDshInstallation(options: DshInstallationOptions = {}): Promise<DshInstallationLookup> {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const nodeExecPath = options.nodeExecPath ?? process.execPath
  const run: ExecFileImpl = options.execFileImpl ?? execFile

  // 1. Find the launcher manifest: explicit anchor first, argv entry second.
  const candidates: string[] = []
  const anchor = nonBlank(options.anchorPath)
  if (anchor !== undefined) candidates.push(resolve(anchor))
  const argvEntry = nonBlank(options.argvEntry)
  if (argvEntry !== undefined) {
    const found = findPackageUpFromEntry(argvEntry)
    if (found !== undefined && !candidates.includes(found)) candidates.push(found)
  }
  let sawManifest = false
  let packageJsonPath: string | undefined
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    sawManifest = true
    const manifest = recordOf(readJson(candidate))
    if (manifest?.name !== DSH_PACKAGE) continue
    if (!isDshVersion(manifest.version)) continue
    packageJsonPath = candidate
    break
  }
  if (packageJsonPath === undefined) {
    return sawManifest
      ? { ok: false, reason: 'unreadable_install', message: 'the DSH installation manifest is unreadable or does not name @deepseek-ai/dsh' }
      : { ok: false, reason: 'no_install_anchor', message: 'the host does not expose the DSH installation location' }
  }
  const manifestVersion = readPackageVersion(packageJsonPath)
  if (manifestVersion === undefined) {
    return { ok: false, reason: 'unreadable_install', message: 'the DSH installation manifest has no valid version' }
  }
  const packageDir = dirname(packageJsonPath)
  const packageRealDir = safeRealpath(packageDir)

  // 2. Match that package against the global roots of npm / pnpm.
  const rootErrors: string[] = []
  const npmRunner = resolveNpmRunner(env, nodeExecPath, platform)
  if (npmRunner === undefined) {
    rootErrors.push('npm executable was not found')
  } else {
    const npmQuery = await queryGlobalRoot(npmRunner, run, env)
    if (npmQuery.root === undefined) {
      if (npmQuery.error !== undefined) rootErrors.push(`npm root -g: ${npmQuery.error}`)
    } else {
      const npmRoot = npmQuery.root
      const expectedDir = join(npmRoot, '@deepseek-ai', 'dsh')
      if (safeRealpath(expectedDir) === packageRealDir) {
        let isLink = false
        try {
          isLink = lstatSync(expectedDir).isSymbolicLink()
        } catch {
          isLink = false
        }
        if (isLink) {
          return {
            ok: false,
            reason: 'linked_install',
            current: manifestVersion,
            message: 'the global DSH package is a symbolic link (npm/pnpm link); update the linked checkout manually',
          }
        }
        const expectedManifest = join(expectedDir, 'package.json')
        const version = readPackageVersion(expectedManifest) ?? manifestVersion
        const installPrefix = deriveNpmPrefix(npmRoot)
        return {
          ok: true,
          installation: {
            packageJsonPath: expectedManifest,
            packageRoot: expectedDir,
            version,
            manager: 'npm',
            managerCommand: npmRunner.command,
            managerPrefixArgs: npmRunner.prefixArgs,
            ...(installPrefix === undefined ? {} : { installPrefix }),
            globalRoot: npmRoot,
          },
        }
      }
    }
  }

  const pnpmRunner = resolvePnpmRunner(env, platform)
  if (pnpmRunner !== undefined) {
    const pnpmQuery = await queryGlobalRoot(pnpmRunner, run, env)
    if (pnpmQuery.root === undefined) {
      if (pnpmQuery.error !== undefined) rootErrors.push(`pnpm root -g: ${pnpmQuery.error}`)
    } else {
      const pnpmRoot = pnpmQuery.root
      const expectedDir = join(pnpmRoot, '@deepseek-ai', 'dsh')
      if (safeRealpath(expectedDir) === packageRealDir) {
        // pnpm's normal global layout makes node_modules/<pkg> a symlink into
        // its own .pnpm store. A link pointing outside the pnpm root is a
        // developer link (`pnpm link --global` / link: protocol) and must not
        // be replaced by a published version.
        if (!isInsideDirectory(packageRealDir, safeRealpath(pnpmRoot))) {
          return {
            ok: false,
            reason: 'linked_install',
            current: manifestVersion,
            message: 'the global DSH package is pnpm-linked from outside the global pnpm store; update the linked checkout manually',
          }
        }
        const expectedManifest = join(expectedDir, 'package.json')
        const version = readPackageVersion(expectedManifest) ?? manifestVersion
        return {
          ok: true,
          installation: {
            packageJsonPath: expectedManifest,
            packageRoot: expectedDir,
            version,
            manager: 'pnpm',
            managerCommand: pnpmRunner.command,
            managerPrefixArgs: pnpmRunner.prefixArgs,
            globalRoot: pnpmRoot,
            ...(pnpmQuery.pathPrepend === undefined ? {} : { pathPrepend: pnpmQuery.pathPrepend }),
          },
        }
      }
    }
  }

  const detail = rootErrors.length === 0 ? undefined : boundedText(rootErrors.join('; '), 500)
  return {
    ok: false,
    reason: 'unmanaged_install',
    current: manifestVersion,
    message: detail === undefined
      ? 'the running DSH was not installed under the npm or pnpm global package root'
      : `the running DSH was not installed under the npm or pnpm global package root (${detail})`,
  }
}

/** Timeout for one global package-manager operation (initial install or rollback). */
export const DSH_INSTALL_TIMEOUT_MS = 5 * 60 * 1000

/**
 * Build the exact invocation for installing one DSH version globally.
 * @param installation - the detected global installation.
 * @param version - exact version to install.
 * @param registry - optional registry base that answered the update check.
 * @returns the command and arguments for the detached worker.
 */
export function buildDshInstallInvocation(
  installation: DshInstallation,
  version: string,
  registry?: string,
): DshUpgradeInvocation {
  if (!isDshVersion(version)) throw new Error('invalid DSH version')
  const args = [...installation.managerPrefixArgs]
  if (installation.manager === 'npm') {
    args.push('install', '-g', `${DSH_PACKAGE}@${version}`)
    if (installation.installPrefix !== undefined) args.push(`--prefix=${installation.installPrefix}`)
    args.push('--no-audit', '--no-fund')
  } else {
    args.push('add', '-g', `${DSH_PACKAGE}@${version}`)
  }
  if (registry !== undefined && registry !== '') {
    const safe = safeRegistryBase(registry)
    if (safe === undefined) throw new Error('invalid registry URL')
    args.push(`--registry=${safe}`)
  }
  return {
    command: installation.managerCommand,
    args,
    timeoutMs: DSH_INSTALL_TIMEOUT_MS,
    ...(installation.pathPrepend === undefined ? {} : { pathPrepend: installation.pathPrepend }),
  }
}
