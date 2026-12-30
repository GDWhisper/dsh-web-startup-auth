/**
 * Browser half of the built-in update channel (pure TS, no React).
 *
 * Wraps the three protected `/api/plugin-update/*` endpoints with a ten-minute
 * throttle, shared in-flight reads, an apply re-entry guard and a generation
 * counter so a check that started before an install can never land afterwards
 * and overwrite the install's verdict with a stale `available`.
 */
import { localeFetchHeaders, t as translate } from "./i18n.js";
export const UPDATE_CHECK_PATH = '/api/plugin-update/check';
export const UPDATE_NOTES_PATH = '/api/plugin-update/notes';
export const UPDATE_APPLY_PATH = '/api/plugin-update/apply';
const UPDATE_TTL_MS = 10 * 60 * 1000;
const NOTES_TTL_MS = 10 * 60 * 1000;
const NOTES_FAILURE_TTL_MS = 60 * 1000;
/**
 * Pick one half of bilingual release notes (Chinese first, a line holding
 * only `---`, English second). Anything else is returned whole rather than
 * guessing which part a reader wants.
 */
export function pickReleaseLanguage(body, language = 'zh') {
    const halves = [];
    let current = [];
    for (const line of body.split(/\r?\n/)) {
        if (line.trim() === '---') {
            halves.push(current.join('\n'));
            current = [];
            continue;
        }
        current.push(line);
    }
    halves.push(current.join('\n'));
    if (halves.length !== 2)
        return body.trim();
    return (language === 'zh' ? halves[0] : halves[1]).trim();
}
/** Only http(s) links may be rendered from remote release text. */
export function isSafeHttpUrl(raw) {
    try {
        const url = new URL(raw);
        return url.protocol === 'https:' || url.protocol === 'http:';
    }
    catch {
        return false;
    }
}
function asRecord(value) {
    return typeof value === 'object' && value !== null ? value : {};
}
function sanitizeState(value, fallbackCurrent) {
    const row = asRecord(value);
    const status = row.status;
    const allowed = new Set([
        'unsupported', 'not-installed', 'source-install', 'managed', 'current', 'available',
        'applying', 'busy', 'applied', 'restart-required', 'failed',
    ]);
    if (typeof status !== 'string' || !allowed.has(status))
        return undefined;
    return {
        status: status,
        current: typeof row.current === 'string' ? row.current : fallbackCurrent,
        ...(typeof row.installed === 'string' ? { installed: row.installed } : {}),
        ...(typeof row.latest === 'string' ? { latest: row.latest } : {}),
        ...(typeof row.publishedAt === 'string' ? { publishedAt: row.publishedAt } : {}),
        ...(typeof row.message === 'string' ? { message: row.message } : {}),
    };
}
function sanitizeNotes(value, version, fallbackUrl) {
    const row = asRecord(value);
    return {
        version,
        url: typeof row.url === 'string' && isSafeHttpUrl(row.url) ? row.url : fallbackUrl,
        source: row.source === 'github' ? 'github' : 'none',
        ...(typeof row.body === 'string' ? { body: row.body } : {}),
        ...(row.truncated === true ? { truncated: true } : {}),
        ...(typeof row.message === 'string' ? { message: row.message } : {}),
    };
}
function releaseUrl(version) {
    return `https://github.com/GDWhisper/dsh-web-startup-auth/releases/tag/v${version}`;
}
export class PluginUpdateClient {
    fetchImpl;
    now;
    state;
    fetchedAt = 0;
    inflight;
    lastCheckError;
    applying = false;
    generation = 0;
    notes = new Map();
    notesInflight = new Map();
    constructor(options = {}) {
        this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
        this.now = options.now ?? Date.now;
    }
    /** Last known state (for the card's initial render / tests). */
    currentState() {
        return this.state;
    }
    /** Last failure reason from `check()`, cleared on success or next attempt. */
    lastError() {
        return this.lastCheckError;
    }
    /** Read the update state, throttled to ten minutes unless `force`. */
    async check(force = false) {
        if (this.inflight !== undefined)
            return this.inflight;
        if (!force && this.state !== undefined && this.now() - this.fetchedAt < UPDATE_TTL_MS) {
            return this.state;
        }
        this.lastCheckError = undefined;
        const generation = this.generation;
        const read = (async () => {
            try {
                const response = await this.fetchImpl(UPDATE_CHECK_PATH, {
                    credentials: 'same-origin',
                    cache: 'no-store',
                    headers: localeFetchHeaders(),
                });
                if (!response.ok) {
                    let detail = '';
                    if (typeof response.json === 'function') {
                        try {
                            const body = await response.json();
                            if (typeof body?.error === 'string' && body.error.trim().length > 0) {
                                detail = `：${body.error.trim()}`;
                            }
                        }
                        catch {
                            // Non-JSON error body; keep the HTTP status alone.
                        }
                    }
                    this.lastCheckError = typeof response.status === 'number'
                        ? translate('update.httpError', { status: response.status, detail })
                        : translate('update.requestFailed');
                    return undefined;
                }
                const state = sanitizeState(await response.json(), this.state?.current ?? '');
                if (generation !== this.generation)
                    return undefined;
                if (state === undefined) {
                    this.lastCheckError = translate('update.invalidResponse');
                    return undefined;
                }
                this.state = state;
                this.fetchedAt = this.now();
                this.lastCheckError = undefined;
                return state;
            }
            catch (err) {
                this.lastCheckError = err instanceof Error && err.message.trim().length > 0
                    ? err.message.trim()
                    : translate('update.networkError');
                return undefined;
            }
        })();
        this.inflight = read;
        try {
            return await read;
        }
        finally {
            this.inflight = undefined;
        }
    }
    /**
     * Install one exact stable version. A transport interruption does NOT prove
     * the install did not happen (`pnpm add` may have finished before the answer
     * reached the browser), so it lands on `restart-required` with `installed`
     * dropped rather than restoring `available` and pretending nothing changed.
     */
    async apply(version) {
        if (this.applying)
            return undefined;
        this.applying = true;
        this.generation += 1;
        const previous = this.state;
        if (previous !== undefined) {
            this.state = { ...previous, status: 'applying' };
        }
        try {
            const response = await this.fetchImpl(UPDATE_APPLY_PATH, {
                method: 'POST',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: localeFetchHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify({ version }),
            });
            const body = asRecord(await response.json().catch(() => ({})));
            if (!response.ok) {
                // Pre-install rejections never began modifying the bundle.
                const message = typeof body.error === 'string' ? body.error : `update server answered ${String(response.status)}`;
                const status = response.status === 409
                    ? 'applying'
                    : response.status === 503
                        ? 'unsupported'
                        : 'failed';
                const rejected = {
                    status,
                    current: previous?.current ?? '',
                    ...(status === 'failed' && previous !== undefined ? { installed: previous.installed } : {}),
                    message,
                };
                this.state = rejected;
                this.fetchedAt = 0;
                return rejected;
            }
            const state = sanitizeState(body, previous?.current ?? '');
            if (state !== undefined) {
                this.state = state;
                this.fetchedAt = this.now();
                return state;
            }
            throw new Error('update server returned an invalid state');
        }
        catch (error) {
            // Only a transport interruption reaches here: the response never arrived,
            // so the disk may already hold the new version.
            const message = error instanceof Error ? error.message : String(error);
            const interrupted = previous !== undefined
                ? { ...previous, status: 'restart-required', installed: undefined, message }
                : { status: 'restart-required', current: '', message };
            this.state = interrupted;
            this.fetchedAt = 0;
            return interrupted;
        }
        finally {
            this.generation += 1;
            this.applying = false;
        }
    }
    /** Read one version's release notes, cached per version; `force` bypasses both caches. */
    async releaseNotes(version, force = false) {
        if (!force) {
            const cached = this.notes.get(version);
            if (cached !== undefined) {
                const ttl = cached.notes.source === 'none' ? NOTES_FAILURE_TTL_MS : NOTES_TTL_MS;
                if (this.now() - cached.at < ttl)
                    return cached.notes;
            }
        }
        const inflight = this.notesInflight.get(version);
        if (inflight !== undefined)
            return inflight;
        const read = (async () => {
            const page = releaseUrl(version);
            let notes;
            try {
                const response = await this.fetchImpl(`${UPDATE_NOTES_PATH}?version=${encodeURIComponent(version)}${force ? '&refresh=1' : ''}`, { credentials: 'same-origin', cache: 'no-store', headers: localeFetchHeaders() });
                notes = response.ok
                    ? sanitizeNotes(await response.json(), version, page)
                    : { version, url: page, source: 'none' };
            }
            catch {
                notes = { version, url: page, source: 'none' };
            }
            this.notes.set(version, { at: this.now(), notes });
            return notes;
        })();
        this.notesInflight.set(version, read);
        try {
            return await read;
        }
        finally {
            this.notesInflight.delete(version);
        }
    }
}
