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

/** The package this module ships in; a manifest naming another package is not ours. */
const PACKAGE_NAME = 'dsh-web-startup-auth'

/** What the about card may show; a field is absent when the manifest lacks it. */
export interface PluginManifest {
  /** `package.json` `version`, e.g. `0.1.16`. */
  version?: string
  /** Browsable http(s) URL folded from `repository.url`. */
  repository?: string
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
