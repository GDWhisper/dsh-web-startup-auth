/**
 * Pure version policy for the DSH host upgrade channel.
 *
 * The host package (`@deepseek-ai/dsh`) is the launcher itself: upgrading it
 * means replacing the global CLI installation and restarting the running
 * `dsh web`. Everything here is side-effect free so both the service and the
 * tests can decide what a registry packument offers without touching disk.
 */

import * as semver from 'semver'
import { compareVersions } from './update.ts'
import { extractManifestDshRanges } from './plugin-manifest.ts'

/** The harness launcher package this channel upgrades. */
export const DSH_PACKAGE = '@deepseek-ai/dsh'

/**
 * Official dist-tags this channel is allowed to follow, highest-priority first.
 * `next` is the line this plugin itself tracks; `latest` is npm's default
 * channel. Alpha tags are never consulted, and an alpha prerelease reached
 * through either tag is ignored.
 */
export const DSH_OFFICIAL_CHANNELS = ['next', 'latest'] as const

export type DshUpgradeChannel = (typeof DSH_OFFICIAL_CHANNELS)[number]

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

/** Whether a value is a complete npm semver version without a leading `v`. */
export function isDshVersion(value: unknown): value is string {
  return typeof value === 'string'
    && value === value.trim()
    && VERSION_PATTERN.test(value)
    && semver.valid(value) !== null
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/** Alpha prereleases are never offered, whichever dist-tag pointed at them. */
export function isAlphaPrerelease(version: string): boolean {
  const pre = semver.prerelease(version)
  return Array.isArray(pre) && typeof pre[0] === 'string' && pre[0].toLowerCase().startsWith('alpha')
}

export interface DshTarget {
  version: string
  channel: DshUpgradeChannel
  publishedAt?: string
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
export function pickDshTarget(packument: unknown): DshTarget | undefined {
  const row = asRecord(packument)
  if (row === undefined) return undefined
  const tags = asRecord(row['dist-tags'])
  const versions = asRecord(row.versions)
  const time = asRecord(row.time)
  if (tags === undefined || versions === undefined) return undefined
  let best: DshTarget | undefined
  for (const channel of DSH_OFFICIAL_CHANNELS) {
    const version = tags[channel]
    if (!isDshVersion(version)) continue
    if (isAlphaPrerelease(version)) continue
    const meta = asRecord(versions[version])
    if (meta === undefined) continue
    if (typeof meta.deprecated === 'string') continue
    const publishedAt = typeof time?.[version] === 'string' ? time[version] as string : undefined
    const candidate: DshTarget = {
      version,
      channel,
      ...(publishedAt === undefined ? {} : { publishedAt }),
    }
    if (best === undefined || compareVersions(candidate.version, best.version) > 0) best = candidate
  }
  return best
}

export type DshTargetBlockReason =
  | 'plugin-incompatible'
  | 'rollback-unavailable'
  | 'target-unavailable'

export interface DshTargetEvaluation {
  ok: boolean
  reason?: DshTargetBlockReason
  /**
   * Advisory-only warning (`node-incompatible` = target `engines.node` does not
   * accept the running Node). Never sets `ok: false`; npm/DSH do not hard-enforce
   * `engines.node` at runtime, so the user may still choose to upgrade.
   */
  warning?: 'node-incompatible'
  nodeRange?: string
  dshRanges?: string[]
  pluginVersion?: string
}

export interface DshTargetEvaluationOptions {
  /** The plugin's effective DSH compatibility ranges; undefined means unconstrained. */
  dshRanges?: readonly string[]
  /** The plugin version shown alongside a compatibility refusal. */
  pluginVersion?: string
  /** Node version used for `engines.node`; defaults to the running process. */
  nodeVersion?: string
}

/** Whether a target version satisfies all of this plugin's declared DSH ranges. */
export function satisfiesDshRanges(version: string, ranges: readonly string[]): boolean {
  if (!isDshVersion(version) || ranges.length === 0) return false
  for (const range of ranges) {
    let ok = false
    try {
      ok = semver.satisfies(version, range, { includePrerelease: true })
    } catch {
      ok = false
    }
    if (!ok) return false
  }
  return true
}

/** Whether the running Node satisfies a package's `engines.node` range. */
export function satisfiesNodeRange(nodeVersion: string, range: string): boolean {
  try {
    return semver.satisfies(nodeVersion, range, { includePrerelease: true })
  } catch {
    return false
  }
}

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
export function evaluateDshTarget(
  packument: unknown,
  version: string,
  current: string,
  options: DshTargetEvaluationOptions = {},
): DshTargetEvaluation {
  const row = asRecord(packument)
  const versions = asRecord(row?.versions)
  const meta = asRecord(versions?.[version])
  const base = {
    ...(options.dshRanges === undefined ? {} : { dshRanges: [...options.dshRanges] }),
    ...(options.pluginVersion === undefined ? {} : { pluginVersion: options.pluginVersion }),
  }
  if (meta === undefined) return { ok: false, reason: 'target-unavailable', ...base }
  if (options.dshRanges !== undefined && !satisfiesDshRanges(version, options.dshRanges)) {
    return { ok: false, reason: 'plugin-incompatible', ...base }
  }
  const engines = asRecord(meta.engines)
  const nodeRange = typeof engines?.node === 'string' ? engines.node : undefined
  const nodeMismatch = nodeRange !== undefined
    && !satisfiesNodeRange(options.nodeVersion ?? process.version, nodeRange)
  if (versions === undefined || !Object.prototype.hasOwnProperty.call(versions, current) || asRecord(versions[current]) === undefined) {
    return { ok: false, reason: 'rollback-unavailable', ...base }
  }
  return {
    ok: true,
    ...(nodeMismatch ? { warning: 'node-incompatible' as const, nodeRange } : {}),
    ...base,
  }
}

export type DshPluginFixKind = 'upgrade-plugin' | 'wait-plugin' | 'source-install' | 'unknown'

export interface DshPluginFixAssessment {
  pluginFix: DshPluginFixKind
  latestPluginVersion?: string
  latestPluginDshRanges?: string[]
}

/**
 * Given a concrete plugin release candidate (chosen by the caller with the
 * same registry-walk rules as UpdateService.check, or highest seen fallback),
 * decide whether upgrading the plugin solves the DSH block. Never suggests
 * upgrading the plugin when the candidate itself still refuses the target.
 */
export function assessPluginCandidate(
  dshTargetVersion: string,
  currentPluginVersion: string,
  candidateVersion: string | undefined,
  pluginPackument: unknown,
): DshPluginFixAssessment {
  if (candidateVersion === undefined || !isDshVersion(candidateVersion)) return { pluginFix: 'unknown' }
  const pack = asRecord(pluginPackument)
  const versions = asRecord(pack?.versions)
  const meta = asRecord(versions?.[candidateVersion])
  const ranges = extractManifestDshRanges(meta)
  const base: DshPluginFixAssessment = {
    pluginFix: 'unknown',
    latestPluginVersion: candidateVersion,
    ...(ranges === undefined ? {} : { latestPluginDshRanges: ranges }),
  }
  if (ranges === undefined || ranges.length === 0) return base
  if (!satisfiesDshRanges(dshTargetVersion, ranges)) {
    return { ...base, pluginFix: 'wait-plugin' }
  }
  if (compareVersions(candidateVersion, currentPluginVersion) > 0) {
    return { ...base, pluginFix: 'upgrade-plugin' }
  }
  // Supports target but is not newer than installed plugin: registry skew; stay neutral.
  return base
}
