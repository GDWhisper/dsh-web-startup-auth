/**
 * Device description parsing from HTTP `User-Agent` and Chromium high-entropy
 * Client Hints headers.
 *
 * Mirrors the header parsing rules in `@deepseek-ai/dsh-device-hub` without
 * importing its internal `./src/*` module, keeping this plugin dependency-free
 * and compatible across DSH versions.
 */
/** High-entropy Client Hints requested on HTML navigation responses. */
export declare const BROWSER_DEVICE_HINTS = "Sec-CH-UA-Model, Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version-List";
/** Coarse device category compatible with Device Hub's `DeviceKind`. */
export type DeviceKind = 'phone' | 'tablet' | 'desktop' | 'browser';
/** Normalized device facts derived from a request's headers. */
export interface RichDeviceInfo {
    browser?: string;
    browserVersion?: string;
    platform?: string;
    platformVersion?: string;
    model?: string;
    kind?: DeviceKind;
}
/** Node or Fetch style header map. */
export type HeaderBag = Readonly<Record<string, string | readonly string[] | undefined>>;
/**
 * Extract rich device metadata from `User-Agent` and `Sec-CH-UA-*` headers.
 * Always prefers structured Client Hints when present and falls back cleanly
 * to `User-Agent`.
 */
export declare function parseDeviceHeaders(headers: HeaderBag): RichDeviceInfo;
/**
 * Merge newly observed device facts into an existing snapshot, preferring
 * richer Client-Hints values over missing ones without erasing known data.
 */
export declare function mergeDeviceInfo(existing: RichDeviceInfo, incoming: RichDeviceInfo): RichDeviceInfo;
/**
 * Derive a stable UUIDv8 Device Hub id from a namespaced local identifier
 * without exposing the raw id.
 */
export declare function deriveDeviceId(namespace: string, key: string): string;
/**
 * Short display version label (e.g. `131` from `131.0.6778.85`, `18.2` from
 * `18.2.1`, keeping concise readable strings in the device row).
 */
export declare function shortVersion(version: string | undefined): string | undefined;
