/**
 * Browser half of the built-in update channel (pure TS, no React).
 *
 * Wraps the three protected `/api/plugin-update/*` endpoints with a ten-minute
 * throttle, shared in-flight reads, an apply re-entry guard and a generation
 * counter so a check that started before an install can never land afterwards
 * and overwrite the install's verdict with a stale `available`.
 */
import type { PluginReleaseNotes, PluginUpdateState } from '../update.ts';
export declare const UPDATE_CHECK_PATH = "/api/plugin-update/check";
export declare const UPDATE_NOTES_PATH = "/api/plugin-update/notes";
export declare const UPDATE_APPLY_PATH = "/api/plugin-update/apply";
export interface UpdateClientOptions {
    fetchImpl?: typeof fetch;
    now?: () => number;
}
/**
 * Pick one half of bilingual release notes (Chinese first, a line holding
 * only `---`, English second). Anything else is returned whole rather than
 * guessing which part a reader wants.
 */
export declare function pickReleaseLanguage(body: string, language?: 'zh' | 'en'): string;
/** Only http(s) links may be rendered from remote release text. */
export declare function isSafeHttpUrl(raw: string): boolean;
export declare class PluginUpdateClient {
    private readonly fetchImpl;
    private readonly now;
    private state?;
    private fetchedAt;
    private inflight?;
    private lastCheckError?;
    private applying;
    private generation;
    private readonly notes;
    private readonly notesInflight;
    constructor(options?: UpdateClientOptions);
    /** Last known state (for the card's initial render / tests). */
    currentState(): PluginUpdateState | undefined;
    /** Last failure reason from `check()`, cleared on success or next attempt. */
    lastError(): string | undefined;
    /** Read the update state, throttled to ten minutes unless `force`. */
    check(force?: boolean): Promise<PluginUpdateState | undefined>;
    /**
     * Install one exact stable version. A transport interruption does NOT prove
     * the install did not happen (`pnpm add` may have finished before the answer
     * reached the browser), so it lands on `restart-required` with `installed`
     * dropped rather than restoring `available` and pretending nothing changed.
     */
    apply(version: string): Promise<PluginUpdateState | undefined>;
    /** Read one version's release notes, cached per version; `force` bypasses both caches. */
    releaseNotes(version: string, force?: boolean): Promise<PluginReleaseNotes>;
}
