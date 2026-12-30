/**
 * Device description parsing from HTTP `User-Agent` and Chromium high-entropy
 * Client Hints headers.
 *
 * Mirrors the header parsing rules in `@deepseek-ai/dsh-device-hub` without
 * importing its internal `./src/*` module, keeping this plugin dependency-free
 * and compatible across DSH versions.
 */

import { createHash } from 'node:crypto'

/** High-entropy Client Hints requested on HTML navigation responses. */
export const BROWSER_DEVICE_HINTS =
  'Sec-CH-UA-Model, Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version-List'

/** Coarse device category compatible with Device Hub's `DeviceKind`. */
export type DeviceKind = 'phone' | 'tablet' | 'desktop' | 'browser'

/** Normalized device facts derived from a request's headers. */
export interface RichDeviceInfo {
  browser?: string
  browserVersion?: string
  platform?: string
  platformVersion?: string
  model?: string
  kind?: DeviceKind
}

/** Node or Fetch style header map. */
export type HeaderBag = Readonly<Record<string, string | readonly string[] | undefined>>

const BRAND_ALIASES: readonly (readonly [string, string])[] = [
  ['Microsoft Edge', 'Microsoft Edge'],
  ['Edge', 'Microsoft Edge'],
  ['Opera GX', 'Opera GX'],
  ['Opera', 'Opera'],
  ['Samsung Internet', 'Samsung Internet'],
  ['DuckDuckGo', 'DuckDuckGo'],
  ['Brave', 'Brave'],
  ['Google Chrome', 'Chrome'],
  ['HeadlessChrome', 'Chrome'],
  ['Chrome', 'Chrome'],
  ['Firefox', 'Firefox'],
  ['Safari', 'Safari'],
  ['Chromium', 'Chromium'],
]

const NUMERIC_VERSION = /^\d+(?:\.\d+)*$/u
const GREASE_BRAND = /not[^a-z]*a[^a-z]*brand/iu

function firstHeader(headers: HeaderBag, name: string): string | undefined {
  const lower = name.toLowerCase()
  const raw = headers[lower] ?? headers[name]
  if (typeof raw === 'string') return raw.trim() || undefined
  if (Array.isArray(raw)) {
    for (const value of raw) {
      if (typeof value === 'string' && value.trim() !== '') return value.trim()
    }
  }
  return undefined
}

function unquote(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const inner = trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1').trim()
    return inner === '' ? undefined : inner
  }
  return trimmed
}

interface ParsedBrand {
  readonly brand: string
  readonly version: string
}

function parseBrandList(header: string | undefined): ParsedBrand[] {
  if (header === undefined) return []
  const results: ParsedBrand[] = []
  const re = /"((?:\\.|[^"\\])*)"\s*;\s*v\s*=\s*"((?:\\.|[^"\\])*)"/g
  for (const match of header.matchAll(re)) {
    const brand = match[1]!.replace(/\\(["\\])/g, '$1').trim()
    const version = match[2]!.replace(/\\(["\\])/g, '$1').trim()
    if (brand === '' || GREASE_BRAND.test(brand)) continue
    results.push({ brand, version })
  }
  return results
}

function cleanVersion(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const trimmed = raw.trim()
  if (trimmed === '' || !NUMERIC_VERSION.test(trimmed)) return undefined
  // Reject placeholder all-zero versions such as "0.0.0".
  if (/^0(?:\.0)*$/u.test(trimmed)) return undefined
  return trimmed
}

function selectBrand(brands: readonly ParsedBrand[]): { name: string; version?: string } | undefined {
  for (const [needle, label] of BRAND_ALIASES) {
    const hit = brands.find(entry => entry.brand.toLowerCase() === needle.toLowerCase())
    if (hit !== undefined) {
      const version = cleanVersion(hit.version)
      return { name: label, ...(version !== undefined ? { version } : {}) }
    }
  }
  return undefined
}

function parseUaBrowser(ua: string): { name?: string; version?: string } {
  const patterns: ReadonlyArray<readonly [RegExp, string]> = [
    [/Edg\/(\d+(?:\.\d+)*)/, 'Microsoft Edge'],
    [/OPR\/(\d+(?:\.\d+)*)/, 'Opera'],
    [/FxiOS\/(\d+(?:\.\d+)*)/, 'Firefox'],
    [/Firefox\/(\d+(?:\.\d+)*)/, 'Firefox'],
    [/CriOS\/(\d+(?:\.\d+)*)/, 'Chrome'],
    [/Chrome\/(\d+(?:\.\d+)*)/, 'Chrome'],
    [/Chromium\/(\d+(?:\.\d+)*)/, 'Chromium'],
  ]
  for (const [pattern, name] of patterns) {
    const hit = pattern.exec(ua)
    if (hit !== null) {
      const version = cleanVersion(hit[1])
      return { name, ...(version !== undefined ? { version } : {}) }
    }
  }
  if (/Safari\//.test(ua)) {
    const version = cleanVersion(/Version\/(\d+(?:\.\d+)*)/.exec(ua)?.[1])
    return { name: 'Safari', ...(version !== undefined ? { version } : {}) }
  }
  if (/Edg\//.test(ua)) return { name: 'Microsoft Edge' }
  if (/OPR\/|Opera/.test(ua)) return { name: 'Opera' }
  if (/FxiOS\/|Firefox\//.test(ua)) return { name: 'Firefox' }
  if (/CriOS\/|Chrome\/|Chromium\//.test(ua)) return { name: 'Chrome' }
  return {}
}

function normalizePlatform(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const lower = raw.toLowerCase()
  if (lower.includes('win')) return 'Windows'
  if (lower.includes('ios') || lower === 'iphone' || lower === 'ipad') return 'iOS'
  if (lower.includes('android')) return 'Android'
  if (lower.includes('chrome os') || lower.includes('chromeos') || lower.includes('cros')) return 'ChromeOS'
  if (lower.includes('mac')) return 'macOS'
  if (lower.includes('linux')) return 'Linux'
  return undefined
}

function parseUaPlatform(ua: string): { platform?: string; platformVersion?: string } {
  if (/Windows NT/.test(ua)) {
    const nt = /Windows NT (\d+(?:\.\d+)*)/.exec(ua)?.[1]
    return {
      platform: 'Windows',
      ...(nt === '10.0' ? { platformVersion: '10/11' } : nt !== undefined ? { platformVersion: nt } : {}),
    }
  }
  if (/iPhone|iPad|iPod/.test(ua)) {
    const ver = /OS (\d+(?:_\d+)*)/.exec(ua)?.[1]?.replace(/_/g, '.')
    return { platform: 'iOS', ...(ver !== undefined ? { platformVersion: ver } : {}) }
  }
  if (/Android/.test(ua)) {
    const ver = /Android (\d+(?:\.\d+)*)/.exec(ua)?.[1]
    return { platform: 'Android', ...(ver !== undefined ? { platformVersion: ver } : {}) }
  }
  if (/CrOS/.test(ua)) return { platform: 'ChromeOS' }
  if (/Mac OS X|Macintosh/.test(ua)) {
    const ver = /Mac OS X (\d+(?:[._]\d+)*)/.exec(ua)?.[1]?.replace(/_/g, '.')
    return { platform: 'macOS', ...(ver !== undefined ? { platformVersion: ver } : {}) }
  }
  if (/Linux|X11/.test(ua)) return { platform: 'Linux' }
  return {}
}

function formatWindowsPlatformVersion(version: string): string {
  const major = Number.parseInt(version.split('.')[0] ?? '', 10)
  if (Number.isFinite(major)) {
    if (major >= 13) return '11'
    if (major >= 1) return '10'
  }
  return version
}

function inferKind(ua: string, platform: string | undefined, mobileHint: boolean | undefined): DeviceKind | undefined {
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua)) return 'tablet'
  if (/iPhone|iPod|Mobile/i.test(ua) || mobileHint === true) return 'phone'
  if (platform === 'Windows' || platform === 'macOS' || platform === 'Linux' || platform === 'ChromeOS') {
    return 'desktop'
  }
  if (platform === 'Android' || platform === 'iOS') {
    return mobileHint === false ? 'tablet' : 'phone'
  }
  return ua !== '' ? 'browser' : undefined
}

function inferModel(ua: string, hintModel: string | undefined): string | undefined {
  if (hintModel !== undefined) return hintModel
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/iPod/.test(ua)) return 'iPod'
  return undefined
}

/**
 * Extract rich device metadata from `User-Agent` and `Sec-CH-UA-*` headers.
 * Always prefers structured Client Hints when present and falls back cleanly
 * to `User-Agent`.
 */
export function parseDeviceHeaders(headers: HeaderBag): RichDeviceInfo {
  const ua = firstHeader(headers, 'user-agent') ?? ''
  const uaBrowser = parseUaBrowser(ua)
  const uaPlatform = parseUaPlatform(ua)

  const fullBrand = selectBrand(parseBrandList(firstHeader(headers, 'sec-ch-ua-full-version-list')))
  const shortBrand = selectBrand(parseBrandList(firstHeader(headers, 'sec-ch-ua')))
  const browser = fullBrand?.name ?? shortBrand?.name ?? uaBrowser.name
  const uaMatchesBrowser = uaBrowser.name !== undefined && uaBrowser.name === browser
  const browserVersion = fullBrand?.version ?? (uaMatchesBrowser ? uaBrowser.version : undefined) ?? shortBrand?.version

  const hintPlatform = normalizePlatform(unquote(firstHeader(headers, 'sec-ch-ua-platform')))
  const platform = hintPlatform ?? uaPlatform.platform

  const rawHintPlatformVersion = cleanVersion(unquote(firstHeader(headers, 'sec-ch-ua-platform-version')))
  const platformVersion = rawHintPlatformVersion !== undefined
    ? (platform === 'Windows' ? formatWindowsPlatformVersion(rawHintPlatformVersion) : rawHintPlatformVersion)
    : uaPlatform.platformVersion

  const hintModel = unquote(firstHeader(headers, 'sec-ch-ua-model'))
  const model = inferModel(ua, hintModel)

  const mobileRaw = firstHeader(headers, 'sec-ch-ua-mobile')
  const mobileHint = mobileRaw === '?1' ? true : mobileRaw === '?0' ? false : undefined
  const kind = inferKind(ua, platform, mobileHint)

  return {
    ...(browser !== undefined ? { browser } : {}),
    ...(browserVersion !== undefined ? { browserVersion } : {}),
    ...(platform !== undefined ? { platform } : {}),
    ...(platformVersion !== undefined ? { platformVersion } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(kind !== undefined ? { kind } : {}),
  }
}

/**
 * Merge newly observed device facts into an existing snapshot, preferring
 * richer Client-Hints values over missing ones without erasing known data.
 */
export function mergeDeviceInfo(existing: RichDeviceInfo, incoming: RichDeviceInfo): RichDeviceInfo {
  const browser = incoming.browser ?? existing.browser
  const sameBrowser = incoming.browser === undefined || incoming.browser === existing.browser
  const browserVersion = incoming.browserVersion ?? (sameBrowser ? existing.browserVersion : undefined)
  const platform = incoming.platform ?? existing.platform
  const samePlatform = incoming.platform === undefined || incoming.platform === existing.platform
  const platformVersion = incoming.platformVersion ?? (samePlatform ? existing.platformVersion : undefined)
  const model = incoming.model ?? (samePlatform ? existing.model : undefined)
  const preserveSpecificKind = samePlatform
    && existing.kind !== undefined
    && existing.kind !== 'browser'
    && incoming.kind === 'browser'
  const kind = preserveSpecificKind ? existing.kind : (incoming.kind ?? existing.kind)
  return {
    ...(browser !== undefined ? { browser } : {}),
    ...(browserVersion !== undefined ? { browserVersion } : {}),
    ...(platform !== undefined ? { platform } : {}),
    ...(platformVersion !== undefined ? { platformVersion } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(kind !== undefined ? { kind } : {}),
  }
}

/**
 * Derive a stable UUIDv8 Device Hub id from a namespaced local identifier
 * without exposing the raw id.
 */
export function deriveDeviceId(namespace: string, key: string): string {
  const hash = createHash('sha256')
  hash.update(`dsh-web-startup-auth/${namespace}\0`).update(key)
  const digest = hash.digest()
  digest[6] = (digest.readUInt8(6) & 0x0f) | 0x80
  digest[8] = (digest.readUInt8(8) & 0x3f) | 0x80
  const hex = digest.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * Short display version label (e.g. `131` from `131.0.6778.85`, `18.2` from
 * `18.2.1`, keeping concise readable strings in the device row).
 */
export function shortVersion(version: string | undefined): string | undefined {
  if (version === undefined) return undefined
  const parts = version.split('.')
  if (parts.length <= 2) return version
  if (parts[1] === '0') return parts[0]
  return `${parts[0]}.${parts[1]}`
}
