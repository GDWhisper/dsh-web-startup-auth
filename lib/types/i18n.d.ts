/**
 * Shared Chinese / English locale helpers used by both the Host auth plugin
 * and the browser client bundle.
 */
/** Supported UI locales. */
export type UiLocale = 'zh' | 'en';
/** Request header sent by the browser client to carry the active DSH UI locale. */
export declare const LOCALE_HEADER = "x-dsh-locale";
/**
 * Normalize a BCP-47 language tag (or browser locale) to a supported UI locale.
 * Returns `undefined` when the tag is missing or blank.
 */
export declare function normalizeLocaleTag(tag: string | undefined): UiLocale | undefined;
/**
 * Resolve a supported UI locale from a single tag, defaulting to `fallback`.
 */
export declare function resolveLocaleTag(tag: string | undefined, fallback?: UiLocale): UiLocale;
/**
 * Parse an HTTP `Accept-Language` header and pick the highest-priority
 * supported locale. Returns `undefined` when the header is absent or empty.
 */
export declare function parseAcceptLanguage(header: string | readonly string[] | undefined): UiLocale | undefined;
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
export declare function resolveRequestLocale(headers: Readonly<Record<string, string | readonly string[] | undefined>>): UiLocale;
/**
 * Pick between a Chinese and English string for the given locale.
 */
export declare function pickText(locale: UiLocale, zh: string, en: string): string;
/**
 * Replace `{name}` placeholders in a localized template string.
 */
export declare function formatTemplate(template: string, params?: Readonly<Record<string, string | number>>): string;
/**
 * Map a UI locale to an `Intl.DateTimeFormat` locale tag.
 */
export declare function intlLocaleFor(locale: UiLocale): string;
