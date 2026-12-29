/**
 * This package's own manifest metadata, served to the settings tab's "about"
 * card.
 *
 * The values are read from the `package.json` sitting next to the running
 * module — `lib/plugin-manifest.js` (imported by `lib/auth.js`) resolves
 * `../package.json`, and the tests importing `src/…` land on the same file —
 * which is the manifest npm installed and is running. The browser half asks
 * for them over HTTP (`/api/auth/about`) instead of carrying build-time copies,
 * so the card reports the version this server actually runs even when a
 * browser holds a cached client bundle.
 */
/** What the about card may show; a field is absent when the manifest lacks it. */
export interface PluginManifest {
    /** `package.json` `version`, e.g. `0.1.16`. */
    version?: string;
    /** Browsable http(s) URL folded from `repository.url`. */
    repository?: string;
}
export interface PluginDshCompatibility {
    /** Effective DSH ranges when the manifest is readable and declares a constraint. */
    ranges?: string[];
    /** Set when this plugin's own manifest cannot supply a compatibility range. */
    error?: string;
}
/**
 * Extract a manifest's effective DSH compatibility ranges using the host
 * loader's rule: own `engines.dsh` decides alone (non-string/blank rejects all
 * versions), otherwise every `@deepseek-ai/dsh*` peer range. Returns undefined
 * when no constraint is declared.
 */
export declare function extractManifestDshRanges(manifest: unknown): string[] | undefined;
/**
 * Parse the manifest's effective DSH compatibility constraint exactly like the
 * host loader decides it: `engines.dsh` alone when present (a non-string or
 * blank value rejects every version), otherwise every `@deepseek-ai/dsh` /
 * `@deepseek-ai/dsh-*` peer range.
 *
 * Unlike the loader, this plugin's upgrade gate treats a manifest that cannot
 * name the package or declares no DSH constraint as an error instead of
 * "accept every host". The upgrade channel must fail closed when its only
 * compatibility boundary is unreadable.
 * @param text - the raw `package.json` text.
 * @returns ranges, or a reason the manifest cannot bound upgrades.
 */
export declare function parsePluginDshCompatibility(text: string): PluginDshCompatibility;
/**
 * Resolve the running DSH host version for the about/health endpoint:
 * `profileContext.runtimeVersion` when the launcher provides it (0.4+), else
 * the launcher manifest referenced by `profileContext.installAnchor` (0.3).
 */
export declare function readHostVersion(options: {
    runtimeVersion?: unknown;
    installAnchorPath?: string;
}): string | undefined;
/**
 * Best-effort range reader for callers that only need the array (tests and
 * diagnostics). The upgrade gate uses `readPluginDshCompatibility()` so an
 * unreadable manifest blocks instead of silently removing the gate.
 */
export declare function parsePluginDshRanges(text: string): string[] | undefined;
/** Read this package's DSH compatibility verdict from its manifest. */
export declare function readPluginDshCompatibility(): PluginDshCompatibility;
/** Read this package's DSH compatibility ranges from its manifest; never throws. */
export declare function readPluginDshRanges(): string[] | undefined;
/**
 * Read this package's manifest.
 *
 * Never throws: an unreadable or partial install leaves the card with nothing
 * to show, which beats taking the auth layer down over a display detail.
 * @returns the version and repository link, each omitted when unusable.
 */
export declare function readPluginManifest(): PluginManifest;
/**
 * Parse a manifest payload into the two fields the about card can show.
 * @param text - the raw `package.json` text.
 * @returns the version and repository link, each omitted when unusable.
 */
export declare function parsePluginManifest(text: string): PluginManifest;
/**
 * Fold a manifest `repository` value into a browsable http(s) link.
 *
 * npm accepts a family of spellings for the same repository (`git+https://…`,
 * `git@host:owner/repo`, `ssh://…`, `github:owner/repo`) and both an object
 * form and a string shorthand. The card links the value, so it has to be an
 * http(s) URL; anything that cannot be folded stays undefined rather than
 * rendering a link that goes nowhere. An ssh spelling that names a port stays
 * undefined too: the port belongs to git's transport, not to the browsable
 * repository.
 * @param repository - the manifest's `repository` value, of any supported shape.
 * @returns the http(s) form, or undefined when it cannot be folded.
 */
export declare function repositoryHref(repository: unknown): string | undefined;
