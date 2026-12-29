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
export declare const UPDATE_PACKAGE = "dsh-web-startup-auth";
/** 本插件发布所在的 GitHub 仓库（发布说明只从这里读） */
export declare const PLUGIN_REPO = "GDWhisper/dsh-web-startup-auth";
/** 某个版本的 GitHub 发布页；GitHub 不答时也能拼出来 */
export declare function pluginReleaseUrl(version: string): string;
/** Only stable releases are offered for install. */
export declare const STABLE_SEMVER: RegExp;
/** npm's public registry; the only base a private `resolved` may be widened to. */
export declare const NPM_PUBLIC_REGISTRY = "https://registry.npmjs.org";
/** Where the plugin's own update check stands. */
export type PluginUpdateStatus = 'unsupported' | 'not-installed' | 'source-install' | 'managed' | 'current' | 'available' | 'applying' | 'busy' | 'applied' | 'restart-required' | 'failed';
/** One update-check answer, shared by check and apply. */
export interface PluginUpdateState {
    status: PluginUpdateStatus;
    /** 运行中（内存里）的插件版本 */
    current: string;
    /** 磁盘上装着的版本（listBundles().version），可读时才有 */
    installed?: string;
    /** registry 链上最新的稳定版 */
    latest?: string;
    /** latest 的 npm 发布时间 ISO */
    publishedAt?: string;
    /** 实际按顺序问过的 registry */
    registries?: string[];
    /** 失败/额外说明（英文技术信息，UI 自己负责本地化） */
    message?: string;
}
/** 某个版本的发布说明（`plugin/release-notes`）。 */
export interface PluginReleaseNotes {
    version: string;
    /** 发布页 URL，永远有（GitHub 没答也能拼出来） */
    url: string;
    /** 原始发布正文；浏览器负责选语言 */
    body?: string;
    /** 正文来源；none 表示只知道发布页 */
    source: 'github' | 'none';
    /** 正文超长被截断，UI 自己翻提示 */
    truncated?: boolean;
    /** 取不到正文的技术原因（英文），UI 只翻通用话 */
    message?: string;
}
/** Structural view of one row from the harness plugin manager's `listBundles()`. */
export interface UpdateBundleInfo {
    name: string;
    installed: boolean;
    removable?: boolean;
    enabled?: boolean;
    version?: string;
    source?: string;
    readOnlyReason?: string;
    error?: {
        code?: string;
        message?: string;
        diagnostic?: string;
    };
}
/** Structural view of `pluginManager.registries()`. */
export interface UpdateRegistryPlan {
    registry?: string | null;
    fallbackRegistries?: readonly string[];
    resolved?: string | null;
}
/** Outcome of one exact-version profile install (`pnpm add`). */
export interface UpdateInstallResult {
    version?: string;
    error?: string;
}
/** The plugin-manager face this service needs. Every member is probed, never assumed. */
export interface UpdateManagerLike {
    listBundles?(): Promise<readonly UpdateBundleInfo[]>;
    registries?(): Promise<UpdateRegistryPlan>;
}
/**
 * The shared eligibility verdict. `ok` carries the disk version (when the host
 * reports one); the failure arm is already a full state, so check/apply can
 * return it verbatim.
 */
export type BundleEligibility = {
    ok: true;
    installed?: string;
} | {
    ok: false;
    state: PluginUpdateState;
};
/**
 * Whether a `listBundles().source` value names a registry-resolvable version
 * spec — the only install shape this updater may replace. The harness records
 * a registry dependency as `<package>@<spec>`, so the spec half after the last
 * `@` is what gets judged. The test is positive on purpose: link/file/git/
 * workspace/URL/tarball/relative forms all carry a `:` / `/` / `\` or start
 * with `.`, so they fall out without an ever-growing blacklist.
 */
export declare function isRegistrySpec(source: string): boolean;
/**
 * Compare two semver strings (build metadata ignored, prerelease precedence per
 * semver §11). Malformed segments count as `0`, so the function never throws on
 * a value read off a registry.
 */
export declare function compareVersions(a: string, b: string): number;
/** An http(s) registry base without embedded credentials, or `undefined`. */
export declare function safeRegistryBase(value: unknown): string | undefined;
/**
 * Turn the manager's registry plan into the ordered list this service will
 * actually query, following the host's privacy rule: a *private* `resolved`
 * registry must not be widened with the shared fallback chain.
 */
export declare function registryPlan(plan: UpdateRegistryPlan): string[];
/**
 * Pick the version an update should offer. `dist-tags.latest` leads when it is
 * a stable release newer than `current` (that is the line npm itself blesses).
 * Otherwise the highest stable, non-deprecated published version wins.
 */
export declare function pickUpdateTarget(packument: unknown, current: string): {
    version?: string;
    publishedAt?: string;
};
/** Pure eligibility matrix, shared by check and apply. */
export declare function bundleEligibility(bundles: readonly UpdateBundleInfo[] | undefined, currentVersion: string): BundleEligibility;
export interface UpdateServiceOptions {
    resolveManager(): UpdateManagerLike | undefined;
    currentVersion: string;
    /** Install one exact version into the profile; injected by the node half. */
    installExactVersion(version: string, registry?: string): Promise<UpdateInstallResult>;
    fetchImpl?: typeof fetch;
    now?: () => number;
    /**
     * Optional external operation lock (a DSH host upgrade). When held, apply
     * answers `busy` instead of stacking a profile install during the host
     * replacement.
     */
    isBlocked?: () => boolean;
}
/**
 * Update checks and installs, memoized per registry base.
 *
 * Caching exists because the settings page polls: a 10-minute window keeps the
 * check honest without turning every mount into a registry round trip. Apply
 * clears the cache so the next check sees the freshly installed version.
 */
export declare class UpdateService {
    private readonly resolveManager;
    readonly currentVersion: string;
    private readonly installExactVersion;
    private readonly fetchImpl;
    private readonly now;
    private readonly isBlocked?;
    private readonly cache;
    /** Release notes per VERSION, kept apart from the registry cache. */
    private readonly notes;
    private applying;
    /** Registry that answered the last `available` check, passed through to apply. */
    private lastTarget?;
    constructor(options: UpdateServiceOptions);
    /** True from the start of a profile install until it settles. */
    isApplying(): boolean;
    /** The manager surface plus the disk-version verdict, or a ready-to-return failure state. */
    private eligibility;
    /**
     * Why UpdateService cannot upgrade this plugin from a registry (e.g.
     * 'source-install' for link:/file: installs), or undefined when online
     * upgrade is supported. Reuses the exact eligibility verdict of check().
     */
    onlineIneligibilityStatus(): Promise<string | undefined>;
    private fetchTarget;
    /** One registry's packument, via the 10-minute cache. Throws when unreachable. */
    private targetFor;
    /**
     * Ask the manager's registry chain what is published; never installs.
     * `busy` is deliberately not checked: reading a registry costs no install
     * work, and the settings card can still say what is out there.
     */
    check(): Promise<PluginUpdateState>;
    /**
     * Install one exact stable version into the profile and ask for a restart.
     *
     * Re-entry while an install is running answers `applying` instead of
     * stacking a second pnpm operation. The install never unloads the live
     * plugin, so `restart-required` is the only success state: the running
     * process still holds the old code until `dsh web` restarts.
     */
    apply(version: string): Promise<PluginUpdateState>;
    /**
     * Release notes for one exact stable version. NEVER throws: a missing body
     * is a fact about GitHub, not a failure of the settings page, so the answer
     * always carries the release page and says where the body came from.
     *
     * `refresh` is the card's retry: it skips the cache READ so the request
     * really reaches GitHub; the fresh answer is still cached.
     */
    releaseNotes(version: string, refresh?: boolean): Promise<PluginReleaseNotes>;
}
