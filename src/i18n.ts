/**
 * Shared Chinese / English locale helpers used by both the Host auth plugin
 * and the browser client bundle.
 */

/** Supported UI locales. */
export type UiLocale = 'zh' | 'en'

/** Request header sent by the browser client to carry the active DSH UI locale. */
export const LOCALE_HEADER = 'x-dsh-locale'

/**
 * Normalize a BCP-47 language tag (or browser locale) to a supported UI locale.
 * Returns `undefined` when the tag is missing or blank.
 */
export function normalizeLocaleTag(tag: string | undefined): UiLocale | undefined {
  if (typeof tag !== 'string') return undefined
  const normalized = tag.trim().toLowerCase()
  if (normalized === '') return undefined
  if (normalized === 'zh' || normalized.startsWith('zh-') || normalized.startsWith('zh_')) return 'zh'
  if (normalized === 'en' || normalized.startsWith('en-') || normalized.startsWith('en_')) return 'en'
  return undefined
}

/**
 * Resolve a supported UI locale from a single tag, defaulting to `fallback`.
 */
export function resolveLocaleTag(tag: string | undefined, fallback: UiLocale = 'en'): UiLocale {
  return normalizeLocaleTag(tag) ?? fallback
}

function readHeader(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase()
  let raw = headers[lower] ?? headers[name]
  if (raw === undefined) {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === lower) {
        raw = value
        break
      }
    }
  }
  if (typeof raw === 'string') return raw.trim() || undefined
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry === 'string' && entry.trim() !== '') return entry.trim()
    }
  }
  return undefined
}

/**
 * Parse an HTTP `Accept-Language` header and pick the highest-priority
 * supported locale. Returns `undefined` when the header is absent or empty.
 */
export function parseAcceptLanguage(
  header: string | readonly string[] | undefined,
): UiLocale | undefined {
  const raw = Array.isArray(header) ? header.join(',') : header
  if (typeof raw !== 'string' || raw.trim() === '') return undefined
  let bestLocale: UiLocale | undefined
  let bestWeight = -1
  let bestOrder = Number.POSITIVE_INFINITY
  const parts = raw.split(',')
  for (let index = 0; index < parts.length; index += 1) {
    const entry = parts[index]!.trim()
    if (entry === '') continue
    const [tagPart, ...params] = entry.split(';')
    const tag = tagPart?.trim()
    if (!tag) continue
    let weight = 1
    for (const param of params) {
      const match = /^q\s*=\s*([0-9]+(?:\.[0-9]+)?)$/iu.exec(param.trim())
      if (match) {
        const parsed = Number.parseFloat(match[1]!)
        if (Number.isFinite(parsed)) weight = Math.max(0, Math.min(1, parsed))
      }
    }
    if (weight <= 0) continue
    const matched = normalizeLocaleTag(tag)
    if (matched === undefined) continue
    if (weight > bestWeight || (weight === bestWeight && index < bestOrder)) {
      bestLocale = matched
      bestWeight = weight
      bestOrder = index
    }
  }
  return bestLocale
}

/**
 * Pick the response locale for an incoming HTTP request.
 *
 * Precedence:
 * 1. Explicit `x-dsh-locale` header (`zh` / `en`), sent by our browser UI so
 *    switching DSH's language setting takes effect even when the browser's
 *    `Accept-Language` stays fixed.
 * 2. `Accept-Language` header; if present but neither `zh` nor `en` matches,
 *    fall back to `'en'` (matching DSH's built-in fallback locale).
 * 3. Absent both headers (CLI scripts / existing tests): default to `'zh'` to
 *    preserve backward compatibility with existing API expectations.
 */
export function resolveRequestLocale(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>,
): UiLocale {
  const explicit = readHeader(headers, LOCALE_HEADER)
  const fromExplicit = normalizeLocaleTag(explicit)
  if (fromExplicit !== undefined) return fromExplicit

  const acceptStr = readHeader(headers, 'accept-language')
  if (acceptStr !== undefined) {
    return parseAcceptLanguage(acceptStr) ?? 'en'
  }
  return 'zh'
}

/**
 * Pick between a Chinese and English string for the given locale.
 */
export function pickText(locale: UiLocale, zh: string, en: string): string {
  return locale === 'en' ? en : zh
}

/**
 * Replace `{name}` placeholders in a localized template string.
 */
export function formatTemplate(
  template: string,
  params?: Readonly<Record<string, string | number>>,
): string {
  if (!params) return template
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match)
}

/**
 * Map a UI locale to an `Intl.DateTimeFormat` locale tag.
 */
export function intlLocaleFor(locale: UiLocale): string {
  return locale === 'en' ? 'en-US' : 'zh-CN'
}
