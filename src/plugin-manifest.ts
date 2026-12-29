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

import { readFileSync } from 'node:fs'
import * as semver from 'semver'

/** The package this module ships in; a manifest naming another package is not ours. */
const PACKAGE_NAME = 'dsh-web-startup-auth'

/** What the about card may show; a field is absent when the manifest lacks it. */
export interface PluginManifest {
  /** `package.json` `version`, e.g. `0.1.16`. */
  version?: string
  /** Browsable http(s) URL folded from `repository.url`. */
  repository?: string
}

export interface PluginDshCompatibility {
  /** Effective DSH ranges when the manifest is readable and declares a constraint. */
  ranges?: string[]
  /** Set when this plugin's own manifest cannot supply a compatibility range. */
  error?: string
}

/**
 * Extract a manifest's effective DSH compatibility ranges using the host
 * loader's rule: own `engines.dsh` decides alone (non-string/blank rejects all
 * versions), otherwise every `@deepseek-ai/dsh*` peer range. Returns undefined
 * when no constraint is declared.
 */
export function extractManifestDshRanges(manifest: unknown): string[] | undefined {
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) return undefined
  const record = manifest as { engines?: unknown; peerDependencies?: unknown }
  if (
    typeof record.engines === 'object' && record.engines !== null && !Array.isArray(record.engines)
    && Object.prototype.hasOwnProperty.call(record.engines, 'dsh')
  ) {
    const dsh = (record.engines as Record<string, unknown>).dsh
    // Loader semantics: a non-string or empty engines.dsh rejects every version.
    if (typeof dsh !== 'string' || dsh.trim() === '') return ['<0.0.0-0']
    return [dsh]
  }
  const peers = typeof record.peerDependencies === 'object' && record.peerDependencies !== null && !Array.isArray(record.peerDependencies)
    ? record.peerDependencies as Record<string, unknown>
    : undefined
  if (peers === undefined) return undefined
  const ranges: string[] = []
  for (const [name, value] of Object.entries(peers)) {
    if ((name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')) && typeof value === 'string') {
      ranges.push(value)
    }
  }
  return ranges
}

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
export function parsePluginDshCompatibility(text: string): PluginDshCompatibility {
  let manifest: unknown
  try {
    manifest = JSON.parse(text)
  } catch {
    return { error: 'the plugin manifest is not valid JSON' }
  }
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    return { error: 'the plugin manifest is not an object' }
  }
  const record = manifest as { name?: unknown; engines?: unknown; peerDependencies?: unknown }
  if (record.name !== PACKAGE_NAME) return { error: 'the plugin manifest does not name dsh-web-startup-auth' }
  const ranges = extractManifestDshRanges(manifest)
  return ranges !== undefined && ranges.length > 0
    ? { ranges }
    : { error: 'the plugin manifest declares no DSH compatibility constraint' }
}

/**
 * Resolve the running DSH host version for the about/health endpoint:
 * `profileContext.runtimeVersion` when the launcher provides it (0.4+), else
 * the launcher manifest referenced by `profileContext.installAnchor` (0.3).
 */
export function readHostVersion(options: { runtimeVersion?: unknown; installAnchorPath?: string }): string | undefined {
  if (
    typeof options.runtimeVersion === 'string'
    && semver.valid(options.runtimeVersion) !== null
    && options.runtimeVersion === options.runtimeVersion.trim()
  ) {
    return options.runtimeVersion
  }
  if (typeof options.installAnchorPath === 'string' && options.installAnchorPath.trim() !== '') {
    try {
      const raw: unknown = JSON.parse(readFileSync(options.installAnchorPath, 'utf8'))
      if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
        const row = raw as { name?: unknown; version?: unknown }
        if (row.name === '@deepseek-ai/dsh' && typeof row.version === 'string' && semver.valid(row.version) !== null) {
          return row.version
        }
      }
    } catch {
      // Unreadable launcher manifest: omit hostVersion rather than guess.
    }
  }
  return undefined
}

/**
 * Best-effort range reader for callers that only need the array (tests and
 * diagnostics). The upgrade gate uses `readPluginDshCompatibility()` so an
 * unreadable manifest blocks instead of silently removing the gate.
 */
export function parsePluginDshRanges(text: string): string[] | undefined {
  return parsePluginDshCompatibility(text).ranges
}

/** Read this package's DSH compatibility verdict from its manifest. */
export function readPluginDshCompatibility(): PluginDshCompatibility {
  try {
    return parsePluginDshCompatibility(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  } catch (error) {
    return { error: `the plugin manifest could not be read: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/** Read this package's DSH compatibility ranges from its manifest; never throws. */
export function readPluginDshRanges(): string[] | undefined {
  return readPluginDshCompatibility().ranges
}

/**
 * Read this package's manifest.
 *
 * Never throws: an unreadable or partial install leaves the card with nothing
 * to show, which beats taking the auth layer down over a display detail.
 * @returns the version and repository link, each omitted when unusable.
 */
export function readPluginManifest(): PluginManifest {
  let text: string
  try {
    text = readFileSync(new URL('../package.json', import.meta.url), 'utf8')
  } catch {
    return {}
  }
  return parsePluginManifest(text)
}

/**
 * Parse a manifest payload into the two fields the about card can show.
 * @param text - the raw `package.json` text.
 * @returns the version and repository link, each omitted when unusable.
 */
export function parsePluginManifest(text: string): PluginManifest {
  let manifest: unknown
  try {
    manifest = JSON.parse(text)
  } catch {
    return {}
  }
  if (typeof manifest !== 'object' || manifest === null) return {}
  const record = manifest as { name?: unknown; version?: unknown; repository?: unknown }
  // A sibling manifest is only evidence about THIS plugin when it names this
  // package; a module inlined into another package would otherwise report that
  // package's version — the exact wrong claim the about card exists to prevent.
  if (record.name !== PACKAGE_NAME) return {}
  const version = typeof record.version === 'string' && record.version !== '' ? record.version : undefined
  const repository = repositoryHref(record.repository)
  return {
    ...(version !== undefined ? { version } : {}),
    ...(repository !== undefined ? { repository } : {}),
  }
}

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
export function repositoryHref(repository: unknown): string | undefined {
  const raw = typeof repository === 'string'
    ? repository
    : typeof repository === 'object' && repository !== null
      ? (repository as { url?: unknown }).url
      : undefined
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  const sshLike = /^(?:git\+)?(?:ssh:\/\/|git@)/.test(trimmed)
  const folded = trimmed
    .replace(/#.*$/, '')
    .replace(/^git\+/, '')
    .replace(/^github:/, 'https://github.com/')
    // scp-like ssh form: `git@host:owner/repo` (the colon follows the host).
    .replace(/^[^@/\s]+@([^:/\s]+):/, 'https://$1/')
    .replace(/^ssh:\/\/(?:[^@/]+@)?/, 'https://')
  // Parse instead of trusting a prefix match: it also rejects scheme-only
  // spellings (`https://`, `git+https://`) that would otherwise become a
  // link that goes nowhere, and it canonicalises the host casing.
  let parsed: URL
  try {
    parsed = new URL(folded)
  } catch {
    return undefined
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.hostname === '') {
    return undefined
  }
  if (sshLike && parsed.port !== '') return undefined
  return parsed.href.replace(/\/+$/, '').replace(/\.git$/, '')
}
