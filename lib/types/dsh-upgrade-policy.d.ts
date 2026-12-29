/**
 * Pure version policy for the DSH host upgrade channel.
 *
 * The host package (`@deepseek-ai/dsh`) is the launcher itself: upgrading it
 * means replacing the global CLI installation and restarting the running
 * `dsh web`. Everything here is side-effect free so both the service and the
 * tests can decide what a registry packument offers without touching disk.
 */
/** The harness launcher package this channel upgrades. */
export declare const DSH_PACKAGE = "@deepseek-ai/dsh";
/**
 * Official dist-tags this channel is allowed to follow, highest-priority first.
 * `next` is the line this plugin itself tracks; `latest` is npm's default
 * channel. Alpha tags are never consulted, and an alpha prerelease reached
 * through either tag is ignored.
 */
export declare const DSH_OFFICIAL_CHANNELS: readonly ["next", "latest"];
export type DshUpgradeChannel = (typeof DSH_OFFICIAL_CHANNELS)[number];
/** Whether a value is a complete npm semver version without a leading `v`. */
export declare function isDshVersion(value: unknown): value is string;
/** Alpha prereleases are never offered, whichever dist-tag pointed at them. */
export declare function isAlphaPrerelease(version: string): boolean;
export interface DshTarget {
    version: string;
    channel: DshUpgradeChannel;
    publishedAt?: string;
}
/**
 * Pick the newest official release a packument advertises.
 *
 * Only the `next` and `latest` dist-tags are consulted (never `alpha`), the
 * referenced version must exist in `versions`, be a valid semver string, not
 * be deprecated, and not be an alpha prerelease. Ties prefer `next`.
 * @param packument - the npm packument JSON.
 * @returns the chosen release, or undefined when no official release exists.
 */
export declare function pickDshTarget(packument: unknown): DshTarget | undefined;
export type DshTargetBlockReason = 'plugin-incompatible' | 'rollback-unavailable' | 'target-unavailable';
export interface DshTargetEvaluation {
    ok: boolean;
    reason?: DshTargetBlockReason;
    /**
     * Advisory-only warning (`node-incompatible` = target `engines.node` does not
     * accept the running Node). Never sets `ok: false`; npm/DSH do not hard-enforce
     * `engines.node` at runtime, so the user may still choose to upgrade.
     */
    warning?: 'node-incompatible';
    nodeRange?: string;
    dshRanges?: string[];
    pluginVersion?: string;
}
export interface DshTargetEvaluationOptions {
    /** The plugin's effective DSH compatibility ranges; undefined means unconstrained. */
    dshRanges?: readonly string[];
    /** The plugin version shown alongside a compatibility refusal. */
    pluginVersion?: string;
    /** Node version used for `engines.node`; defaults to the running process. */
    nodeVersion?: string;
}
/** Whether a target version satisfies all of this plugin's declared DSH ranges. */
export declare function satisfiesDshRanges(version: string, ranges: readonly string[]): boolean;
/** Whether the running Node satisfies a package's `engines.node` range. */
export declare function satisfiesNodeRange(nodeVersion: string, range: string): boolean;
/**
 * Pre-flight a candidate target before any global package changes:
 *
 * 1. the target must satisfy the plugin's DSH compatibility range (otherwise
 *    the host loader would skip this bundle and remote access would vanish);
 * 2. the current version must still be published so an automatic rollback can
 *    reinstall it.
 *
 * The target's `engines.node` is an official declared range, not a hard runtime
 * requirement: a mismatch is reported as `warning: 'node-incompatible'` (with
 * `nodeRange`) alongside `ok: true` so callers can warn but still allow upgrade.
 *
 * @param packument - the packument that advertised `version`.
 * @param version - the candidate target version.
 * @param current - the currently installed version.
 * @param options - compatibility facts.
 * @returns the verdict; `ok` is true when every hard gate passes (possibly with `warning`).
 */
export declare function evaluateDshTarget(packument: unknown, version: string, current: string, options?: DshTargetEvaluationOptions): DshTargetEvaluation;
export type DshPluginFixKind = 'upgrade-plugin' | 'wait-plugin' | 'source-install' | 'unknown';
export interface DshPluginFixAssessment {
    pluginFix: DshPluginFixKind;
    latestPluginVersion?: string;
    latestPluginDshRanges?: string[];
}
/**
 * Given a concrete plugin release candidate (chosen by the caller with the
 * same registry-walk rules as UpdateService.check, or highest seen fallback),
 * decide whether upgrading the plugin solves the DSH block. Never suggests
 * upgrading the plugin when the candidate itself still refuses the target.
 */
export declare function assessPluginCandidate(dshTargetVersion: string, currentPluginVersion: string, candidateVersion: string | undefined, pluginPackument: unknown): DshPluginFixAssessment;
