/**
 * Built-in update channel for dsh-web-startup-auth.
 *
 * The plugin never downloads a package or restarts itself. It asks the harness
 * plugin manager what is installed, asks an npm registry what is published,
 * and hands the exact stable version to an injected profile installer (which
 * runs `pnpm add` in the profile directory). Release notes are the one read
 * that does not go through the harness: they come from the GitHub Releases API.
 * Every method reports a state instead of throwing; version syntax is
 * validated at the HTTP route boundary (`plugin-update-routes.ts`).
 *
 * Why not the harness `updateBundle`: it removes the live bundle before
 * reinstalling under HMR. Because this plugin OWNS the wildcard `--host`
 * startup entry, removing it makes stock startup reject `0.0.0.0`/`::` and
 * terminate the running process mid-upgrade, leaving the profile half
 * uninstalled. `pnpm add` updates the profile's dependency without unloading
 * the live plugin; the new version takes effect at the next `dsh web` restart.
 */

/** The npm package this plugin is published as, and the bundle name to look for. */
export const UPDATE_PACKAGE = 'dsh-web-startup-auth'

/** 本插件发布所在的 GitHub 仓库（发布说明只从这里读） */
export const PLUGIN_REPO = 'GDWhisper/dsh-web-startup-auth'

/** 某个版本的 GitHub 发布页；GitHub 不答时也能拼出来 */
export function pluginReleaseUrl(version: string): string {
  return `https://github.com/${PLUGIN_REPO}/releases/tag/v${version}`
}

/** Only stable releases are offered for install. */
export const STABLE_SEMVER = /^\d+\.\d+\.\d+$/

/** One npm / GitHub request must answer within this window before the next is tried. */
const REQUEST_TIMEOUT_MS = 8_000
/** A successful packument answer is reused for this long (per registry base). */
const CACHE_TTL_MS = 10 * 60 * 1000
/** A release-notes body is reused for this long; it cannot change for a version. */
const NOTES_TTL_MS = 10 * 60 * 1000
/** An answer that only knows the release page is retried sooner than a real body. */
const NOTES_FAILURE_TTL_MS = 60 * 1000
/** Upper bound on one release body (GitHub allows far more than a card can scroll). */
const NOTES_MAX_CHARS = 20_000
/** GitHub's public API for one tag; the release body lives there. */
const GITHUB_API = 'https://api.github.com'
/** npm's public registry; the only base a private `resolved` may be widened to. */
export const NPM_PUBLIC_REGISTRY = 'https://registry.npmjs.org'
/** A version spec that resolves through a registry (as opposed to a link/tarball/git). */
const REGISTRY_VERSION_SPEC = /^(?:[\^~]|>=|<=|>|<|=)?\s*v?\d+(?:\.(?:\d+|[xX*])){0,2}(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
/** Dist-tags that name a published release line rather than a local path. */
const REGISTRY_TAGS = new Set(['latest', 'next', 'beta', 'alpha', 'rc', 'stable'])

/** Where the plugin's own update check stands. */
export type PluginUpdateStatus =
  | 'unsupported' | 'not-installed' | 'source-install' | 'managed'
  | 'current' | 'available' | 'applying' | 'busy'
  | 'applied' | 'restart-required' | 'failed'

/** One update-check answer, shared by check and apply. */
export interface PluginUpdateState {
  status: PluginUpdateStatus
  /** 运行中（内存里）的插件版本 */
  current: string
  /** 磁盘上装着的版本（listBundles().version），可读时才有 */
  installed?: string
  /** registry 链上最新的稳定版 */
  latest?: string
  /** latest 的 npm 发布时间 ISO */
  publishedAt?: string
  /** 实际按顺序问过的 registry */
  registries?: string[]
  /** 失败/额外说明（英文技术信息，UI 自己负责本地化） */
  message?: string
}

/** 某个版本的发布说明（`plugin/release-notes`）。 */
export interface PluginReleaseNotes {
  version: string
  /** 发布页 URL，永远有（GitHub 没答也能拼出来） */
  url: string
  /** 原始发布正文；浏览器负责选语言 */
  body?: string
  /** 正文来源；none 表示只知道发布页 */
  source: 'github' | 'none'
  /** 正文超长被截断，UI 自己翻提示 */
  truncated?: boolean
  /** 取不到正文的技术原因（英文），UI 只翻通用话 */
  message?: string
}

/** Structural view of one row from the harness plugin manager's `listBundles()`. */
export interface UpdateBundleInfo {
  name: string; installed: boolean; removable?: boolean; enabled?: boolean
  version?: string; source?: string; readOnlyReason?: string
  error?: { code?: string; message?: string; diagnostic?: string }
}

/** Structural view of `pluginManager.registries()`. */
export interface UpdateRegistryPlan {
  registry?: string | null; fallbackRegistries?: readonly string[]; resolved?: string | null
}

/** Outcome of one exact-version profile install (`pnpm add`). */
export interface UpdateInstallResult {
  version?: string
  error?: string
}

/** The plugin-manager face this service needs. Every member is probed, never assumed. */
export interface UpdateManagerLike {
  listBundles?(): Promise<readonly UpdateBundleInfo[]>
  registries?(): Promise<UpdateRegistryPlan>
}

/**
 * The shared eligibility verdict. `ok` carries the disk version (when the host
 * reports one); the failure arm is already a full state, so check/apply can
 * return it verbatim.
 */
export type BundleEligibility =
  | { ok: true; installed?: string }
  | { ok: false; state: PluginUpdateState }

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (typeof error === 'object' && error !== null) {
    const message = (error as Record<string, unknown>).message
    if (typeof message === 'string') return message
  }
  return String(error)
}

/**
 * The host's ChangeResult carries the human-readable cause in `diagnostic`
 * (a `message` field is not always populated). Prefer it, then `message`, and
 * keep the code prefix because the UI shows this verbatim.
 */
function describeFieldError(error: { code?: string; message?: string; diagnostic?: string }): string {
  const text = [error.diagnostic, error.message]
    .find((part): part is string => typeof part === 'string' && part !== '')
  const parts = [error.code, text]
    .filter((part): part is string => typeof part === 'string' && part !== '')
  return parts.length > 0 ? parts.join(': ') : 'the host reported a bundle error'
}

/** The version-spec half of a registry source: a range, wildcard, or dist-tag. */
function isRegistryRange(value: string): boolean {
  if (value === '') return false
  const lowered = value.toLowerCase()
  if (lowered === '*' || lowered === 'x') return true
  if (REGISTRY_TAGS.has(lowered)) return true
  return REGISTRY_VERSION_SPEC.test(value)
}

/**
 * Whether a `listBundles().source` value names a registry-resolvable version
 * spec — the only install shape this updater may replace. The harness records
 * a registry dependency as `<package>@<spec>`, so the spec half after the last
 * `@` is what gets judged. The test is positive on purpose: link/file/git/
 * workspace/URL/tarball/relative forms all carry a `:` / `/` / `\` or start
 * with `.`, so they fall out without an ever-growing blacklist.
 */
export function isRegistrySpec(source: string): boolean {
  const value = typeof source === 'string' ? source.trim() : ''
  if (value === '') return false
  if (value.startsWith('.')) return false
  if (value.includes(':') || value.includes('/') || value.includes('\\')) return false
  const at = value.lastIndexOf('@')
  if (at === -1) return isRegistryRange(value)
  const name = value.slice(0, at)
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) return false
  return isRegistryRange(value.slice(at + 1))
}

/**
 * Compare two semver strings (build metadata ignored, prerelease precedence per
 * semver §11). Malformed segments count as `0`, so the function never throws on
 * a value read off a registry.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (raw: string): { core: number[]; pre?: string[] } => {
    let value = raw.trim()
    if (value.startsWith('v') || value.startsWith('V')) value = value.slice(1)
    const plus = value.indexOf('+')
    if (plus >= 0) value = value.slice(0, plus)
    const dash = value.indexOf('-')
    const corePart = dash >= 0 ? value.slice(0, dash) : value
    const prePart = dash >= 0 ? value.slice(dash + 1) : undefined
    const core = corePart.split('.').map(segment => {
      const parsed = Number.parseInt(segment, 10)
      return Number.isFinite(parsed) ? parsed : 0
    })
    return { core, pre: prePart === undefined || prePart === '' ? undefined : prePart.split('.') }
  }
  const left = parse(a)
  const right = parse(b)
  const length = Math.max(left.core.length, right.core.length, 3)
  for (let i = 0; i < length; i += 1) {
    const l = left.core[i] ?? 0
    const r = right.core[i] ?? 0
    if (l !== r) return l < r ? -1 : 1
  }
  if (left.pre === undefined && right.pre === undefined) return 0
  if (left.pre === undefined) return 1
  if (right.pre === undefined) return -1
  const preLength = Math.max(left.pre.length, right.pre.length)
  for (let i = 0; i < preLength; i += 1) {
    const l = left.pre[i]
    const r = right.pre[i]
    if (l === undefined) return -1
    if (r === undefined) return 1
    const lNumeric = /^\d+$/.test(l)
    const rNumeric = /^\d+$/.test(r)
    if (lNumeric && rNumeric) {
      const lNum = Number(l)
      const rNum = Number(r)
      if (lNum !== rNum) return lNum < rNum ? -1 : 1
      continue
    }
    if (lNumeric !== rNumeric) return lNumeric ? -1 : 1
    if (l !== r) return l < r ? -1 : 1
  }
  return 0
}

/** An http(s) registry base without embedded credentials, or `undefined`. */
export function safeRegistryBase(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(trimmed)) return undefined
  // Credentials in the URL cannot be replayed here: a bare GET would need the
  // `.npmrc` auth the host keeps to itself, so such a base is never queried.
  if (/^https?:\/\/[^/]*@/i.test(trimmed)) return undefined
  return trimmed
}

/**
 * Turn the manager's registry plan into the ordered list this service will
 * actually query, following the host's privacy rule: a *private* `resolved`
 * registry must not be widened with the shared fallback chain.
 */
export function registryPlan(plan: UpdateRegistryPlan): string[] {
  const normalize = safeRegistryBase
  const fallbacks: string[] = []
  for (const fallback of plan.fallbackRegistries ?? []) {
    const normalized = normalize(fallback)
    if (normalized !== undefined && !fallbacks.includes(normalized)) fallbacks.push(normalized)
  }
  const resolved = normalize(plan.resolved)
  const configured = normalize(plan.registry)
  const shared = resolved !== undefined
    && (resolved.toLowerCase() === NPM_PUBLIC_REGISTRY || fallbacks.includes(resolved))
  const out: string[] = []
  const add = (value: string | undefined): void => {
    if (value === undefined || out.includes(value)) return
    out.push(value)
  }
  if (configured !== undefined) {
    add(configured)
    if (shared) add(resolved)
    for (const fallback of fallbacks) add(fallback)
  } else if (resolved !== undefined) {
    add(resolved)
    if (shared) for (const fallback of fallbacks) add(fallback)
  }
  return out
}

/**
 * Pick the version an update should offer. `dist-tags.latest` leads when it is
 * a stable release newer than `current` (that is the line npm itself blesses).
 * Otherwise the highest stable, non-deprecated published version wins.
 */
export function pickUpdateTarget(packument: unknown, current: string): { version?: string; publishedAt?: string } {
  const row = typeof packument === 'object' && packument !== null ? packument as Record<string, unknown> : {}
  const time = typeof row.time === 'object' && row.time !== null ? row.time as Record<string, unknown> : {}
  const publishedAt = (version: string): string | undefined => {
    const value = time[version]
    return typeof value === 'string' ? value : undefined
  }
  const tags = typeof row['dist-tags'] === 'object' && row['dist-tags'] !== null
    ? row['dist-tags'] as Record<string, unknown>
    : undefined
  const versions = typeof row.versions === 'object' && row.versions !== null
    ? row.versions as Record<string, unknown>
    : undefined
  // A string `deprecated` is npm's tombstone; never offer that release.
  const deprecated = (version: string): boolean => {
    const meta = versions?.[version]
    return typeof meta === 'object' && meta !== null
      && typeof (meta as Record<string, unknown>).deprecated === 'string'
  }
  const latest = typeof tags?.latest === 'string' && STABLE_SEMVER.test(tags.latest) && !deprecated(tags.latest)
    ? tags.latest
    : undefined
  if (latest !== undefined && compareVersions(latest, current) > 0) {
    return { version: latest, publishedAt: publishedAt(latest) }
  }
  let best: string | undefined
  for (const [version, meta] of Object.entries(versions ?? {})) {
    if (!STABLE_SEMVER.test(version)) continue
    if (typeof meta === 'object' && meta !== null && typeof (meta as Record<string, unknown>).deprecated === 'string') continue
    if (best === undefined || compareVersions(version, best) > 0) best = version
  }
  if (best !== undefined && compareVersions(best, current) > 0) {
    return { version: best, publishedAt: publishedAt(best) }
  }
  if (latest !== undefined) return { version: latest, publishedAt: publishedAt(latest) }
  return {}
}

/** Pure eligibility matrix, shared by check and apply. */
export function bundleEligibility(
  bundles: readonly UpdateBundleInfo[] | undefined,
  currentVersion: string,
): BundleEligibility {
  if (bundles === undefined) {
    return {
      ok: false,
      state: {
        status: 'unsupported',
        current: currentVersion,
        message: 'host does not expose the plugin manager',
      },
    }
  }
  const bundle = bundles.find(entry => entry.name === UPDATE_PACKAGE)
  if (bundle === undefined || bundle.installed !== true) {
    return { ok: false, state: { status: 'not-installed', current: currentVersion } }
  }
  const source = typeof bundle.source === 'string' ? bundle.source.trim() : ''
  if (source === '') {
    return {
      ok: false,
      state: {
        status: 'unsupported',
        current: currentVersion,
        message: 'the host does not report where this plugin was installed from',
      },
    }
  }
  if (!isRegistrySpec(source)) {
    // link: / file: / git+ / git@ / github: / workspace: / https tarball /
    // relative path — the disk payload is not what the registry publishes.
    return { ok: false, state: { status: 'source-install', current: currentVersion } }
  }
  if (bundle.removable === false) {
    return {
      ok: false,
      state: {
        status: 'managed',
        current: currentVersion,
        message: 'the host marks this bundle as not removable',
      },
    }
  }
  const readOnlyReason = typeof bundle.readOnlyReason === 'string' ? bundle.readOnlyReason.trim() : ''
  if (readOnlyReason !== '') {
    return {
      ok: false, state: { status: 'managed', current: currentVersion, message: readOnlyReason },
    }
  }
  if (bundle.error !== undefined) {
    return {
      ok: false,
      state: { status: 'failed', current: currentVersion, message: describeFieldError(bundle.error) },
    }
  }
  const diskVersion = typeof bundle.version === 'string' && bundle.version.trim() !== ''
    ? bundle.version.trim()
    : undefined
  if (diskVersion !== undefined && compareVersions(diskVersion, currentVersion) !== 0) {
    return {
      ok: false,
      state: { status: 'restart-required', current: currentVersion, installed: diskVersion },
    }
  }
  return { ok: true, ...(diskVersion === undefined ? {} : { installed: diskVersion }) }
}

/** A registry URL fit for a message: credentials stripped, no trailing slash. */
function displayRegistry(base: string): string {
  try {
    const url = new URL(base)
    url.username = ''
    url.password = ''
    return url.toString().replace(/\/+$/, '')
  } catch {
    return base.replace(/\/\/[^/@]*@/, '//')
  }
}

/** Normalize + bound one release body (CRLF → LF, trimmed, marked when cut). */
function boundNotesBody(text: string): Pick<PluginReleaseNotes, 'body' | 'truncated'> {
  const normalized = text.replace(/\r\n/g, '\n').trim()
  if (normalized.length <= NOTES_MAX_CHARS) return { body: normalized }
  // Never cut a surrogate pair in half: a lone high surrogate renders as U+FFFD.
  const end = /[\uD800-\uDBFF]$/.test(normalized.slice(0, NOTES_MAX_CHARS))
    ? NOTES_MAX_CHARS - 1
    : NOTES_MAX_CHARS
  return { body: normalized.slice(0, end), truncated: true }
}

export interface UpdateServiceOptions {
  resolveManager(): UpdateManagerLike | undefined
  currentVersion: string
  /** Install one exact version into the profile; injected by the node half. */
  installExactVersion(version: string, registry?: string): Promise<UpdateInstallResult>
  fetchImpl?: typeof fetch
  now?: () => number
  /**
   * Optional external operation lock (a DSH host upgrade). When held, apply
   * answers `busy` instead of stacking a profile install during the host
   * replacement.
   */
  isBlocked?: () => boolean
}

/**
 * Update checks and installs, memoized per registry base.
 *
 * Caching exists because the settings page polls: a 10-minute window keeps the
 * check honest without turning every mount into a registry round trip. Apply
 * clears the cache so the next check sees the freshly installed version.
 */
export class UpdateService {
  private readonly resolveManager: () => UpdateManagerLike | undefined
  readonly currentVersion: string
  private readonly installExactVersion: (version: string, registry?: string) => Promise<UpdateInstallResult>
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly isBlocked?: () => boolean
  private readonly cache = new Map<string, { at: number; target: { version?: string; publishedAt?: string } }>()
  /** Release notes per VERSION, kept apart from the registry cache. */
  private readonly notes = new Map<string, { at: number; notes: PluginReleaseNotes }>()
  private applying = false
  /** Registry that answered the last `available` check, passed through to apply. */
  private lastTarget?: { version: string; registry: string }

  constructor(options: UpdateServiceOptions) {
    this.resolveManager = options.resolveManager
    this.currentVersion = options.currentVersion
    this.installExactVersion = options.installExactVersion
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? Date.now
    this.isBlocked = options.isBlocked
  }

  /** True from the start of a profile install until it settles. */
  isApplying(): boolean {
    return this.applying
  }

  /** The manager surface plus the disk-version verdict, or a ready-to-return failure state. */
  private async eligibility(): Promise<BundleEligibility> {
    const manager = this.resolveManager()
    if (manager === undefined
      || typeof manager.listBundles !== 'function'
      || typeof manager.registries !== 'function') {
      return bundleEligibility(undefined, this.currentVersion)
    }
    try {
      return bundleEligibility(await manager.listBundles(), this.currentVersion)
    } catch (error) {
      return { ok: false, state: { status: 'failed', current: this.currentVersion, message: messageOf(error) } }
    }
  }

  /**
   * Why UpdateService cannot upgrade this plugin from a registry (e.g.
   * 'source-install' for link:/file: installs), or undefined when online
   * upgrade is supported. Reuses the exact eligibility verdict of check().
   */
  async onlineIneligibilityStatus(): Promise<string | undefined> {
    const eligibility = await this.eligibility()
    return eligibility.ok ? undefined : eligibility.state.status
  }

  private async fetchTarget(base: string): Promise<{ version?: string; publishedAt?: string }> {
    const response = await this.fetchImpl(`${base}/${UPDATE_PACKAGE}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`registry ${base} answered ${String(response.status)}`)
    return pickUpdateTarget(await response.json() as unknown, this.currentVersion)
  }

  /** One registry's packument, via the 10-minute cache. Throws when unreachable. */
  private async targetFor(base: string): Promise<{ version?: string; publishedAt?: string }> {
    const cached = this.cache.get(base)
    if (cached !== undefined && this.now() - cached.at < CACHE_TTL_MS) return cached.target
    const target = await this.fetchTarget(base)
    this.cache.set(base, { at: this.now(), target })
    return target
  }

  /**
   * Ask the manager's registry chain what is published; never installs.
   * `busy` is deliberately not checked: reading a registry costs no install
   * work, and the settings card can still say what is out there.
   */
  async check(): Promise<PluginUpdateState> {
    const current = this.currentVersion
    // An install must never lose the registry pinned by its preceding check.
    if (this.applying) return { status: 'applying', current }
    this.lastTarget = undefined
    const eligible = await this.eligibility()
    if (!eligible.ok) return eligible.state
    const installed = eligible.installed === undefined ? {} : { installed: eligible.installed }
    const manager = this.resolveManager()
    let plan: UpdateRegistryPlan
    try {
      plan = (await manager?.registries?.()) ?? {}
    } catch (error) {
      return { status: 'failed', current, message: messageOf(error), ...installed }
    }
    const bases = registryPlan(plan)
    const tried: string[] = []
    let best: { version: string; publishedAt?: string } | undefined
    let reached = 0
    for (const base of bases) {
      tried.push(base)
      let target: { version?: string; publishedAt?: string }
      try {
        target = await this.targetFor(base)
      } catch {
        // Unreachable registry: the next one in the chain gets its turn.
        continue
      }
      reached += 1
      const latest = target.version
      if (latest === undefined) continue
      if (best === undefined || compareVersions(latest, best.version) > 0) {
        best = { version: latest, ...(target.publishedAt === undefined ? {} : { publishedAt: target.publishedAt }) }
      }
      if (compareVersions(latest, current) > 0) {
        if (this.applying) return { status: 'applying', current }
        this.lastTarget = { version: latest, registry: base }
        return {
          status: 'available',
          current,
          latest,
          ...(target.publishedAt === undefined ? {} : { publishedAt: target.publishedAt }),
          registries: tried.map(displayRegistry),
          ...installed,
        }
      }
    }
    // An install may have started while the registry walk was in flight; a late
    // `available` must never reach the client after that.
    if (this.applying) return { status: 'applying', current }
    if (reached === 0) {
      return {
        status: 'failed',
        current,
        message: tried.length === 0
          ? 'no npm registry is configured'
          : `could not reach an npm registry (tried ${tried.map(displayRegistry).join(', ')})`,
        ...(tried.length === 0 ? {} : { registries: tried.map(displayRegistry) }),
        ...installed,
      }
    }
    return {
      status: 'current',
      current,
      ...(best === undefined
        ? {}
        : { latest: best.version, ...(best.publishedAt === undefined ? {} : { publishedAt: best.publishedAt }) }),
      registries: tried.map(displayRegistry),
      ...installed,
    }
  }

  /**
   * Install one exact stable version into the profile and ask for a restart.
   *
   * Re-entry while an install is running answers `applying` instead of
   * stacking a second pnpm operation. The install never unloads the live
   * plugin, so `restart-required` is the only success state: the running
   * process still holds the old code until `dsh web` restarts.
   */
  async apply(version: string): Promise<PluginUpdateState> {
    const current = this.currentVersion
    if (!STABLE_SEMVER.test(version) || compareVersions(version, current) <= 0) {
      return {
        status: 'failed',
        current,
        message: 'the requested version is not a stable version newer than the running plugin',
      }
    }
    if (this.applying) return { status: 'applying', current }
    if (this.isBlocked?.() === true) return { status: 'busy', current }
    this.applying = true
    try {
      const eligible = await this.eligibility()
      if (!eligible.ok) return eligible.state
      const installed = eligible.installed === undefined ? {} : { installed: eligible.installed }
      const registry = this.lastTarget?.version === version ? this.lastTarget.registry : undefined
      let result: UpdateInstallResult
      try {
        result = await this.installExactVersion(version, registry)
      } catch (error) {
        return { status: 'failed', current, ...installed, message: messageOf(error) }
      }
      if (result.error !== undefined) {
        return { status: 'failed', current, ...installed, message: result.error }
      }
      this.cache.clear()
      this.lastTarget = undefined
      return { status: 'restart-required', current, installed: result.version ?? version }
    } finally {
      this.applying = false
    }
  }

  /**
   * Release notes for one exact stable version. NEVER throws: a missing body
   * is a fact about GitHub, not a failure of the settings page, so the answer
   * always carries the release page and says where the body came from.
   *
   * `refresh` is the card's retry: it skips the cache READ so the request
   * really reaches GitHub; the fresh answer is still cached.
   */
  async releaseNotes(version: string, refresh = false): Promise<PluginReleaseNotes> {
    if (!refresh) {
      const cached = this.notes.get(version)
      if (cached !== undefined) {
        const ttl = cached.notes.source === 'none' ? NOTES_FAILURE_TTL_MS : NOTES_TTL_MS
        if (this.now() - cached.at < ttl) return cached.notes
      }
    }
    const url = pluginReleaseUrl(version)
    try {
      const response = await this.fetchImpl(`${GITHUB_API}/repos/${PLUGIN_REPO}/releases/tags/v${version}`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': UPDATE_PACKAGE },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`github answered ${String(response.status)}`)
      const row = await response.json() as unknown
      const record = typeof row === 'object' && row !== null ? row as Record<string, unknown> : {}
      const body = typeof record.body === 'string' ? record.body : ''
      if (body.trim() === '') throw new Error('github returned no release body')
      const htmlUrl = typeof record.html_url === 'string' && /^https:\/\//i.test(record.html_url)
        ? record.html_url
        : url
      const notes: PluginReleaseNotes = { version, url: htmlUrl, ...boundNotesBody(body), source: 'github' }
      this.notes.set(version, { at: this.now(), notes })
      return notes
    } catch (error) {
      const notes: PluginReleaseNotes = { version, url, source: 'none', message: `github: ${messageOf(error)}` }
      this.notes.set(version, { at: this.now(), notes })
      return notes
    }
  }
}
