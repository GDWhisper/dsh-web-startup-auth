/**
 * Auth plugin for remote dsh Web access with front-end login/register.
 *
 * Responsibilities:
 * - Refuse to start with `--host 0.0.0.0` unless credentials can be managed.
 * - Serve a login/register page at `/login`.
 * - Provide session management (signed cookies; expiry configurable in the settings tab, default 14 days).
 * - Protect every registered route by wrapping the webserver's registration.
 * - Bridge dsh 0.1.2's native browser authentication: mint the native
 *   `dsh-auth-*` cookie for callers our session layer already trusts, so a
 *   `dsh_sid` session (or a genuine loopback request) clears the upstream
 *   `isAuthenticated` fence without exposing the launch-token URL flow.
 * - Provide a `webAuth` service that downstream transport layers can use.
 *
 * Wire-level enforcement:
 *   The plugin wraps `ctx.webServer.register` to inject a session check into
 *   every registered route (except `/login` and `/api/auth/*`). The
 *   `connection` row must inject `webAuth` so it activates after this plugin.
 *
 * Trust model (dsh 0.1.2):
 *   Upstream now runs its own browser auth (`browser-auth.ts`): the `/api`
 *   fence is `trust fence (403) + native-cookie check (401)` with NO loopback
 *   exemption, and `index.html` is gated the same way. A valid `dsh_sid`
 *   session — or a genuine loopback request (loopback peer address *and*
 *   loopback `Host`, see `isTrustedOrigin`) — passes our wrapper, and the
 *   wrapper mints the native cookie on the fly (a 200 bounce document
 *   with a meta refresh for page navigations, a single 303 for
 *   non-navigation GET/HEAD) so the very next request satisfies upstream.
 *   The bind
 *   address alone is not a trust signal: binding to 127.0.0.1 behind a
 *   reverse proxy still serves remote clients, whose forwarded `Host` names
 *   the public domain.
 */
import z from '@deepseek-ai/schemastery';
import { createHash, createHmac } from 'node:crypto';
import { join } from 'node:path';
import { credentialKey } from '@deepseek-ai/dsh-credentials';
import { isValidSessionMaxAgeDays, SESSION_MAX_AGE_CHOICES } from "./session-limits.js";
import { readHostVersion, readPluginDshCompatibility, readPluginManifest } from "./plugin-manifest.js";
import { WEB_STARTUP_SERVICE } from "./startup.js";
import { createPluginUpdateRoutes } from "./plugin-update-routes.js";
import { createProfileInstaller } from "./plugin-update-install.js";
import { UpdateService } from "./update.js";
import { DshUpgradeService, dshUpgradeHealthHosts } from "./dsh-upgrade.js";
import { createDshUpgradeRoutes, scheduleExitAfterResponse } from "./dsh-upgrade-routes.js";
import { createRestartController, isSameOriginRequest, RESTART_STATUS_PATH, RESTART_TRIGGER_PATH, STOP_TRIGGER_PATH, } from "./restart.js";
import { clearRuntimeStateIfOwner, readActiveLogFile, resolveRuntimeStartedAt, writeRuntimeState, } from "./runtime-state.js";
import { startActiveLogRotation } from "./log-rotation.js";
import { createEventLogWriter, EVENT_LOG_PATH, resolveEventLogFile } from "./event-log.js";
import { createEventLogHandler } from "./event-log-routes.js";
import { renderLoginPageHtml } from "./login-page.js";
import { issueSlider, parseSliderTheme, verifySlider } from "./slider/index.js";
import { LOGIN_INVITE_TTL_MS, LoginInviteStore } from "./login-invite.js";
import { normalizePairingSourceIp, parsePairingCredential, PAIRING_ID_PATTERN, PAIRING_POLL_INTERVAL_MS, PairingRequestStore, } from "./pairing-store.js";
import { secretFingerprint, SessionLedger } from "./session-store.js";
import { pickText, resolveRequestLocale } from "./i18n.js";
import { BROWSER_DEVICE_HINTS, parseDeviceHeaders } from "./device-info.js";
import { DeviceHubBridge, } from "./device-hub-bridge.js";
import { authStateFile, hasCredentials, registerCredentials, validateCredentials, signSession, verifySession, hardenCredentialFilePermissions, changePassword, changeUsername, getSessionSecret, getUsername, getRequireLoopbackLogin, setRequireLoopbackLogin, getSlideVerification, setSlideVerification, getSessionMaxAgeDays, setSessionMaxAgeDays, normalizeUsername, MIN_PASSWORD_LENGTH, } from "./credential-store.js";
/** Stable Cordis plugin name. */
export const name = 'web-auth';
/** Services required before the auth policy can be installed. */
export const inject = ['webServer', 'webStartup'];
export const Config = z.object({});
/** Session cookie name. */
const SESSION_COOKIE = 'dsh_sid';
/** Seconds per day (session lifetimes are configured in whole days). */
const SECS_PER_DAY = 24 * 60 * 60;
/** Session lifetime in seconds, as configured in the settings tab (default 14 days). */
function getSessionMaxAgeSec() {
    return getSessionMaxAgeDays() * SECS_PER_DAY;
}
/** Maximum accepted request body, guarding the auth endpoints against memory exhaustion. */
const MAX_BODY_BYTES = 1024 * 1024;
/** Pairing bodies are tiny (an id and a 43-character secret); cap them tightly. */
const PAIRING_BODY_LIMIT = 4096;
/** Login attempts allowed before a client is temporarily locked out. */
const MAX_LOGIN_FAILURES = 5;
/** How long a client stays locked out after exhausting the attempts. */
const LOCKOUT_MS = 30_000;
/** Rolling window in which failures count towards a lockout. */
const FAILURE_TRACKING_WINDOW_MS = 10 * 60_000;
/**
 * Failures **across all clients** tolerated before any global penalty applies.
 *
 * The per-client limit above is the wrong shape for a distributed attack: a
 * botnet with a thousand addresses never trips it, because each address only
 * ever tries a handful of times. This counter is what makes the aggregate
 * volume cost something.
 *
 * The free allowance exists because a single administrator fat-fingering a
 * password, or a handful of users behind one NAT, must never meet a penalty.
 */
const GLOBAL_FREE_FAILURES = 20;
/** Additional failures that buy each further backoff step. */
const GLOBAL_FAILURES_PER_STEP = 10;
/** The first global penalty (the step before it is zero). */
const GLOBAL_BACKOFF_BASE_MS = 5_000;
/**
 * Ceiling on the global penalty.
 *
 * This is also the worst case an attacker can inflict on the administrator by
 * flooding the login endpoint: a deliberate availability attack is possible
 * with any global limiter, so the penalty is bounded rather than unbounded,
 * and a genuine loopback caller is exempt (see {@link isGlobalLockoutExempt}).
 */
const GLOBAL_BACKOFF_MAX_MS = 5 * 60_000;
/** Window over which global failures accumulate before they decay. */
const GLOBAL_FAILURE_WINDOW_MS = 60 * 60_000;
/**
 * One message for every slider rejection.
 *
 * Deliberately does not distinguish "misaligned" from "expired": the
 * difference is an oracle for someone probing the challenge lifecycle, while a
 * solver only needs to know they must fetch a new puzzle. The reason is
 * logged instead.
 */
const CHALLENGE_REJECTED_ZH = '拼图没有对上，请再试一次';
const CHALLENGE_REJECTED_EN = 'The puzzle did not match. Please try again.';
function reqText(req, zh, en) {
    return pickText(resolveRequestLocale(req.headers), zh, en);
}
const loginFailures = new Map();
/** Aggregate failure pressure across every client (memory only). */
let globalFailures;
/** When the current global penalty lapses. */
let globalLockedUntil = 0;
/**
 * @internal Test-only: forget every failure the limiter has recorded.
 *
 * The limiters are module-global (that is the point — a per-process view is
 * what makes the aggregate counter work), so a test that exercises them would
 * otherwise leak its failures into every later test in the same file. Tests
 * call this in `beforeEach` instead of relying on picking unused addresses.
 */
export const internals = {
    /** Clear both the per-client map and the aggregate counter. */
    resetLoginFailures() {
        loginFailures.clear();
        globalFailures = undefined;
        globalLockedUntil = 0;
    },
    /** The aggregate penalty for a given failure count (pure, for exact checks). */
    globalBackoffMs,
};
/**
 * Client socket address for rate limiting and audit logs.
 * Deliberately NOT the `X-Forwarded-For` header, which clients can forge.
 */
function clientIp(req) {
    return req.socket?.remoteAddress;
}
/**
 * A query parameter from the request URL.
 *
 * Read off `req.url` rather than a parsed URL object: the webserver hands the
 * handler the raw request target, and the only caller here wants a single
 * presentation hint.
 * @param req - the incoming request.
 * @param name - the parameter to read.
 * @returns the first value, or `null` when absent.
 */
function queryParam(req, name) {
    const url = req.url;
    if (url === undefined)
        return null;
    const start = url.indexOf('?');
    if (start === -1)
        return null;
    return new URLSearchParams(url.slice(start + 1)).get(name);
}
/** Whether this client is currently locked out of the login endpoint. */
function isLockedOut(req) {
    const entry = loginFailures.get(clientIp(req) ?? '');
    return entry?.lockedUntil !== undefined && entry.lockedUntil > Date.now();
}
/**
 * The global penalty for a given aggregate failure count: zero up to the free
 * allowance, then doubling per step, capped.
 * @param failures - failures recorded in the current window.
 * @returns the penalty in milliseconds.
 */
function globalBackoffMs(failures) {
    if (failures < GLOBAL_FREE_FAILURES)
        return 0;
    const step = Math.floor((failures - GLOBAL_FREE_FAILURES) / GLOBAL_FAILURES_PER_STEP);
    return Math.min(GLOBAL_BACKOFF_MAX_MS, GLOBAL_BACKOFF_BASE_MS * 2 ** step);
}
/**
 * Whether the caller is exempt from the **global** penalty.
 *
 * A genuine loopback caller — peer address *and* `Host` both loopback, with the
 * loopback-login switch off — is already authorized without logging in, so
 * penalizing it protects nothing and would hand an attacker a way to lock the
 * administrator out of their own machine. With the switch on, loopback is
 * treated like any other address and the penalty applies.
 * @param req - the incoming request.
 * @returns `true` when the global penalty must not apply.
 */
function isGlobalLockoutExempt(req) {
    return isTrustedOrigin(req);
}
/**
 * Whether the aggregate failure pressure currently blocks this caller.
 * @param req - the incoming request.
 * @returns `true` when the caller must wait.
 */
function isGloballyLockedOut(req) {
    if (globalLockedUntil <= Date.now())
        return false;
    return !isGlobalLockoutExempt(req);
}
/**
 * Milliseconds until this caller may retry, for the `Retry-After` header.
 * @param req - the incoming request.
 * @returns whole seconds, or `undefined` when nothing is blocking.
 */
function retryAfterSeconds(req) {
    const now = Date.now();
    const local = loginFailures.get(clientIp(req) ?? '')?.lockedUntil ?? 0;
    const until = Math.max(local, isGlobalLockoutExempt(req) ? 0 : globalLockedUntil);
    if (until <= now)
        return undefined;
    return Math.max(1, Math.ceil((until - now) / 1000));
}
/** Record a failed login; locks the client out after repeated failures. */
function recordLoginFailure(req) {
    const now = Date.now();
    // Aggregate pressure first: it applies even when the peer address is
    // unreadable, which is exactly the case a per-client map cannot cover.
    if (globalFailures === undefined || now - globalFailures.firstAt > GLOBAL_FAILURE_WINDOW_MS) {
        globalFailures = { count: 1, firstAt: now };
    }
    else {
        globalFailures.count += 1;
    }
    const penalty = globalBackoffMs(globalFailures.count);
    if (penalty > 0)
        globalLockedUntil = now + penalty;
    const ip = clientIp(req);
    if (ip === undefined)
        return;
    const entry = loginFailures.get(ip);
    if (entry === undefined || now - entry.firstAt > FAILURE_TRACKING_WINDOW_MS) {
        loginFailures.set(ip, { count: 1, firstAt: now });
        return;
    }
    entry.count += 1;
    if (entry.count >= MAX_LOGIN_FAILURES) {
        entry.lockedUntil = now + LOCKOUT_MS;
    }
}
/** Clear the failure state after a successful login. */
function recordLoginSuccess(req) {
    const ip = clientIp(req);
    if (ip !== undefined)
        loginFailures.delete(ip);
    // Deliberately does NOT clear `globalFailures`: one administrator getting in
    // does not mean the aggregate pressure ended, and a successful login is
    // something only a holder of the password can produce. The counter decays by
    // window instead, and the penalty is capped, so this cannot strand anyone.
}
/**
 * Drop stale failure entries so the tracking map cannot grow without bound
 * when attackers spoof socket addresses from many sources.
 */
function pruneLoginFailures(now = Date.now()) {
    if (globalFailures !== undefined && now - globalFailures.firstAt > GLOBAL_FAILURE_WINDOW_MS) {
        globalFailures = undefined;
        globalLockedUntil = 0;
    }
    if (loginFailures.size < 1024)
        return;
    for (const [ip, entry] of loginFailures) {
        if (now - entry.firstAt > FAILURE_TRACKING_WINDOW_MS) {
            loginFailures.delete(ip);
        }
        else if (entry.lockedUntil !== undefined && entry.lockedUntil < now) {
            loginFailures.delete(ip);
        }
    }
}
/** Cookie header string for a session cookie with the configured expiry. */
function sessionCookieSet(value, secure, maxAgeSec = getSessionMaxAgeSec()) {
    const attributes = `${SESSION_COOKIE}=${value}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAgeSec}`;
    return secure ? `${attributes}; Secure` : attributes;
}
/** Clear the session cookie (carrying `Secure` on a TLS listener, like the set). */
function sessionCookieClear(secure) {
    const attributes = `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
    return secure ? `${attributes}; Secure` : attributes;
}
/** Parse the session cookie from a request. */
function parseSessionCookie(req) {
    const cookie = req.headers.cookie;
    if (!cookie)
        return undefined;
    // Match the cookie name exactly (a substring match would let `xdsh_sid=`
    // shadow `dsh_sid=` depending on ordering).
    for (const segment of cookie.split(';')) {
        const at = segment.indexOf('=');
        if (at === -1)
            continue;
        if (segment.slice(0, at).trim() !== SESSION_COOKIE)
            continue;
        return segment.slice(at + 1).trim();
    }
    return undefined;
}
/** Parse a JSON body from an incoming request, capped at MAX_BODY_BYTES. */
function parseBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        req.on('data', (chunk) => {
            total += chunk.length;
            if (total > MAX_BODY_BYTES) {
                reject(new Error('request body too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            }
            catch (error) {
                reject(error);
            }
        });
        req.on('error', reject);
    });
}
/** True when the parse body rejection was the size cap. */
function isBodyTooLarge(error) {
    return error instanceof Error && error.message === 'request body too large';
}
/**
 * Parse a JSON body with a caller-specific cap.
 *
 * Used by the anonymous pairing routes: they accept only an id and a short
 * secret, so anything larger is rejected. Oversized bodies are drained without
 * being retained, so the 413 response reaches the client over a live socket
 * instead of being lost to a destroyed connection.
 * @param req - incoming request.
 * @param limit - maximum accepted byte count.
 * @returns the parsed JSON value (the caller validates its shape).
 */
function parseLimitedBody(req, limit) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        let tooLarge = false;
        let settled = false;
        req.on('data', (chunk) => {
            if (settled || tooLarge)
                return;
            total += chunk.length;
            if (total > limit) {
                tooLarge = true;
                chunks.length = 0;
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (settled)
                return;
            settled = true;
            if (tooLarge) {
                reject(new Error('request body too large'));
                return;
            }
            try {
                resolve(JSON.parse(Buffer.concat(chunks, total).toString('utf8')));
            }
            catch (error) {
                reject(error);
            }
        });
        req.on('error', (error) => {
            if (settled)
                return;
            settled = true;
            reject(error);
        });
    });
}
/** True when registration raced another concurrent registration. */
function isAlreadyRegistered(error) {
    return error instanceof Error && error.message.includes('already registered');
}
/** Send a JSON response. */
/**
 * Send a JSON answer.
 * @param res - the response to write to.
 * @param status - the HTTP status.
 * @param data - the JSON body.
 * @param headers - extra headers (e.g. `retry-after`).
 */
function jsonResponse(res, status, data, headers = {}) {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(data));
}
/**
 * Send an uncacheable pairing JSON answer.
 * @param res - response to write to.
 * @param status - HTTP status.
 * @param data - JSON body.
 * @param headers - extra headers (for example `set-cookie`).
 */
function pairingResponse(res, status, data, headers = {}) {
    jsonResponse(res, status, data, { 'cache-control': 'no-store', ...headers });
}
/** Whether a request header declares a JSON media type. */
function isJsonContentType(header) {
    if (typeof header !== 'string')
        return false;
    const mediaType = header.trim().toLowerCase().split(';', 1)[0]?.trim() ?? '';
    return mediaType === 'application/json';
}
/**
 * Answer a rate-limited caller, telling them how long to wait.
 *
 * The `Retry-After` header is the standard signal and the only one a scripted
 * client will notice; the JSON body keeps the message the login page shows.
 * @param req - the incoming request.
 * @param res - the response to write to.
 */
function rateLimitedResponse(req, res) {
    const retryAfter = retryAfterSeconds(req);
    jsonResponse(res, 429, { error: reqText(req, '尝试次数过多，请稍后再试', 'Too many attempts. Please try again later.') }, retryAfter === undefined ? {} : { 'retry-after': String(retryAfter) });
}
/** Loopback hostnames (same classification as dsh's own browser-trust fence). */
const LOOPBACK_HOSTNAMES = ['localhost', '[::1]'];
/**
 * Whether a `Host` header authority is a loopback authority.
 * @param host - the raw `Host` header value.
 * @returns `true` for localhost, IPv6 loopback, or 127/8 IPv4.
 */
function isLoopbackAuthority(host) {
    if (host === undefined)
        return false;
    let hostname;
    try {
        hostname = new URL(`http://${host}`).hostname;
    }
    catch {
        return false;
    }
    if (LOOPBACK_HOSTNAMES.includes(hostname))
        return true;
    const parts = hostname.split('.');
    return parts.length === 4 && parts[0] === '127' &&
        parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}
/**
 * Whether a TCP peer address is a loopback address.
 *
 * Only the socket's own peer address counts. `X-Forwarded-For` and friends are
 * client-supplied headers and are never consulted: a reverse proxy that wants
 * its clients treated as remote has to forward the real `Host`, which is the
 * signal the loopback check below reads.
 * @param address - `req.socket.remoteAddress`, if any.
 * @returns `true` for 127/8 IPv4 (including IPv4-mapped IPv6) and IPv6 loopback.
 */
function isLoopbackRemoteAddress(address) {
    if (address === undefined)
        return false;
    // Node reports IPv4 peers on a dual-stack socket as `::ffff:127.0.0.1`.
    const normalized = address.startsWith('::ffff:') ? address.slice(7) : address;
    if (normalized === '::1')
        return true;
    const parts = normalized.split('.');
    return parts.length === 4 && parts[0] === '127' &&
        parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}
/**
 * Whether the request itself is a loopback request, and therefore implicitly
 * trusted without a session.
 *
 * Both halves are required, because each one alone is forgeable or
 * insufficient:
 * - The `Host` header alone is forgeable: an attacker reaching the server over
 *   the LAN can send `Host: 127.0.0.1`. The socket's peer address cannot be
 *   forged by anyone who is not already on the loopback interface.
 * - The peer address alone misses reverse proxies: a proxy on the same host
 *   connects from 127.0.0.1 while its client is remote, so the forwarded
 *   `Host` (the external domain) is what distinguishes that case from a
 *   genuine local browser.
 *
 * A host-local caller that reaches the server over loopback *and* claims a
 * loopback authority is already a local user, so implicit trust is safe.
 * @param req - the incoming HTTP request.
 * @returns `true` when the request needs no session cookie.
 */
function isTrustedOrigin(req) {
    // An administrator may require every address — loopback included — to present
    // a session. When the persisted flag is on, loopback is no longer implicitly
    // trusted (the default, flag-off behavior keeps loopback trusted).
    if (getRequireLoopbackLogin())
        return false;
    return isLoopbackRemoteAddress(req.socket?.remoteAddress) &&
        isLoopbackAuthority(req.headers.host);
}
const BROWSER_COOKIE_PREFIX = 'dsh-auth-';
const BROWSER_COOKIE_VERSION = 1;
const BROWSER_SECRET_BYTES = 32;
/** Aligns with upstream `cookieMaxAgeDays` default (30 days). */
const BROWSER_COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60;
const BROWSER_AUTH_RECORD_KEY = credentialKey('client-connection', 'browser-session');
/** Credential provider lookup, installed by `apply`; absent in unit tests. */
let lookupCredentials;
/**
 * Cached native signing secrets, keyed by the credentials service instance:
 * a fresh provider (including every test double) re-reads its own record,
 * so rotating or replacing the service never serves a stale key.
 */
const browserSecretCache = new WeakMap();
/**
 * Protocol-scoped cookie audience, exactly as upstream computes it
 * (`browser-auth.ts` `requestAudience`): the `URL`-normalized host on HTTP
 * (lowercased, default port stripped), the full origin on HTTPS — where the
 * scheme makes an authority-only spelling ambiguous about the default port.
 * The cookie name is derived from this value, so any mismatch would produce
 * a cookie upstream never looks for.
 */
function requestAudience(headers, secure) {
    const host = headers.host;
    if (host === undefined)
        return undefined;
    try {
        const url = new URL(`${secure ? 'https:' : 'http:'}//${host}`);
        return secure ? url.origin : url.host;
    }
    catch {
        return undefined;
    }
}
/** Native cookie name for an audience (`dsh-auth-` + base64url(sha256)). */
function browserCookieName(audience) {
    const digest = createHash('sha256').update(audience).digest();
    return BROWSER_COOKIE_PREFIX + digest.toString('base64url');
}
/** Read the exact generated native cookie without general Cookie decoding. */
function readBrowserCookie(headers, audience) {
    const raw = headers.cookie;
    if (raw === undefined)
        return undefined;
    const name = browserCookieName(audience);
    for (const segment of raw.split(';')) {
        const at = segment.indexOf('=');
        if (at === -1 || segment.slice(0, at).trim() !== name)
            continue;
        return segment.slice(at + 1).trim();
    }
    return undefined;
}
/**
 * Load (and cache) the native signing secret from the credentials service.
 * Returns undefined while the record does not exist yet — the caller skips
 * minting this request and retries on the next one. The record is never
 * created here: the key belongs to the connection plugin.
 */
async function browserAuthSecret() {
    const credentials = lookupCredentials?.();
    if (credentials === undefined)
        return undefined;
    const cached = browserSecretCache.get(credentials);
    if (cached !== undefined)
        return cached;
    try {
        const record = await credentials.readRecord(BROWSER_AUTH_RECORD_KEY);
        if (record === undefined || record === null)
            return undefined;
        if (record.kind !== 'grant' || record.payload === null || typeof record.payload !== 'object') {
            return undefined;
        }
        const payload = record.payload;
        if (payload.version !== BROWSER_COOKIE_VERSION || typeof payload.secret !== 'string') {
            return undefined;
        }
        const secret = Buffer.from(payload.secret, 'base64url');
        if (secret.length !== BROWSER_SECRET_BYTES)
            return undefined;
        browserSecretCache.set(credentials, secret);
        return secret;
    }
    catch {
        return undefined;
    }
}
/**
 * Serialize the native cookie value: `v1.<base64url(payload)>.<base64url(hmac)>`
 * where the HMAC covers the base64url payload string itself — byte-for-byte
 * the format upstream `decodeCookie` expects.
 */
function encodeBrowserCookie(payload, secret) {
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const signature = createHmac('sha256', secret).update(body).digest().toString('base64url');
    return `v1.${body}.${signature}`;
}
/** Cookie attributes copied from upstream `sessionCookie`, `; Secure` appended on TLS. */
function browserCookieAttributes(expiresAt, secure) {
    const attributes = `; Max-Age=${String(BROWSER_COOKIE_MAX_AGE_SEC)}; Path=/; Expires=${new Date(expiresAt).toUTCString()}; HttpOnly; SameSite=Strict`;
    return secure ? `${attributes}; Secure` : attributes;
}
/**
 * Mint a `Set-Cookie` value for the native browser-auth cookie, bound to the
 * request's own audience. Returns undefined when the audience is missing
 * or the signing secret is not available yet (retry on the next request).
 * @param req - the request whose Host (audience) and TLS listener scope the cookie.
 * @param secure - whether the receiving listener serves TLS.
 */
async function mintBrowserCookie(req, secure) {
    const secret = await browserAuthSecret();
    if (secret === undefined)
        return undefined;
    const audience = requestAudience(req.headers, secure);
    if (audience === undefined)
        return undefined;
    const issuedAt = Date.now();
    const expiresAt = issuedAt + BROWSER_COOKIE_MAX_AGE_SEC * 1000;
    const value = encodeBrowserCookie({ version: BROWSER_COOKIE_VERSION, authority: audience, issuedAt, expiresAt }, secret);
    return `${browserCookieName(audience)}=${value}${browserCookieAttributes(expiresAt, secure)}`;
}
/**
 * Clear the native cookie for the request's audience. The name is derivable
 * without the secret, so logout can always emit this. `Secure` mirrors the
 * set on a TLS listener, which is the canonical deletion of a Secure cookie.
 */
function clearBrowserCookie(req, secure) {
    const audience = requestAudience(req.headers, secure);
    if (audience === undefined)
        return undefined;
    const attributes = '; Max-Age=0; Path=/; HttpOnly; SameSite=Strict';
    return `${browserCookieName(audience)}=${secure ? `${attributes}; Secure` : attributes}`;
}
/**
 * Minimal bounce document for the native-cookie mint on page navigations.
 *
 * Setting the cookie on a 200 and letting the document navigate itself is
 * deliberate. Browsers do not attach a cookie set by a redirect response to
 * that redirect's target request (WebKit #219650, Firefox #1465402) and a
 * `SameSite=Strict` cookie is withheld on a cross-site-initiated navigation,
 * so a 3xx mint is re-issued on every hop of the chain and the browser ends
 * up at `ERR_TOO_MANY_REDIRECTS`. A 200 stores the cookie, and the
 * meta-refresh navigation that follows is issued by this document, so the
 * cookie is sent on the very next request even when it is `Strict`.
 */
function mintBounceDocument(url) {
    const escaped = url
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    // `location.replace` (not `assign`) so the bounce leaves no history entry;
    // the meta refresh below is the no-JS fallback. JSON.stringify covers
    // quotes/backslashes/control chars and `<` is escaped so the URL can never
    // close the script element.
    const jsSafe = JSON.stringify(url).replace(/</g, '\\u003c');
    return `<!doctype html><meta charset="utf-8"><title>正在跳转…</title><script>location.replace(${jsSafe})</script><meta http-equiv="refresh" content="0;url=${escaped}">`;
}
/**
 * True when the request looks like a page navigation (vs an XHR/fetch).
 *
 * `nested-navigate` (iframe/frame documents) counts as well: it is a real
 * navigation that hits the same redirect-replay trap as a top-level one —
 * a 303 inside a frame loops to ERR_TOO_MANY_REDIRECTS just the same —
 * and a bounce document works inside a frame exactly as it does top-level.
 * Clients that omit `Sec-Fetch-Mode` entirely fall back to `Accept`.
 */
function isPageNavigation(req) {
    const mode = req.headers['sec-fetch-mode'];
    if (typeof mode === 'string' && mode !== 'navigate' && mode !== 'nested-navigate')
        return false;
    if (mode === undefined) {
        const accept = req.headers.accept;
        return typeof accept === 'string' && accept.includes('text/html');
    }
    return true;
}
/**
 * Install the auth policy after the web server has bound.
 * @param ctx - plugin context with `webServer` and `webStartup`.
 * @param config - resolved plugin config.
 */
export function apply(ctx, _config) {
    const webServer = ctx.webServer;
    const bindHost = webServer.host;
    const eventLog = createEventLogWriter({
        filePath: resolveEventLogFile(process.env),
        logger: ctx.logger,
    });
    // Static identity for the settings tab's about card. Read once here: the
    // manifest cannot change under a running process (upgrading restarts it).
    const pluginManifest = readPluginManifest();
    const pluginCompatibility = readPluginDshCompatibility();
    const contextGet = ctx.get;
    const profileContext = (contextGet('profileContext')
        ?? ctx.profileContext);
    const installAnchor = typeof profileContext?.installAnchor === 'string'
        ? profileContext.installAnchor
        : undefined;
    // Immutable for this process lifetime (upgrading DSH restarts the process).
    const hostVersion = readHostVersion({
        runtimeVersion: profileContext?.runtimeVersion,
        ...(installAnchor === undefined ? {} : { installAnchorPath: installAnchor }),
    });
    const storageDir = typeof profileContext?.home === 'string' && profileContext.home.trim() !== ''
        ? join(profileContext.home, 'storages')
        : undefined;
    if (pluginManifest.version === undefined) {
        // Not fatal — the card simply omits the version — but an install whose
        // manifest cannot be identified is worth a line in the log.
        ctx.logger.warn('web-auth: package manifest unreadable; the settings about card will omit the version');
        eventLog.record({
            source: 'service',
            level: 'warn',
            event: 'manifest_unreadable',
            message: '无法读取插件 package.json，关于卡片将省略版本号',
        });
    }
    // Whether the listener terminates TLS — the sole source for the cookie
    // audience spelling and the `Secure` attribute, mirroring upstream
    // (`ctx.get('webServer')?.protocol === 'https:'` in rpc-host). Read
    // structurally: the 0.2.0-line WebServer type has no `protocol`, where
    // this yields false and every cookie stays byte-identical to its HTTP form.
    const secure = webServer.protocol === 'https:';
    // The credentials service is owned by the credentials plugin; look it up
    // lazily (it may activate after web-auth) instead of declaring an inject,
    // so a missing service degrades to "no native cookie minting" rather than
    // taking the auth layer down.
    lookupCredentials = () => ctx.get('credentials');
    // Restrict an existing credential file (created by an earlier version that
    // followed the umask) to owner-only access before serving any traffic.
    hardenCredentialFilePermissions();
    // ── Session ledger and live-connection tracking ───────────────────────────
    //
    // New cookies carry a random session id in addition to the signed username
    // and expiry. The ledger stores only SHA-256(session id), device labels and
    // the absolute expiry, so a session can be revoked per device without
    // holding a reusable cookie value in the file. A cookie without the id is a
    // pre-ledger session and is still honoured until its signed expiry; it joins
    // the device list only after a controlled adoption (WebSocket handshake or
    // the access panel), which mints a ledger-backed cookie.
    const sessions = new SessionLedger(authStateFile('sessions'), {
        onWarning: (message) => { ctx.logger.warn('web-auth: %s', message); },
    });
    const invites = new LoginInviteStore();
    // Pairing requests are process-local like invitations: an activation owns
    // its pool and drops it on unload, and a restart starts empty.
    const pairing = new PairingRequestStore();
    ctx.effect(() => () => { pairing.clear(); }, 'web-auth: pairing requests');
    const deferredAdoptions = new Map();
    /**
     * Ids of loopback-adopted records that must never authenticate again, even
     * if a failed ledger write leaves the row behind and the loopback exemption
     * is later re-enabled. New loopback rows (after the flag is turned off)
     * receive fresh random ids and are unaffected.
     */
    const revokedLoopbackRecords = new Set();
    /**
     * Any loopback-origin row created before this instant is rejected even after
     * the switch is turned off again. It backs up `revokedLoopbackRecords` when
     * enumerating/revoking the ledger fails to persist.
     */
    let loopbackRevocationCutoff = -1;
    /**
     * Align the ledger with the current session-signing secret. When the
     * fingerprint changes (password/username change, `auth-reset`, credential
     * rebuild), every managed session is dropped, live WebSockets are closed
     * and any pending one-time invitation is cancelled.
     */
    const syncSessionSecret = () => {
        const secret = getSessionSecret();
        const next = secret === undefined ? undefined : secretFingerprint(secret);
        if (sessions.currentSecretFingerprint() === next)
            return;
        try {
            sessions.setSecretFingerprint(next);
        }
        finally {
            // The credential secret has rotated even when persisting the ledger
            // failed; never leave a live connection, invitation or approved pairing
            // request behind (a pairing approved under the old secret must not mint
            // a session under the new one).
            closeAllSessionConnections();
            invites.cancel();
            pairing.clear();
            deferredAdoptions.clear();
            revokedLoopbackRecords.clear();
            loopbackRevocationCutoff = -1;
            deviceHubBridge.clearPairings();
            deviceHubBridge.syncAll();
        }
    };
    /**
     * Verify the signed `dsh_sid` cookie and (for ledger-backed cookies) its
     * live ledger record.
     * @param req - incoming request.
     * @returns the username and optional ledger id, or undefined.
     */
    const readSessionIdentity = (req) => {
        const raw = parseSessionCookie(req);
        if (!raw)
            return undefined;
        const dot = raw.indexOf('.');
        if (dot === -1)
            return undefined;
        const payloadBase64 = raw.slice(0, dot);
        const signature = raw.slice(dot + 1);
        let payload;
        try {
            payload = Buffer.from(payloadBase64, 'base64url').toString('utf8');
        }
        catch {
            return undefined;
        }
        if (!verifySession(payload, signature))
            return undefined;
        let parsed;
        try {
            parsed = JSON.parse(payload);
        }
        catch {
            return undefined;
        }
        if (typeof parsed.u !== 'string' || typeof parsed.e !== 'number')
            return undefined;
        if (parsed.e < Math.floor(Date.now() / 1000))
            return undefined;
        if (parsed.s === undefined)
            return { username: parsed.u };
        if (typeof parsed.s !== 'string' || parsed.s === '')
            return undefined;
        const record = sessions.validate(parsed.s);
        if (record === undefined || record.username !== parsed.u)
            return undefined;
        // A loopback-adopted session must not outlive the loopback exemption that
        // justified it: once "require loopback login" is enabled it needs a real
        // password/invite/pairing login instead of the passive adoption cookie.
        if (record.origin === 'loopback' &&
            (getRequireLoopbackLogin() || record.createdAt < loopbackRevocationCutoff ||
                revokedLoopbackRecords.has(record.id)))
            return undefined;
        return { username: parsed.u, id: record.id };
    };
    /** Username carried by a valid session cookie, for legacy call sites. */
    const validateSessionCookie = (req) => readSessionIdentity(req)?.username;
    /** Whether a request is genuinely loopback-trusted or carries a valid session. */
    const isAuthorized = (req) => isTrustedOrigin(req) || readSessionIdentity(req) !== undefined;
    /** Remaining cookie Max-Age for a session with the given absolute expiry. */
    const sessionCookieMaxAge = (expiresAtMs) => Math.max(1, Math.ceil((expiresAtMs - Date.now()) / 1000));
    /** Remaining expiry (ms) of the signed cookie payload, for legacy caps. */
    const readSessionExpiryMs = (req) => {
        const raw = parseSessionCookie(req);
        if (raw === undefined)
            return undefined;
        const dot = raw.indexOf('.');
        if (dot === -1)
            return undefined;
        try {
            const parsed = JSON.parse(Buffer.from(raw.slice(0, dot), 'base64url').toString('utf8'));
            return typeof parsed.e === 'number' && Number.isFinite(parsed.e) ? parsed.e * 1000 : undefined;
        }
        catch {
            return undefined;
        }
    };
    /**
     * Create a ledger-backed session and sign its cookie value.
     * @param req - request whose User-Agent labels the device.
     * @param username - authenticated administrator.
     * @param origin - mark adopted sessions (legacy/loopback) in the ledger.
     * @param expiresAtMs - optional cap (a legacy cookie must not be renewed past its own expiry).
     * @param deferred - true for a WebSocket handshake session not yet delivered.
     * @returns cookie payload value, raw session id and stored record id.
     */
    const issueManagedSession = (req, username, origin, expiresAtMs, deferred = false) => {
        syncSessionSecret();
        const now = Date.now();
        const nowSec = Math.floor(now / 1000);
        const maxExp = nowSec + getSessionMaxAgeSec();
        const exp = expiresAtMs !== undefined
            ? Math.max(nowSec + 1, Math.min(maxExp, Math.floor(expiresAtMs / 1000)))
            : maxExp;
        const { sessionId, record } = sessions.create({
            username,
            expiresAt: exp * 1000,
            ...parseDeviceHeaders(req.headers),
            ...(origin !== undefined ? { origin } : {}),
            ...(deferred ? { deferred: true } : {}),
        });
        deviceHubBridge.syncSession(record);
        const payload = JSON.stringify({ u: username, e: exp, s: sessionId });
        const signature = signSession(payload);
        if (signature === undefined)
            throw new Error('web-auth: session signing secret is unavailable');
        return {
            raw: `${Buffer.from(payload, 'utf8').toString('base64url')}.${signature}`,
            sessionId,
            recordId: record.id,
            expiresAt: exp * 1000,
        };
    };
    /** Backwards-compatible cookie-only form used by login/invite/pairing flows. */
    const createSessionCookie = (req, username) => issueManagedSession(req, username).raw;
    /**
     * Whether an authorized caller still lacks a ledger-backed session.
     *
     * A valid legacy `{u,e}` cookie can be promoted to a managed session for the
     * same administrator; a loopback-trusted browser can be promoted for the
     * current administrator. Managed sessions and other callers return undefined.
     * Loopback adoption requires same-origin/browser evidence so cross-site pages
     * cannot trigger it: `fetch` requires a same-origin browser fetch
     * (Sec-Fetch-Mode/Site or Origin), `upgrade` a same-origin WebSocket Origin.
     * These headers are heuristics, not identity proof — loopback trust itself is
     * the boundary, and local scripts can forge them.
     * @param req - incoming request.
     * @param hint - which browser evidence to require.
     * @returns adoption identity, or undefined when nothing should happen.
     */
    const adoptableSession = (req, hint) => {
        try {
            // Detect an external auth-reset/rotation before reusing deferred sessions.
            syncSessionSecret();
        }
        catch (error) {
            ctx.logger.warn('web-auth: session adoption skipped (ledger alignment failed): %s', error instanceof Error ? error.message : String(error));
            return undefined;
        }
        const identity = readSessionIdentity(req);
        const admin = getUsername();
        if (admin === undefined)
            return undefined;
        if (identity !== undefined) {
            if (identity.id !== undefined)
                return undefined;
            if (identity.username !== admin)
                return undefined;
            return { username: identity.username, mode: 'legacy' };
        }
        if (!isTrustedOrigin(req))
            return undefined;
        if (hint === 'fetch') {
            const site = req.headers['sec-fetch-site'];
            const mode = req.headers['sec-fetch-mode'];
            if (typeof site === 'string') {
                const normalized = site.trim().toLowerCase();
                if (normalized !== 'same-origin' && normalized !== 'none')
                    return undefined;
                if (mode !== 'cors' && mode !== 'same-origin')
                    return undefined;
            }
            else if (typeof req.headers.origin !== 'string') {
                return undefined;
            }
            if (!isSameOriginRequest(req, startupPublicUrl(), secure ? 'https:' : undefined))
                return undefined;
        }
        else {
            // WebSocket handshakes from browsers always carry Origin; requiring it
            // rejects cross-site pages and header-less local scripts.
            if (typeof req.headers.origin !== 'string')
                return undefined;
            if (!isSameOriginRequest(req, startupPublicUrl(), secure ? 'https:' : undefined))
                return undefined;
        }
        return { username: admin, mode: 'loopback' };
    };
    /** Swap the request's `dsh_sid` cookie so downstream handlers see the managed identity. */
    const replaceRequestSessionCookie = (req, raw) => {
        const existing = req.headers.cookie;
        const kept = existing === undefined
            ? []
            : existing.split(';').map(part => part.trim()).filter((part) => {
                const at = part.indexOf('=');
                return part !== '' && (at === -1 || part.slice(0, at).trim() !== SESSION_COOKIE);
            });
        req.headers.cookie = [...kept, `${SESSION_COOKIE}=${raw}`].join('; ');
    };
    /** Record a one-time session adoption in the event log (no cookie material). */
    const recordSessionAdoption = (req, adoption) => {
        ctx.logger.info('web-auth: adopted %s session for %s (from %s)', adoption.mode, adoption.username, clientIp(req) ?? 'unknown');
        eventLog.record({
            source: 'auth',
            level: 'info',
            event: 'session_adopted',
            message: adoption.mode === 'legacy' ? '已将旧版会话升级为受管会话' : '已将本机免登录浏览器纳入受管会话',
            meta: { username: adoption.username, ip: clientIp(req) ?? 'unknown', mode: adoption.mode },
        });
    };
    const adoptionKey = (req, adoption) => {
        if (adoption.mode === 'legacy') {
            const raw = parseSessionCookie(req);
            if (raw === undefined)
                return undefined;
            return `legacy:${createHash('sha256').update(raw).digest('hex')}`;
        }
        const address = normalizePairingSourceIp(clientIp(req)) ?? '';
        if (address === '')
            return undefined;
        const userAgent = req.headers['user-agent'] ?? '';
        return `loopback:${address}:${createHash('sha256').update(userAgent).digest('hex')}`;
    };
    const pruneDeferredAdoptions = () => {
        const loopbackBlocked = getRequireLoopbackLogin();
        for (const [key, deferred] of deferredAdoptions) {
            if (loopbackBlocked && key.startsWith('loopback:')) {
                deferredAdoptions.delete(key);
                continue;
            }
            if (sessions.validate(deferred.sessionId) === undefined)
                deferredAdoptions.delete(key);
        }
    };
    /** Drop every adoption binding pointing at a revoked/replaced record. */
    const forgetAdoptionBinding = (recordId) => {
        for (const [key, deferred] of deferredAdoptions) {
            if (deferred.recordId === recordId)
                deferredAdoptions.delete(key);
        }
    };
    /**
     * Bind an upgrading browser to a ledger session before a cookie can be
     * delivered (reusing the existing deferred entry when still valid).
     * @param req - WebSocket upgrade request.
     * @param adoption - adoption identity for this caller.
     * @returns the deferred session, or undefined when it cannot be created.
     */
    const deferManagedSession = (req, adoption) => {
        const key = adoptionKey(req, adoption);
        if (key === undefined)
            return undefined;
        pruneDeferredAdoptions();
        const existing = deferredAdoptions.get(key);
        if (existing !== undefined) {
            const record = sessions.validate(existing.sessionId);
            if (record !== undefined && record.username === adoption.username)
                return existing;
            deferredAdoptions.delete(key);
        }
        try {
            const legacyCap = adoption.mode === 'legacy' ? readSessionExpiryMs(req) : undefined;
            const created = issueManagedSession(req, adoption.username, adoption.mode, legacyCap, true);
            const deferred = {
                raw: created.raw,
                sessionId: created.sessionId,
                recordId: created.recordId,
            };
            deferredAdoptions.set(key, deferred);
            recordSessionAdoption(req, adoption);
            return deferred;
        }
        catch (error) {
            ctx.logger.warn('web-auth: deferred session adoption failed: %s', error instanceof Error ? error.message : String(error));
            return undefined;
        }
    };
    /**
     * Promote an eligible caller to a managed session and return its Set-Cookie
     * value. The request cookie is updated in place so later handlers of the same
     * request observe the managed identity. A session deferred by an earlier
     * WebSocket upgrade is reused and its cookie delivered here.
     * @param req - incoming request.
     * @param hint - browser evidence required for cookie-less loopback callers.
     * @returns the Set-Cookie header value, or undefined when not adopted.
     */
    const adoptManagedSession = (req, hint) => {
        const adoption = adoptableSession(req, hint);
        if (adoption === undefined)
            return undefined;
        pruneDeferredAdoptions();
        const key = adoptionKey(req, adoption);
        if (key !== undefined) {
            const deferred = deferredAdoptions.get(key);
            if (deferred !== undefined) {
                const record = sessions.validate(deferred.sessionId);
                if (record !== undefined && record.username === adoption.username) {
                    // The browser now owns this cookie; keep the row across restarts
                    // instead of treating it as an undelivered handshake placeholder.
                    // Keep the key→record binding too: a browser that cannot store the
                    // cookie (or reconnects before writing it) must reuse this row
                    // instead of creating a duplicate one.
                    try {
                        if (record.deferred === true)
                            sessions.markDelivered(record.id);
                        const delivered = sessions.get(record.id);
                        if (delivered !== undefined)
                            deviceHubBridge.syncSession(delivered);
                    }
                    catch (error) {
                        // Do not hand out a cookie whose delivered state could not be
                        // recorded; the pending binding stays available for a retry.
                        ctx.logger.warn('web-auth: failed to persist deferred session delivery: %s', error instanceof Error ? error.message : String(error));
                        return undefined;
                    }
                    replaceRequestSessionCookie(req, deferred.raw);
                    return sessionCookieSet(deferred.raw, secure, sessionCookieMaxAge(record.expiresAt));
                }
                deferredAdoptions.delete(key);
            }
        }
        try {
            const legacyCap = adoption.mode === 'legacy' ? readSessionExpiryMs(req) : undefined;
            const created = issueManagedSession(req, adoption.username, adoption.mode, legacyCap);
            // Remember the binding even for a direct first-time adoption: repeated
            // cookie-less loopback requests (or an old cookie that was not replaced)
            // must land on the same ledger row rather than minting a new one.
            if (key !== undefined) {
                deferredAdoptions.set(key, {
                    raw: created.raw,
                    sessionId: created.sessionId,
                    recordId: created.recordId,
                });
            }
            replaceRequestSessionCookie(req, created.raw);
            recordSessionAdoption(req, adoption);
            return sessionCookieSet(created.raw, secure, sessionCookieMaxAge(created.expiresAt));
        }
        catch (error) {
            // Losing a ledger write must not turn a valid API request into an error;
            // the caller simply stays unmanaged for this request.
            ctx.logger.warn('web-auth: session adoption failed: %s', error instanceof Error ? error.message : String(error));
            return undefined;
        }
    };
    /** Session ids with one or more live WebSocket upgrades. */
    const sessionSockets = new Map();
    const trackSessionSocket = (sessionId, rawSocket) => {
        const socket = rawSocket;
        if (socket.destroyed === true || typeof socket.once !== 'function')
            return;
        let set = sessionSockets.get(sessionId);
        if (set === undefined) {
            set = new Set();
            sessionSockets.set(sessionId, set);
        }
        set.add(socket);
        syncHubSessionOnline(sessionId);
        socket.once('close', () => {
            const current = sessionSockets.get(sessionId);
            if (current === undefined)
                return;
            current.delete(socket);
            if (current.size === 0)
                sessionSockets.delete(sessionId);
            syncHubSessionOnline(sessionId);
        });
    };
    const closeSessionConnections = (sessionId) => {
        const set = sessionSockets.get(sessionId);
        if (set === undefined)
            return;
        sessionSockets.delete(sessionId);
        for (const socket of set) {
            try {
                socket.destroy?.();
            }
            catch {
                // Revocation is already committed; a failing close must not undo it.
            }
        }
    };
    const closeAllSessionConnections = () => {
        for (const sessionId of [...sessionSockets.keys()])
            closeSessionConnections(sessionId);
    };
    const isSessionOnline = (id) => (sessionSockets.get(id)?.size ?? 0) > 0;
    /** Optional bridge into DSH's official `deviceHub` directory. */
    const deviceHubBridge = new DeviceHubBridge({
        isSecure: () => secure,
        listSessions: () => sessions.list(),
        isOnline: (id) => isSessionOnline(id),
        revokeSession: (id) => {
            const target = sessions.get(id);
            if (target === undefined || target.origin === 'loopback')
                return false;
            const removed = sessions.revoke(id);
            if (!removed)
                return false;
            forgetAdoptionBinding(id);
            closeSessionConnections(id);
            deviceHubBridge.removeSession(id);
            ctx.logger.info('web-auth: session %s revoked via deviceHub', id.slice(0, 8));
            eventLog.record({
                source: 'auth',
                level: 'info',
                event: 'device_revoked',
                message: '已通过官方设备目录退出设备登录',
            });
            return true;
        },
        onWarning: (message, error) => {
            ctx.logger.warn('web-auth: %s%s', message, error === undefined ? '' : `: ${error instanceof Error ? error.message : String(error)}`);
        },
        onLogoutFailed: (failure, cause) => {
            eventLog.record({
                source: 'auth',
                level: 'warn',
                event: 'device_hub_logout_failed',
                message: '官方设备目录退登回调失败',
                meta: { reason: cause instanceof Error ? cause.message : failure.code },
            });
        },
    });
    // Optional injection: never alter `export const inject` or `cordis.patch.yml`.
    if (typeof ctx.inject === 'function') {
        let fallbackDetach;
        let fallbackRegistered = false;
        ctx.inject(['deviceHub', 'connection'], (scope) => {
            if (scope.deviceHub === undefined || scope.connection === undefined)
                return;
            const detach = deviceHubBridge.attach(scope.deviceHub, scope.connection);
            if (typeof scope.effect === 'function') {
                scope.effect(() => detach, 'web-auth: deviceHub bridge');
            }
            else {
                fallbackDetach?.();
                fallbackDetach = detach;
                if (!fallbackRegistered) {
                    fallbackRegistered = true;
                    ctx.effect(() => () => {
                        fallbackDetach?.();
                        fallbackDetach = undefined;
                    }, 'web-auth: deviceHub bridge');
                }
            }
        });
    }
    const syncHubSessionOnline = (sessionId) => {
        const record = sessions.get(sessionId);
        if (record !== undefined)
            deviceHubBridge.syncSession(record);
    };
    /**
     * Revoke and close every deferred session bound to the current browser
     * identity (legacy cookie digest and/or loopback address + User-Agent).
     * Used on logout so a browser that only reconnected its WebSocket is fully
     * signed out rather than leaving a live tracked session behind.
     * @param req - logout request.
     */
    const revokeDeferredSessionsForRequest = (req) => {
        const identity = readSessionIdentity(req);
        const keys = new Set();
        if (identity !== undefined && identity.id === undefined) {
            const key = adoptionKey(req, { username: identity.username, mode: 'legacy' });
            if (key !== undefined)
                keys.add(key);
        }
        if (isTrustedOrigin(req)) {
            const key = adoptionKey(req, { username: getUsername() ?? '', mode: 'loopback' });
            if (key !== undefined)
                keys.add(key);
        }
        for (const key of keys) {
            const deferred = deferredAdoptions.get(key);
            if (deferred === undefined)
                continue;
            deferredAdoptions.delete(key);
            try {
                sessions.revoke(deferred.recordId);
            }
            catch (error) {
                deferredAdoptions.set(key, deferred);
                throw error;
            }
            forgetAdoptionBinding(deferred.recordId);
            closeSessionConnections(deferred.recordId);
        }
    };
    /**
     * Drop every loopback-adopted session when "require loopback login" becomes
     * active; while the flag is on readSessionIdentity also rejects them, so a
     * failed ledger write cannot leave them usable.
     */
    const revokeLoopbackAdoptionSessions = () => {
        loopbackRevocationCutoff = Math.max(loopbackRevocationCutoff, Date.now());
        for (const record of sessions.list()) {
            if (record.origin !== 'loopback')
                continue;
            // Mark first: a failed disk write must not let the row back in.
            revokedLoopbackRecords.add(record.id);
            try {
                sessions.revoke(record.id);
            }
            catch (error) {
                ctx.logger.warn('web-auth: failed to revoke loopback session: %s', error instanceof Error ? error.message : String(error));
            }
            forgetAdoptionBinding(record.id);
            closeSessionConnections(record.id);
        }
        for (const [key, deferred] of [...deferredAdoptions]) {
            if (!key.startsWith('loopback:'))
                continue;
            deferredAdoptions.delete(key);
            try {
                sessions.revoke(deferred.recordId);
            }
            catch (error) {
                ctx.logger.warn('web-auth: failed to revoke deferred loopback session: %s', error instanceof Error ? error.message : String(error));
            }
            closeSessionConnections(deferred.recordId);
        }
    };
    /**
     * Drop legacy-cookie rows that only ever existed as a WebSocket handshake
     * placeholder. The deferred map is process memory, so after a restart such a
     * row can no longer be matched to the browser's old cookie; leaving it would
     * produce a duplicate offline device next to the re-adopted one. The old
     * cookie itself stays valid and the browser re-adopts on its next handshake.
     */
    const revokePendingLegacyDeferredSessions = () => {
        for (const record of sessions.list()) {
            if (record.origin !== 'legacy' || record.deferred !== true)
                continue;
            try {
                sessions.revoke(record.id);
            }
            catch (error) {
                ctx.logger.warn('web-auth: failed to revoke pending legacy session: %s', error instanceof Error ? error.message : String(error));
            }
            forgetAdoptionBinding(record.id);
            closeSessionConnections(record.id);
        }
    };
    // Align the ledger only after the helpers referenced by a rotation-triggered
    // cleanup are initialised (syncSessionSecret is also called by the helpers
    // above at request time, which is always after this point).
    try {
        syncSessionSecret();
    }
    catch (error) {
        // A read-only/damaged ledger must not take the whole auth plugin down at
        // startup; the in-memory state is already cleared and session creation
        // will keep reporting write failures instead of issuing untracked cookies.
        ctx.logger.warn('web-auth: failed to align session ledger with the signing secret: %s', error instanceof Error ? error.message : String(error));
    }
    // Passive loopback rows are cheap to recreate (the browser re-adopts on its
    // next handshake or panel open) and must never outlive a restart: drop any
    // left over from a previous run, whether or not the exemption is on. A
    // failed ledger write must not abort plugin activation; the rows remain
    // rejectable through `readSessionIdentity` while the loopback switch is on,
    // and startup tries again next time.
    try {
        revokeLoopbackAdoptionSessions();
    }
    catch (error) {
        ctx.logger.warn('web-auth: failed to prune loopback sessions at startup: %s', error instanceof Error ? error.message : String(error));
    }
    try {
        revokePendingLegacyDeferredSessions();
    }
    catch (error) {
        ctx.logger.warn('web-auth: failed to prune pending legacy sessions at startup: %s', error instanceof Error ? error.message : String(error));
    }
    /** Advertised root, if the startup supplied `--public-url`. */
    const startupPublicUrl = () => {
        const startup = ctx.get(WEB_STARTUP_SERVICE);
        return typeof startup?.publicUrl === 'string' && startup.publicUrl !== '' ? startup.publicUrl : undefined;
    };
    /**
     * Validate the shared CSRF/content-type contract for our mutating JSON
     * endpoints. Does not authenticate the caller: routes outside `/api/auth/*`
     * are already behind the session wrapper and upstream auth, while the
     * anonymous invite redemption performs its own token check.
     * @param req - incoming request.
     * @param res - response to answer on failure.
     * @returns true when the request is a same-origin JSON POST.
     */
    const requireJsonPost = (req, res) => {
        if (req.method !== 'POST') {
            res.writeHead(405, { allow: 'POST' });
            res.end();
            return false;
        }
        if (!isJsonContentType(req.headers['content-type'])) {
            jsonResponse(res, 415, { error: 'content-type must be application/json' });
            return false;
        }
        if (!isSameOriginRequest(req, startupPublicUrl(), secure ? 'https:' : undefined)) {
            jsonResponse(res, 403, { error: 'forbidden' });
            return false;
        }
        return true;
    };
    /**
     * Issue the managed session and bridged native cookie for an approved
     * pairing applicant. Always goes through `createSessionCookie` so the
     * session enters the ledger and can be listed and revoked like any other.
     * @param req - the applicant's polling request (cookie audience and device label).
     * @param username - current administrator name.
     * @returns the `Set-Cookie` header values to attach to the response.
     */
    const issuePairingCookies = async (req, username, stillWanted) => {
        // Align and re-check around the only await. The synchronous session
        // creation happens after the final guard, so a cancellation, expiry or
        // credential rotation during minting cannot leave an orphan session.
        syncSessionSecret();
        if (!stillWanted())
            return undefined;
        const native = await mintBrowserCookie(req, secure);
        syncSessionSecret();
        if (!stillWanted())
            return undefined;
        const cookie = createSessionCookie(req, username);
        const cookies = [sessionCookieSet(cookie, secure)];
        if (native !== undefined)
            cookies.push(native);
        return cookies;
    };
    /**
     * Map a failed anonymous pairing request to its JSON status response.
     * @param req - the request, for the audit trail.
     * @param res - the response.
     * @param action - human-readable operation label for the log.
     * @param error - the caught failure.
     */
    const pairingRouteFailure = (req, res, action, error) => {
        if (isBodyTooLarge(error)) {
            pairingResponse(res, 413, { status: 'invalid' }, { connection: 'close' });
            return;
        }
        if (error instanceof SyntaxError) {
            pairingResponse(res, 400, { status: 'invalid' });
            return;
        }
        ctx.logger.warn('web-auth: %s: %s', action, error instanceof Error ? error.message : String(error));
        eventLog.record({
            source: 'auth',
            level: 'error',
            event: 'pairing_route_error',
            message: action,
            meta: {
                ip: clientIp(req) ?? 'unknown',
                reason: error instanceof Error ? error.message : String(error),
            },
        });
        pairingResponse(res, 500, { status: 'unavailable' });
    };
    /**
     * Routes that must stay anonymous: the login page, our own auth API, and
     * upstream's DeepSeek-account OAuth callback.
     *
     * The callback is registered by `@deepseek-ai/dsh-deepseek-account-platform`
     * (base bundle) for the duration of one sign-in attempt, at
     * `${origin}/oauth/callback`. It arrives as a cross-site top-level
     * navigation from the provider: our `dsh_sid` is `SameSite=Lax` so it
     * survives that hop, but a browser that never held the session (link opened
     * elsewhere, cookies cleared, a different container) would be redirected to
     * `/login` and the authorization code lost with it. The route is bound to a
     * single-use `state` + PKCE verifier held in memory and exists only while an
     * attempt is in flight, so leaving it anonymous adds no reachable surface.
     */
    const isPublicRoute = (path) => path === '/login' || path === '/oauth/callback' || path.startsWith('/api/auth/');
    /**
     * Registration-time mirror of `isPublicRoute` for dsh 0.2.3+.
     *
     * That line resolves a per-route admission policy before dispatch, defaulting
     * an omitted `auth` to `'required'`, and refuses a request WITHOUT a live
     * Peer before the route (ours included) ever runs. A public route that only
     * our wrapper keeps open would therefore be refused upstream first — the
     * login page itself answers 401 and nobody can ever authenticate.
     *
     * The literal is spelled out in the return type, not just inferred: with a
     * bare `<T extends object>(route: T): T` a typo (`'anon'`) compiles clean and
     * silently re-arms `'required'`, locking every client out of the login page.
     * The extra property is simply unread on the 0.2.2 line, so one object
     * serves both eras.
     */
    const publicAuth = (route) => {
        if (!isPublicRoute(route.path))
            return route;
        // Annotated on purpose: this is what makes a typo ('anon') a type error
        // instead of a silently re-armed 'required' policy.
        const anonymous = { ...route, auth: 'anonymous' };
        return anonymous;
    };
    // ── 1. Register the login page route ──────────────────────────────────────
    ctx.effect(() => webServer.register(publicAuth({
        kind: 'exact',
        path: '/login',
        handler: (req, res) => {
            res.writeHead(200, {
                'content-type': 'text/html; charset=utf-8',
                'accept-ch': BROWSER_DEVICE_HINTS,
                'vary': 'Accept-Language, X-DSH-Locale',
            });
            res.end(renderLoginPageHtml(resolveRequestLocale(req.headers)));
        },
    })), 'web-auth: /login route');
    // ── 2. Register auth API endpoints ────────────────────────────────────────
    const authEndpoints = [
        {
            kind: 'exact',
            path: '/api/auth/status',
            handler: async (req, res) => {
                const registered = hasCredentials();
                // Two independent facts, because `authenticated` alone cannot express
                // them: does this caller *hold* a session, and is it merely waved
                // through by loopback trust? A local browser on a default deployment
                // is trusted without any cookie, so it is authorized but not signed
                // in — "退出登录" has nothing to revoke there, and the tab has to say
                // so instead of showing a signed-in identity.
                const identity = readSessionIdentity(req);
                const trusted = isTrustedOrigin(req);
                // A loopback-adopted session is a passive device record: while loopback
                // trust is active it must not turn "本机地址免登录" into "当前登录", and
                // must not offer a logout that loopback trust would immediately undo.
                const record = identity?.id !== undefined ? sessions.get(identity.id) : undefined;
                const passiveLoopback = trusted && record?.origin === 'loopback';
                const session = identity !== undefined && !passiveLoopback ? identity.username : undefined;
                const authenticated = session !== undefined || trusted;
                // A session names its own user. A trusted caller holding none gets the
                // stored admin name — that is the account that exists, not an identity
                // this caller proved.
                const username = session ?? (trusted ? getUsername() : undefined);
                jsonResponse(res, 200, {
                    registered,
                    authenticated,
                    session: session !== undefined,
                    trusted,
                    username,
                });
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/about',
            handler: (req, res) => {
                // The settings tab's about card. Anonymous like the rest of
                // `/api/auth/*`: the payload is the installed package version and its
                // public repository, which anyone can read from the registry — and
                // the tab may be rendered before any session exists (loopback trust).
                // Read from the running package's own manifest (see
                // `plugin-manifest.ts`), so the card reports what this server runs even
                // if the browser holds a cached client bundle.
                if (req.method !== 'GET') {
                    res.writeHead(405);
                    res.end();
                    return;
                }
                jsonResponse(res, 200, {
                    version: pluginManifest.version,
                    repository: pluginManifest.repository,
                    ...(hostVersion === undefined ? {} : { hostVersion }),
                }, {
                    // The card exists to report the *running* version even across a
                    // cached client bundle; a cached answer would defeat that. Nothing
                    // makes this response heuristically cacheable today, but saying so
                    // explicitly keeps a proxy or a future header change from inventing
                    // a stale version.
                    'cache-control': 'no-store',
                });
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/register',
            handler: async (req, res) => {
                if (req.method !== 'POST') {
                    res.writeHead(405);
                    res.end();
                    return;
                }
                try {
                    const body = await parseBody(req);
                    const username = typeof body.username === 'string' ? normalizeUsername(body.username) : '';
                    const password = typeof body.password === 'string' ? body.password : '';
                    if (!username || !password) {
                        jsonResponse(res, 400, { error: reqText(req, '请输入用户名和密码', 'Please enter a username and password.') });
                        return;
                    }
                    if (password.length < MIN_PASSWORD_LENGTH) {
                        jsonResponse(res, 400, { error: reqText(req, `密码至少 ${MIN_PASSWORD_LENGTH} 个字符`, `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`) });
                        return;
                    }
                    if (hasCredentials()) {
                        jsonResponse(res, 400, { error: reqText(req, '管理员账号已设置，不能重复注册', 'An administrator account is already registered.') });
                        return;
                    }
                    registerCredentials(username, password);
                    ctx.logger.info('web-auth: administrator registered (%s)', username);
                    eventLog.record({
                        source: 'auth',
                        level: 'info',
                        event: 'register_ok',
                        message: '已注册管理员账号',
                        meta: { username },
                    });
                    // Create a session cookie for the newly registered user. The
                    // first-use secret rotation cancels stray invitations and closes
                    // any sockets left by an earlier credential set.
                    const cookie = createSessionCookie(req, username);
                    const cookies = [sessionCookieSet(cookie, secure)];
                    const native = await mintBrowserCookie(req, secure);
                    if (native !== undefined)
                        cookies.push(native);
                    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': cookies });
                    res.end(JSON.stringify({ ok: true }));
                }
                catch (error) {
                    if (isBodyTooLarge(error)) {
                        jsonResponse(res, 413, { error: reqText(req, '请求体过大', 'Request body is too large.') });
                        return;
                    }
                    if (isAlreadyRegistered(error)) {
                        // Raced another concurrent registration that won
                        jsonResponse(res, 409, { error: reqText(req, '管理员账号已设置，不能重复注册', 'An administrator account is already registered.') });
                        return;
                    }
                    ctx.logger.warn('web-auth: register failed: %s', error instanceof Error ? error.message : String(error));
                    eventLog.record({
                        source: 'auth',
                        level: 'warn',
                        event: 'register_failed',
                        message: '注册管理员账号失败',
                        meta: { reason: error instanceof Error ? error.message : String(error) },
                    });
                    jsonResponse(res, 500, { error: reqText(req, '服务器内部错误', 'Internal server error.') });
                }
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/login',
            handler: async (req, res) => {
                if (req.method !== 'POST') {
                    res.writeHead(405);
                    res.end();
                    return;
                }
                try {
                    pruneLoginFailures();
                    const globalBackoff = isGloballyLockedOut(req);
                    if (isLockedOut(req) || globalBackoff) {
                        ctx.logger.warn('web-auth: login rate-limited (%s, from %s)', globalBackoff ? 'global backoff' : 'client lockout', clientIp(req) ?? 'unknown');
                        eventLog.record({
                            source: 'auth',
                            level: 'warn',
                            event: 'login_rate_limited',
                            message: '登录请求被限流',
                            meta: {
                                ip: clientIp(req) ?? 'unknown',
                                reason: globalBackoff ? 'global backoff' : 'client lockout',
                            },
                        });
                        rateLimitedResponse(req, res);
                        return;
                    }
                    const body = await parseBody(req);
                    const username = typeof body.username === 'string' ? normalizeUsername(body.username) : '';
                    const password = typeof body.password === 'string' ? body.password : '';
                    if (!username || !password) {
                        jsonResponse(res, 400, { error: reqText(req, '请输入用户名和密码', 'Please enter a username and password.') });
                        return;
                    }
                    // The puzzle sits in front of the credential check, and a rejection
                    // is counted as a login failure: that is what ties solving it to the
                    // limiters above (a wrong drop costs a fresh puzzle *and* one of the
                    // five attempts).
                    if (getSlideVerification()) {
                        const verdict = verifySlider(clientIp(req), typeof body.challengeId === 'string' ? body.challengeId : '', typeof body.challengeAnswer === 'string' ? body.challengeAnswer : '');
                        if (!verdict.ok) {
                            recordLoginFailure(req);
                            ctx.logger.warn('web-auth: slider rejected (%s, from %s)', verdict.reason, clientIp(req) ?? 'unknown');
                            eventLog.record({
                                source: 'auth',
                                level: 'warn',
                                event: 'slider_rejected',
                                message: '滑块拼图验证未通过',
                                meta: { ip: clientIp(req) ?? 'unknown', reason: verdict.reason },
                            });
                            // `challengeExpired` is the page's cue to fetch a new puzzle: the
                            // challenge was consumed by this attempt, whatever the reason.
                            jsonResponse(res, 400, { error: reqText(req, CHALLENGE_REJECTED_ZH, CHALLENGE_REJECTED_EN), challengeExpired: true });
                            return;
                        }
                    }
                    if (!validateCredentials(username, password)) {
                        recordLoginFailure(req);
                        ctx.logger.warn('web-auth: login failed (from %s)', clientIp(req) ?? 'unknown');
                        eventLog.record({
                            source: 'auth',
                            level: 'warn',
                            event: 'login_failed',
                            message: '登录失败',
                            meta: { ip: clientIp(req) ?? 'unknown' },
                        });
                        jsonResponse(res, 401, { error: reqText(req, '用户名或密码错误', 'Invalid username or password.') });
                        return;
                    }
                    recordLoginSuccess(req);
                    ctx.logger.info('web-auth: login ok (%s, from %s)', username, clientIp(req) ?? 'unknown');
                    eventLog.record({
                        source: 'auth',
                        level: 'info',
                        event: 'login_ok',
                        message: '登录成功',
                        meta: { username, ip: clientIp(req) ?? 'unknown' },
                    });
                    const cookie = createSessionCookie(req, username);
                    const cookies = [sessionCookieSet(cookie, secure)];
                    const native = await mintBrowserCookie(req, secure);
                    if (native !== undefined)
                        cookies.push(native);
                    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': cookies });
                    res.end(JSON.stringify({ ok: true }));
                }
                catch (error) {
                    if (isBodyTooLarge(error)) {
                        jsonResponse(res, 413, { error: reqText(req, '请求体过大', 'Request body is too large.') });
                        return;
                    }
                    ctx.logger.warn('web-auth: login failed: %s', error instanceof Error ? error.message : String(error));
                    eventLog.record({
                        source: 'auth',
                        level: 'error',
                        event: 'login_error',
                        message: '登录处理异常',
                        meta: {
                            ip: clientIp(req) ?? 'unknown',
                            reason: error instanceof Error ? error.message : String(error),
                        },
                    });
                    jsonResponse(res, 500, { error: reqText(req, '服务器内部错误', 'Internal server error.') });
                }
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/invite/redeem',
            handler: async (req, res) => {
                if (!requireJsonPost(req, res))
                    return;
                // Intentionally check only the per-IP lock here: an owner-issued
                // one-time invitation is a recovery path and must not be blocked by
                // the global password-guessing penalty. Failed attempts still advance
                // the shared counters below.
                if (isLockedOut(req)) {
                    rateLimitedResponse(req, res);
                    return;
                }
                try {
                    // Align the ledger before trusting an invitation: the CLI
                    // `auth-reset` rotates the credentials file without a request, and
                    // an invitation issued before that rotation must not mint a session
                    // under the new signing secret.
                    syncSessionSecret();
                    pruneLoginFailures();
                    const body = await parseBody(req);
                    const username = getUsername();
                    if (username === undefined) {
                        jsonResponse(res, 409, { error: reqText(req, '尚未设置管理员账号', 'No administrator account is registered yet.') }, { 'cache-control': 'no-store' });
                        return;
                    }
                    const token = typeof body.token === 'string' ? body.token : '';
                    const verdict = token === '' ? 'invalid' : invites.redeem(token);
                    if (verdict !== 'ok') {
                        recordLoginFailure(req);
                        ctx.logger.warn('web-auth: login invitation rejected (%s, from %s)', verdict, clientIp(req) ?? 'unknown');
                        eventLog.record({
                            source: 'auth',
                            level: 'warn',
                            event: 'invite_redeem_failed',
                            message: '一次性登录邀请兑换失败',
                            meta: { ip: clientIp(req) ?? 'unknown', reason: verdict },
                        });
                        jsonResponse(res, 401, { error: reqText(req, '登录邀请无效或已过期', 'This login invitation is invalid or expired.') }, { 'cache-control': 'no-store' });
                        return;
                    }
                    const cookie = createSessionCookie(req, username);
                    const cookies = [sessionCookieSet(cookie, secure)];
                    const native = await mintBrowserCookie(req, secure);
                    if (native !== undefined)
                        cookies.push(native);
                    recordLoginSuccess(req);
                    ctx.logger.info('web-auth: login invitation redeemed (%s, from %s)', username, clientIp(req) ?? 'unknown');
                    eventLog.record({
                        source: 'auth',
                        level: 'info',
                        event: 'invite_redeemed',
                        message: '已通过一次性登录邀请登录',
                        meta: { username, ip: clientIp(req) ?? 'unknown' },
                    });
                    res.writeHead(200, {
                        'content-type': 'application/json',
                        'cache-control': 'no-store',
                        'set-cookie': cookies,
                    });
                    res.end(JSON.stringify({ ok: true }));
                }
                catch (error) {
                    if (isBodyTooLarge(error)) {
                        jsonResponse(res, 413, { error: reqText(req, '请求体过大', 'Request body is too large.') });
                        return;
                    }
                    ctx.logger.warn('web-auth: invitation redemption failed: %s', error instanceof Error ? error.message : String(error));
                    eventLog.record({
                        source: 'auth',
                        level: 'error',
                        event: 'invite_redeem_error',
                        message: '一次性登录邀请兑换异常',
                        meta: { ip: clientIp(req) ?? 'unknown', reason: error instanceof Error ? error.message : String(error) },
                    });
                    jsonResponse(res, 500, { error: reqText(req, '服务器内部错误', 'Internal server error.') });
                }
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/logout',
            handler: async (req, res) => {
                // Clear our session cookie, and the native browser-auth cookie for
                // this authority (its name is derivable without the secret). The
                // native cookie alone cannot restore access — our wrapper rejects
                // any request without a valid `dsh_sid` — but clearing it keeps the
                // browser consistent with the signed-out state.
                let identity;
                let revokedManaged = false;
                try {
                    // An external auth-reset does not run through this process; align
                    // first so deferred sessions and sockets from the old secret are
                    // dropped before deciding what this logout request still owns.
                    syncSessionSecret();
                    identity = readSessionIdentity(req);
                    if (identity?.id !== undefined) {
                        sessions.revoke(identity.id);
                        forgetAdoptionBinding(identity.id);
                        deviceHubBridge.removeSession(identity.id);
                        revokedManaged = true;
                    }
                    // A browser whose legacy cookie only upgraded on a WebSocket
                    // handshake still owns a deferred session; logout must revoke and
                    // close it even though the request itself carries no managed id.
                    revokeDeferredSessionsForRequest(req);
                }
                catch (error) {
                    if (revokedManaged && identity?.id !== undefined)
                        closeSessionConnections(identity.id);
                    ctx.logger.warn('web-auth: failed to persist session revocation on logout: %s', error instanceof Error ? error.message : String(error));
                    jsonResponse(res, 500, { error: reqText(req, '退出登录失败，请重试', 'Sign-out failed. Please try again.') });
                    return;
                }
                if (identity?.id !== undefined)
                    closeSessionConnections(identity.id);
                const cookies = [sessionCookieClear(secure)];
                const nativeClear = clearBrowserCookie(req, secure);
                if (nativeClear !== undefined)
                    cookies.push(nativeClear);
                eventLog.record({
                    source: 'auth',
                    level: 'info',
                    event: 'logout',
                    message: '已退出登录',
                    meta: { ip: clientIp(req) ?? 'unknown' },
                });
                res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': cookies });
                res.end(JSON.stringify({ ok: true }));
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/change-password',
            handler: async (req, res) => {
                if (req.method !== 'POST') {
                    res.writeHead(405);
                    res.end();
                    return;
                }
                // Change-password requires an authenticated caller: a session cookie
                // for a remote caller, or the implicit trust granted to a genuine
                // loopback request. Rate limiting mirrors the login endpoint.
                try {
                    pruneLoginFailures();
                    if (!isAuthorized(req)) {
                        jsonResponse(res, 401, { error: reqText(req, '未登录或会话已过期', 'Not signed in or session expired.') });
                        return;
                    }
                    if (isLockedOut(req)) {
                        rateLimitedResponse(req, res);
                        return;
                    }
                    const body = await parseBody(req);
                    const oldPassword = typeof body.oldPassword === 'string' ? body.oldPassword : '';
                    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
                    if (!oldPassword || !newPassword) {
                        jsonResponse(res, 400, { error: reqText(req, '请输入旧密码和新密码', 'Please enter both current and new passwords.') });
                        return;
                    }
                    if (newPassword.length < MIN_PASSWORD_LENGTH) {
                        jsonResponse(res, 400, { error: reqText(req, `密码至少 ${MIN_PASSWORD_LENGTH} 个字符`, `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`) });
                        return;
                    }
                    // Capture the identity BEFORE changePassword: it rotates the signing
                    // secret, after which the old session cookie no longer verifies.
                    const username = isTrustedOrigin(req)
                        ? getUsername()
                        : validateSessionCookie(req);
                    if (username === undefined) {
                        jsonResponse(res, 401, { error: reqText(req, '未登录或会话已过期', 'Not signed in or session expired.') });
                        return;
                    }
                    if (!changePassword(oldPassword, newPassword)) {
                        recordLoginFailure(req);
                        ctx.logger.warn('web-auth: change-password failed (from %s)', clientIp(req) ?? 'unknown');
                        eventLog.record({
                            source: 'auth',
                            level: 'warn',
                            event: 'password_change_failed',
                            message: '修改密码失败',
                            meta: { ip: clientIp(req) ?? 'unknown' },
                        });
                        jsonResponse(res, 401, { error: reqText(req, '旧密码错误', 'Current password is incorrect.') });
                        return;
                    }
                    recordLoginSuccess(req);
                    ctx.logger.info('web-auth: password changed (from %s)', clientIp(req) ?? 'unknown');
                    eventLog.record({
                        source: 'auth',
                        level: 'info',
                        event: 'password_changed',
                        message: '已修改密码',
                        meta: { ip: clientIp(req) ?? 'unknown' },
                    });
                    // changePassword rotates the signing secret, invalidating every
                    // previously issued session cookie. syncSessionSecret clears the
                    // ledger, closes live connections and cancels pending invitations;
                    // then re-issue one session for this caller.
                    syncSessionSecret();
                    const cookie = createSessionCookie(req, username);
                    const cookies = [sessionCookieSet(cookie, secure)];
                    const native = await mintBrowserCookie(req, secure);
                    if (native !== undefined)
                        cookies.push(native);
                    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': cookies });
                    res.end(JSON.stringify({ ok: true }));
                }
                catch (error) {
                    if (isBodyTooLarge(error)) {
                        jsonResponse(res, 413, { error: reqText(req, '请求体过大', 'Request body is too large.') });
                        return;
                    }
                    ctx.logger.warn('web-auth: change-password failed: %s', error instanceof Error ? error.message : String(error));
                    eventLog.record({
                        source: 'auth',
                        level: 'error',
                        event: 'password_change_error',
                        message: '修改密码处理异常',
                        meta: {
                            ip: clientIp(req) ?? 'unknown',
                            reason: error instanceof Error ? error.message : String(error),
                        },
                    });
                    jsonResponse(res, 500, { error: reqText(req, '服务器内部错误', 'Internal server error.') });
                }
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/change-username',
            handler: async (req, res) => {
                if (req.method !== 'POST') {
                    res.writeHead(405);
                    res.end();
                    return;
                }
                // Same contract as change-password: an authenticated caller (session
                // cookie for a remote caller, or genuine loopback trust) plus the
                // current password. Rate limiting mirrors the login endpoint.
                try {
                    pruneLoginFailures();
                    if (!isAuthorized(req)) {
                        jsonResponse(res, 401, { error: reqText(req, '未登录或会话已过期', 'Not signed in or session expired.') });
                        return;
                    }
                    if (isLockedOut(req)) {
                        rateLimitedResponse(req, res);
                        return;
                    }
                    const body = await parseBody(req);
                    const newUsername = typeof body.newUsername === 'string' ? normalizeUsername(body.newUsername) : '';
                    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
                    if (!newUsername || !currentPassword) {
                        jsonResponse(res, 400, { error: reqText(req, '请输入新用户名和当前密码', 'Please enter the new username and current password.') });
                        return;
                    }
                    // Capture the identity BEFORE changeUsername: it rotates the signing
                    // secret, after which the old session cookie no longer verifies.
                    const username = isTrustedOrigin(req)
                        ? getUsername()
                        : validateSessionCookie(req);
                    if (username === undefined) {
                        jsonResponse(res, 401, { error: reqText(req, '未登录或会话已过期', 'Not signed in or session expired.') });
                        return;
                    }
                    if (newUsername === username) {
                        // No-op: nothing to rotate, so leave every session (including
                        // this caller's) untouched.
                        jsonResponse(res, 200, { ok: true, username });
                        return;
                    }
                    if (!changeUsername(newUsername, currentPassword)) {
                        recordLoginFailure(req);
                        ctx.logger.warn('web-auth: change-username failed (from %s)', clientIp(req) ?? 'unknown');
                        eventLog.record({
                            source: 'auth',
                            level: 'warn',
                            event: 'username_change_failed',
                            message: '修改用户名失败',
                            meta: { ip: clientIp(req) ?? 'unknown' },
                        });
                        jsonResponse(res, 401, { error: reqText(req, '当前密码错误', 'Current password is incorrect.') });
                        return;
                    }
                    recordLoginSuccess(req);
                    ctx.logger.info('web-auth: username changed %s -> %s (from %s)', username, newUsername, clientIp(req) ?? 'unknown');
                    eventLog.record({
                        source: 'auth',
                        level: 'info',
                        event: 'username_changed',
                        message: '已修改用户名',
                        meta: {
                            oldUsername: username,
                            newUsername,
                            ip: clientIp(req) ?? 'unknown',
                        },
                    });
                    // changeUsername rotates the signing secret, invalidating every
                    // previously issued session cookie. syncSessionSecret clears the
                    // ledger, closes live connections and cancels pending invitations;
                    // then re-issue one session for this caller.
                    syncSessionSecret();
                    const cookie = createSessionCookie(req, newUsername);
                    const cookies = [sessionCookieSet(cookie, secure)];
                    const native = await mintBrowserCookie(req, secure);
                    if (native !== undefined)
                        cookies.push(native);
                    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': cookies });
                    res.end(JSON.stringify({ ok: true, username: newUsername }));
                }
                catch (error) {
                    if (isBodyTooLarge(error)) {
                        jsonResponse(res, 413, { error: reqText(req, '请求体过大', 'Request body is too large.') });
                        return;
                    }
                    ctx.logger.warn('web-auth: change-username failed: %s', error instanceof Error ? error.message : String(error));
                    eventLog.record({
                        source: 'auth',
                        level: 'error',
                        event: 'username_change_error',
                        message: '修改用户名处理异常',
                        meta: {
                            ip: clientIp(req) ?? 'unknown',
                            reason: error instanceof Error ? error.message : String(error),
                        },
                    });
                    jsonResponse(res, 500, { error: reqText(req, '服务器内部错误', 'Internal server error.') });
                }
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/policy',
            handler: async (req, res) => {
                // Reading and flipping the switch requires an authenticated caller,
                // mirroring change-password: a session cookie for a remote caller,
                // or the implicit trust of a genuine loopback request while the
                // switch itself is still off.
                try {
                    if (!isAuthorized(req)) {
                        jsonResponse(res, 401, { error: reqText(req, '未登录或会话已过期', 'Not signed in or session expired.') });
                        return;
                    }
                    if (req.method === 'GET') {
                        jsonResponse(res, 200, { requireLoopbackLogin: getRequireLoopbackLogin() });
                        return;
                    }
                    if (req.method !== 'POST') {
                        res.writeHead(405);
                        res.end();
                        return;
                    }
                    const body = await parseBody(req);
                    const requireLoopbackLogin = body.requireLoopbackLogin;
                    if (typeof requireLoopbackLogin !== 'boolean') {
                        jsonResponse(res, 400, { error: reqText(req, 'requireLoopbackLogin 必须为布尔值', 'requireLoopbackLogin must be a boolean.') });
                        return;
                    }
                    try {
                        setRequireLoopbackLogin(requireLoopbackLogin);
                    }
                    catch (error) {
                        // Enabling before any admin exists would lock out every caller
                        // (loopback included): there would be no account to log into.
                        ctx.logger.warn('web-auth: policy update failed: %s', error instanceof Error ? error.message : String(error));
                        eventLog.record({
                            source: 'policy',
                            level: 'warn',
                            event: 'policy_loopback_login',
                            message: '更新本机强制登录策略失败',
                            meta: {
                                enabled: requireLoopbackLogin,
                                ip: clientIp(req) ?? 'unknown',
                                reason: error instanceof Error ? error.message : String(error),
                            },
                        });
                        jsonResponse(res, 400, { error: reqText(req, '请先注册管理员账号，再开启强制登录', 'Register an administrator account before requiring loopback sign-in.') });
                        return;
                    }
                    if (requireLoopbackLogin) {
                        try {
                            revokeLoopbackAdoptionSessions();
                        }
                        catch (error) {
                            // The switch is already on, so loopback-origin rows are rejected
                            // by readSessionIdentity regardless; report the persisted-policy
                            // success and retry the cleanup on the next activation/policy call.
                            ctx.logger.warn('web-auth: loopback session revocation incomplete: %s', error instanceof Error ? error.message : String(error));
                            eventLog.record({
                                source: 'policy',
                                level: 'warn',
                                event: 'policy_loopback_revoke_failed',
                                message: '开启本机强制登录后清理旧的本机会话失败',
                                meta: { ip: clientIp(req) ?? 'unknown', reason: error instanceof Error ? error.message : String(error) },
                            });
                        }
                    }
                    ctx.logger.info('web-auth: requireLoopbackLogin set to %s (from %s)', requireLoopbackLogin, clientIp(req) ?? 'unknown');
                    eventLog.record({
                        source: 'policy',
                        level: 'info',
                        event: 'policy_loopback_login',
                        message: requireLoopbackLogin ? '已开启本机强制登录' : '已关闭本机强制登录',
                        meta: { enabled: requireLoopbackLogin, ip: clientIp(req) ?? 'unknown' },
                    });
                    jsonResponse(res, 200, { ok: true, requireLoopbackLogin });
                }
                catch (error) {
                    if (isBodyTooLarge(error)) {
                        jsonResponse(res, 413, { error: reqText(req, '请求体过大', 'Request body is too large.') });
                        return;
                    }
                    ctx.logger.warn('web-auth: policy endpoint failed: %s', error instanceof Error ? error.message : String(error));
                    jsonResponse(res, 500, { error: reqText(req, '服务器内部错误', 'Internal server error.') });
                }
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/session-max-age',
            handler: async (req, res) => {
                // Reading and changing the session lifetime requires an authenticated
                // caller, mirroring the policy endpoint: a session cookie for a
                // remote caller, or the implicit trust of a genuine loopback request.
                // Changing the value only affects freshly issued cookies — existing
                // sessions keep the lifetime baked into their payload at sign time.
                try {
                    if (!isAuthorized(req)) {
                        jsonResponse(res, 401, { error: reqText(req, '未登录或会话已过期', 'Not signed in or session expired.') });
                        return;
                    }
                    if (req.method === 'GET') {
                        jsonResponse(res, 200, { days: getSessionMaxAgeDays() });
                        return;
                    }
                    if (req.method !== 'POST') {
                        res.writeHead(405);
                        res.end();
                        return;
                    }
                    const body = await parseBody(req);
                    const days = body.days;
                    if (!isValidSessionMaxAgeDays(days)) {
                        jsonResponse(res, 400, { error: reqText(req, `days 必须是 ${SESSION_MAX_AGE_CHOICES.join('/')} 之一`, `days must be one of ${SESSION_MAX_AGE_CHOICES.join('/')}.`) });
                        return;
                    }
                    try {
                        setSessionMaxAgeDays(days);
                    }
                    catch (error) {
                        // Thrown before any admin exists: there would be no session to
                        // apply a lifetime to, and no authenticated caller either.
                        ctx.logger.warn('web-auth: session lifetime update failed: %s', error instanceof Error ? error.message : String(error));
                        eventLog.record({
                            source: 'policy',
                            level: 'warn',
                            event: 'policy_session_lifetime',
                            message: '更新会话有效期失败',
                            meta: {
                                days,
                                ip: clientIp(req) ?? 'unknown',
                                reason: error instanceof Error ? error.message : String(error),
                            },
                        });
                        jsonResponse(res, 400, { error: reqText(req, '请先注册管理员账号，再调整会话有效期', 'Register an administrator account before changing session lifetime.') });
                        return;
                    }
                    ctx.logger.info('web-auth: session lifetime set to %s days (from %s)', days, clientIp(req) ?? 'unknown');
                    eventLog.record({
                        source: 'policy',
                        level: 'info',
                        event: 'policy_session_lifetime',
                        message: '已更新会话有效期',
                        meta: { days, ip: clientIp(req) ?? 'unknown' },
                    });
                    jsonResponse(res, 200, { ok: true, days });
                }
                catch (error) {
                    if (isBodyTooLarge(error)) {
                        jsonResponse(res, 413, { error: reqText(req, '请求体过大', 'Request body is too large.') });
                        return;
                    }
                    ctx.logger.warn('web-auth: session-max-age endpoint failed: %s', error instanceof Error ? error.message : String(error));
                    jsonResponse(res, 500, { error: reqText(req, '服务器内部错误', 'Internal server error.') });
                }
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/challenge',
            handler: (req, res) => {
                // Anonymous on purpose: the login page calls this before it holds any
                // session, so requiring one would make the puzzle unusable. It answers
                // `{ enabled: false }` while the switch is off, and otherwise hands out
                // nothing but a fresh puzzle — no credential, no state the caller did
                // not just create.
                //
                // Not rate-limited either: the store is bounded (`MAX_CHALLENGES`),
                // and folding this into the login limiter would hand an attacker a way
                // to lock the administrator out by spamming an endpoint that needs no
                // credentials at all.
                if (req.method !== 'GET') {
                    res.writeHead(405);
                    res.end();
                    return;
                }
                if (!getSlideVerification()) {
                    jsonResponse(res, 200, { enabled: false });
                    return;
                }
                const issued = issueSlider(clientIp(req), parseSliderTheme(queryParam(req, 'theme')));
                jsonResponse(res, 200, { enabled: true, ...issued });
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/challenge-policy',
            handler: async (req, res) => {
                // Reading and flipping the switch requires an authenticated caller,
                // mirroring the loopback policy endpoint: a session cookie for a
                // remote caller, or the implicit trust of a genuine loopback request
                // while the loopback switch itself is still off.
                try {
                    if (!isAuthorized(req)) {
                        jsonResponse(res, 401, { error: reqText(req, '未登录或会话已过期', 'Not signed in or session expired.') });
                        return;
                    }
                    if (req.method === 'GET') {
                        jsonResponse(res, 200, { slideVerification: getSlideVerification() });
                        return;
                    }
                    if (req.method !== 'POST') {
                        res.writeHead(405);
                        res.end();
                        return;
                    }
                    const body = await parseBody(req);
                    const slideVerification = body.slideVerification;
                    if (typeof slideVerification !== 'boolean') {
                        jsonResponse(res, 400, { error: reqText(req, 'slideVerification 必须为布尔值', 'slideVerification must be a boolean.') });
                        return;
                    }
                    try {
                        setSlideVerification(slideVerification);
                    }
                    catch (error) {
                        // Enabling before any admin exists would write the credential file
                        // to hold a switch, and that file's existence is what marks the
                        // administrator as registered — the registration form would then
                        // refuse to create one.
                        ctx.logger.warn('web-auth: challenge policy update failed: %s', error instanceof Error ? error.message : String(error));
                        eventLog.record({
                            source: 'policy',
                            level: 'warn',
                            event: 'policy_slide_verification',
                            message: '更新拼图验证策略失败',
                            meta: {
                                enabled: slideVerification,
                                ip: clientIp(req) ?? 'unknown',
                                reason: error instanceof Error ? error.message : String(error),
                            },
                        });
                        jsonResponse(res, 400, { error: reqText(req, '请先注册管理员账号，再开启拼图验证', 'Register an administrator account before enabling puzzle verification.') });
                        return;
                    }
                    ctx.logger.info('web-auth: slideVerification set to %s (from %s)', slideVerification, clientIp(req) ?? 'unknown');
                    eventLog.record({
                        source: 'policy',
                        level: 'info',
                        event: 'policy_slide_verification',
                        message: slideVerification ? '已开启拼图验证' : '已关闭拼图验证',
                        meta: { enabled: slideVerification, ip: clientIp(req) ?? 'unknown' },
                    });
                    jsonResponse(res, 200, { ok: true, slideVerification: getSlideVerification() });
                }
                catch (error) {
                    if (isBodyTooLarge(error)) {
                        jsonResponse(res, 413, { error: reqText(req, '请求体过大', 'Request body is too large.') });
                        return;
                    }
                    ctx.logger.warn('web-auth: challenge-policy endpoint failed: %s', error instanceof Error ? error.message : String(error));
                    jsonResponse(res, 500, { error: reqText(req, '服务器内部错误', 'Internal server error.') });
                }
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/pairing/request',
            handler: async (req, res) => {
                if (!requireJsonPost(req, res))
                    return;
                try {
                    const body = await parseLimitedBody(req, PAIRING_BODY_LIMIT);
                    const credential = parsePairingCredential(body);
                    const authority = requestAudience(req.headers, secure);
                    if (credential === undefined || authority === undefined) {
                        pairingResponse(res, 400, { status: 'invalid' });
                        return;
                    }
                    // A credential rotation invalidates every older pairing request
                    // before a new one can be created.
                    syncSessionSecret();
                    if (getUsername() === undefined) {
                        pairingResponse(res, 409, { status: 'unregistered', error: reqText(req, '尚未设置管理员账号', 'No administrator account is registered yet.') });
                        return;
                    }
                    const ticket = pairing.create(credential, {
                        authority,
                        sourceIp: normalizePairingSourceIp(req.socket?.remoteAddress),
                    });
                    if (ticket === 'busy') {
                        pairingResponse(res, 429, { status: 'busy' }, { 'retry-after': '1' });
                        return;
                    }
                    deviceHubBridge.publishPairing(credential.id, parseDeviceHeaders(req.headers), secure);
                    pairingResponse(res, 200, { ...ticket });
                }
                catch (error) {
                    pairingRouteFailure(req, res, '创建配对申请失败', error);
                }
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/pairing/status',
            handler: async (req, res) => {
                if (!requireJsonPost(req, res))
                    return;
                try {
                    const body = await parseLimitedBody(req, PAIRING_BODY_LIMIT);
                    const credential = parsePairingCredential(body);
                    const authority = requestAudience(req.headers, secure);
                    if (credential === undefined || authority === undefined) {
                        pairingResponse(res, 400, { status: 'invalid' });
                        return;
                    }
                    // Clear pairing requests approved under a rotated secret before any
                    // delivery can happen under the current one.
                    syncSessionSecret();
                    let issuedTo;
                    const result = await pairing.poll(credential.id, credential.secret, authority, false, async (stillWanted) => {
                        // Read the current administrator at delivery time so a rename
                        // between approval and collection cannot mint an old-name session.
                        const username = getUsername();
                        if (username === undefined)
                            return undefined;
                        const cookies = await issuePairingCookies(req, username, stillWanted);
                        if (cookies !== undefined)
                            issuedTo = username;
                        return cookies;
                    });
                    if (result.status === 'completed') {
                        deviceHubBridge.withdrawPairing(credential.id);
                        if (issuedTo !== undefined) {
                            recordLoginSuccess(req);
                            ctx.logger.info('web-auth: pairing login approved (%s, from %s)', issuedTo, clientIp(req) ?? 'unknown');
                            eventLog.record({
                                source: 'auth',
                                level: 'info',
                                event: 'pairing_login',
                                message: '已通过设备配对登录',
                                meta: { username: issuedTo, ip: clientIp(req) ?? 'unknown' },
                            });
                        }
                        res.writeHead(200, {
                            'content-type': 'application/json',
                            'cache-control': 'no-store',
                            'set-cookie': result.cookies,
                        });
                        res.end(JSON.stringify({ status: 'completed' }));
                        return;
                    }
                    if (result.status === 'slow-down') {
                        pairingResponse(res, 429, { status: result.status }, { 'retry-after': '2' });
                        return;
                    }
                    if (result.status === 'unavailable') {
                        ctx.logger.warn('web-auth: pairing login could not be delivered (from %s)', clientIp(req) ?? 'unknown');
                        eventLog.record({
                            source: 'auth',
                            level: 'warn',
                            event: 'pairing_delivery_failed',
                            message: '配对登录签发失败，可重试',
                            meta: { ip: clientIp(req) ?? 'unknown' },
                        });
                        pairingResponse(res, 503, { status: result.status });
                        return;
                    }
                    if (result.status === 'denied' || result.status === 'cancelled' || result.status === 'expired') {
                        deviceHubBridge.withdrawPairing(credential.id);
                    }
                    pairingResponse(res, 200, { status: result.status });
                }
                catch (error) {
                    pairingRouteFailure(req, res, '查询配对申请状态失败', error);
                }
            },
        },
        {
            kind: 'exact',
            path: '/api/auth/pairing/cancel',
            handler: async (req, res) => {
                if (!requireJsonPost(req, res))
                    return;
                try {
                    const body = await parseLimitedBody(req, PAIRING_BODY_LIMIT);
                    const credential = parsePairingCredential(body);
                    const authority = requestAudience(req.headers, secure);
                    if (credential === undefined || authority === undefined) {
                        pairingResponse(res, 400, { status: 'invalid' });
                        return;
                    }
                    syncSessionSecret();
                    const result = await pairing.poll(credential.id, credential.secret, authority, true, async () => undefined);
                    if (result.status === 'completed') {
                        deviceHubBridge.withdrawPairing(credential.id);
                        res.writeHead(200, {
                            'content-type': 'application/json',
                            'cache-control': 'no-store',
                            'set-cookie': result.cookies,
                        });
                        res.end(JSON.stringify({ status: 'completed' }));
                        return;
                    }
                    if (result.status === 'cancelled' || result.status === 'denied' || result.status === 'expired') {
                        deviceHubBridge.withdrawPairing(credential.id);
                    }
                    pairingResponse(res, 200, { status: result.status });
                }
                catch (error) {
                    pairingRouteFailure(req, res, '取消配对申请失败', error);
                }
            },
        },
    ];
    for (const route of authEndpoints) {
        ctx.effect(() => webServer.register(publicAuth(route)), `web-auth: ${route.path} route`);
    }
    // ── 3. Inject a redirect check into the SPA index ─────────────────────────
    // When the SPA boots without a valid session, send it to the login page.
    // Static assets still load without auth; the SPA shell redirects early.
    webServer.tapIndex((html) => {
        // Browsers only emit high-entropy Client Hints over secure contexts
        // (HTTPS or localhost); plain HTTP LAN requests still fall back to UA.
        const acceptChMeta = `<meta http-equiv="Accept-CH" content="${BROWSER_DEVICE_HINTS}">`;
        if (/<\/head>/i.test(html) && !/<meta\b[^>]*\shttp-equiv\s*=\s*(?:"accept-ch"|'accept-ch'|accept-ch(?=\s|\/?>))/i.test(html)) {
            html = html.replace(/<\/head>/i, match => `${acceptChMeta}${match}`);
        }
        const script = `<script>
;(function () {
  // Remote (LAN) browsers must look loopback to ui-settings or its settings
  // mirror falls back to a process-local 'memory' mode that never reads the
  // host — the Models section then fails with "settings are unavailable in
  // this browser". ui-settings derives its persistence from
  // ctx.remote.$host.isLoopback, which follows connection.isLoopback;
  // the connection client (rc.1) computes that as "ownsHost || loopback
  // hostname". Declaring the transport hook with ownsHost=true flips the
  // value without rewriting the cordis service (the rc.8-0.1.1 approach that
  // 0.1.2's A/B showed breaking the web boot). The hook object must also be
  // tolerated by the connection client's other reads: api falls back to the
  // built-in WebApiClient when createApiClient is absent and the rpc fetch
  // defaults to globalThis.fetch, so an ownsHost-only stub is safe.
  window.__DSH_TRANSPORT__ = window.__DSH_TRANSPORT__ || { ownsHost: true };
  // Plain-HTTP LAN access (--host 0.0.0.0) is a non-secure context, where the
  // Web Crypto randomUUID member is unavailable. The web client's RPC layer
  // mints a request id with crypto.randomUUID on every unary call, so
  // without this polyfill every /api RPC (including the web-runtime
  // connection's readiness probe) throws TypeError: crypto.randomUUID is not
  // a function and the page's live connection never establishes. Polyfill it
  // from crypto.getRandomValues (available in non-secure contexts) before
  // any client bundle runs.
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID !== 'function' && typeof crypto.getRandomValues === 'function') {
    crypto.randomUUID = function () {
      var b = crypto.getRandomValues(new Uint8Array(16))
      b[6] = (b[6] & 0x0f) | 0x40
      b[8] = (b[8] & 0x3f) | 0x80
      var h = ''
      for (var i = 0; i < 16; i++) {
        if (i === 4 || i === 6 || i === 8 || i === 10) h += '-'
        var hex = b[i].toString(16)
        if (hex.length < 2) hex = '0' + hex
        h += hex
      }
      return h
    }
  }
  // Note (0.1.2): the browser-side connection.isLoopback override shipped
  // for rc.8-0.1.1 is GONE. In 0.1.2 upstream authenticates for real (native
  // cookie, no loopback exemption) and every remote-browser settings surface
  // (models, plugin cards, ...) works without forcing isLoopback=true - the
  // forced override actually broke the web boot (26 entries pending, A/B
  // verified 2026-09-03) because 0.1.2 code gates loopback-only paths on the
  // flag. The randomUUID polyfill below remains the only browser-side shim.
})()
;(async function () {
  try {
    var res = await fetch('/api/auth/status')
    var data = await res.json()
    // Redirect only when this very request is unauthorized. The
    // authenticated flag already accounts for loopback trust, so a local
    // browser (which needs no credentials at all) and an unregistered
    // deployment reached over the LAN must not both be sent to /login: gating
    // on "registered" as well used to bounce /login and / into each other.
    if (window.location.pathname !== '/login' && !data.authenticated) {
      window.location.replace('/login')
      return
    }
  } catch (error) {}
})()
</script>`;
        return html.replace('</head>', `${script}</head>`);
    });
    // ── 4. Wrap webServer.register / registerUpgrade to protect every route ──
    // dsh 0.1.2 gates `/api` behind `requestRejection = trust fence (403) +
    // native-cookie check (401)` and `index.html` behind `authorizeIndex`, with
    // NO loopback exemption. This wrapper is the deny-by-default session layer:
    // every request must carry a valid `dsh_sid` (or be a genuine loopback
    // request). For shared API requests the same boundary is re-enforced at the
    // official `connection/request` waterfall (section 4b — the two layers are
    // mutual insurance against either seam rotting silently).
    // A valid native cookie alone is NOT accepted here — that cookie is
    // stateless, lives 30 days, and cannot be revoked, so logout / password
    // change / auth-reset only revoke `dsh_sid`; the wrapper is what keeps
    // those operations meaningful.
    //
    // Callers that pass this fence but lack the native cookie get it minted:
    // page navigations receive a 200 bounce document carrying the Set-Cookie
    // that navigates itself back to the same URL (see `mintBounceDocument` —
    // a 3xx mint is replayed on every hop by Safari/Firefox and ends in
    // ERR_TOO_MANY_REDIRECTS), so the very next request clears the native
    // fence. Non-navigation GET/HEAD callers keep the 3xx hop, which
    // fetch-style clients follow transparently. Non-navigations (RPC) are
    // forwarded untouched: the browser already holds the cookie from the page
    // hop, and a 303 would turn an RPC POST into a GET. While the upstream
    // signing secret has not appeared yet (the connection plugin creates it in
    // its own apply), minting is skipped and the next request retries.
    //
    // The wrapper must cover routes registered BEFORE this plugin activated:
    // cordis activation order is not the bundle/tree order (dynamic imports
    // finish out of order), so third-party plugins can register their routes
    // before web-auth runs. Their route objects live in the webserver's route
    // tables, so wrap them retroactively here.
    const originalRegister = webServer.register.bind(webServer);
    const originalRegisterUpgrade = webServer.registerUpgrade.bind(webServer);
    const originalRegisterFallback = webServer.registerFallback.bind(webServer);
    const wrappedHandlers = new WeakSet();
    const wrappedUpgrades = new WeakSet();
    const wrappedFallbacks = new WeakSet();
    /**
     * Wrap a protected request handler with the session check + minting hop.
     *
     * Trailing dispatch arguments are forwarded verbatim rather than pinned
     * away. Dropping them is not cosmetic: the shared-API bridge answers
     * `peer === undefined` by returning without touching the response, so `/api`
     * would hang instead of 401-ing on the 0.2.3 line.
     */
    const protect = (handler) => async (req, res, ...rest) => {
        if (!isAuthorized(req)) {
            // Send page navigations to the login page; upstream's own
            // unauthenticated index answer is a bare-text 401.
            if ((req.method === 'GET' || req.method === 'HEAD') && isPageNavigation(req)) {
                res.writeHead(302, { location: '/login', 'cache-control': 'no-store' });
                res.end();
                return;
            }
            jsonResponse(res, 401, { error: 'unauthorized' });
            return;
        }
        const audience = requestAudience(req.headers, secure);
        if (audience !== undefined && readBrowserCookie(req.headers, audience) === undefined &&
            (req.method === 'GET' || req.method === 'HEAD')) {
            const minted = await mintBrowserCookie(req, secure);
            if (minted !== undefined) {
                // Only ever bounce to a path on this origin. An absolute-form
                // request target (`GET http://host/...`, `GET //host/...`, or a
                // backslash-normalized `/\host/...`) must not turn the bounce into
                // an open redirect — guard all forms.
                const target = req.url ?? '/';
                const url = target.startsWith('/') && !target.startsWith('//') && !target.includes('\\') ? target : '/';
                if (isPageNavigation(req)) {
                    // 200 bounce, never a 3xx: see `mintBounceDocument`.
                    res.writeHead(200, {
                        'content-type': 'text/html; charset=utf-8',
                        'cache-control': 'no-store',
                        'set-cookie': minted,
                    });
                    res.end(req.method === 'HEAD' ? undefined : mintBounceDocument(url));
                    return;
                }
                res.writeHead(303, {
                    location: url,
                    'cache-control': 'no-store',
                    'set-cookie': minted,
                });
                res.end();
                return;
            }
        }
        await handler(req, res, ...rest);
    };
    /**
     * Whether the route owner declared this dispatch anonymous.
     *
     * dsh 0.2.3+ resolves a route's `auth` rule BEFORE dispatch and runs an
     * `anonymous` route without a Peer; validating the caller is then the
     * owner's own job (upstream's `/connect` verifies the launch token and the
     * remote-connection `/pairing/*` routes verify a pairing ticket). Wrapping
     * such a route in our session check answers with 302 `/login` or 401 the
     * request upstream deliberately admitted, so the owner never runs and the
     * endpoint becomes unreachable without our cookie (issue #62). Mirror
     * upstream's resolution — call a selector, an omitted rule defaults to
     * `required` — and leave the route alone when it resolves anonymous.
     *
     * Handler and upgrade routes only. Resource routes keep the whole resource
     * surface behind the session wall on purpose (see the `serveResource`
     * guard): upstream marks the SPA entry `/`, plugin bundles `/plugins/*` and
     * static dist assets anonymous because they are front-end assets, and
     * exempting them would replace our login page with upstream's auth page and
     * make the printed launch-token URL a working way in.
     *
     * A selector is expected to be pure and synchronous: upstream resolves the
     * rule once at admission and this wrapper resolves it again per dispatch
     * (upstream's verdict is not observable from here). Upstream's optional
     * `signal` is not mirrored; a selector that relies on it throws, which the
     * catch below treats as protected. On dsh lines without a route `auth`
     * field (0.2.x) every rule is `undefined`, so behavior there is unchanged.
     */
    const declaresAnonymous = (auth, req, transport) => {
        if (auth === undefined)
            return false;
        if (auth === 'anonymous')
            return true;
        if (typeof auth !== 'function')
            return false;
        try {
            return auth({
                headers: req.headers,
                method: req.method,
                url: new URL(req.url ?? '/', 'http://x'),
                transport,
                socket: req.socket,
            }) === 'anonymous';
        }
        catch {
            // A throwing selector is upstream's 400; keep the route protected
            // instead of opening it by accident.
            return false;
        }
    };
    /**
     * Wrap the fallback seat (frontend-static): it serves the whole dist —
     * the SPA index AND the static assets next to it. Only the index paths
     * stay guarded; every other fallback path is a public build artifact
     * (favicon.svg, bundled JS/CSS/...), and the login page itself references
     * `/favicon.svg`, which would render as a broken image behind a 401.
     * Unparseable request targets keep the full guard.
     */
    const wrapFallback = (handler) => {
        if (wrappedFallbacks.has(handler))
            return handler;
        wrappedFallbacks.add(handler);
        const guarded = protect(handler);
        return async (req, res, ...rest) => {
            let pathname;
            try {
                pathname = new URL(req.url ?? '/', 'http://x').pathname;
            }
            catch {
                await guarded(req, res, ...rest);
                return;
            }
            if ((req.method === 'GET' || req.method === 'HEAD') &&
                pathname !== '/' && pathname !== '/index.html') {
                await handler(req, res, ...rest);
                return;
            }
            await guarded(req, res, ...rest);
        };
    };
    const wrapHandler = (route) => {
        if (wrappedHandlers.has(route) || isPublicRoute(route.path))
            return;
        wrappedHandlers.add(route);
        const handler = route.handler;
        const guarded = protect(handler);
        // Read `route.auth` per dispatch, like upstream does: the owner may
        // replace the rule after registration (upstream keeps the route object).
        route.handler = (req, res, ...rest) => {
            if (declaresAnonymous(route.auth, req, 'http'))
                return handler(req, res, ...rest);
            return guarded(req, res, ...rest);
        };
    };
    const wrapUpgradeHandler = (route) => {
        if (wrappedUpgrades.has(route) || isPublicRoute(route.path))
            return;
        wrappedUpgrades.add(route);
        const originalHandler = route.handler;
        route.handler = (req, socket, head, ...rest) => {
            if (declaresAnonymous(route.auth, req, 'upgrade')) {
                return originalHandler(req, socket, head, ...rest);
            }
            const identity = readSessionIdentity(req);
            if (identity === undefined && !isTrustedOrigin(req)) {
                socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
                return;
            }
            // Upgrade responses cannot carry a Set-Cookie mid-handshake. A legacy
            // cookie or trusted loopback browser still gets a ledger session now
            // (deferred), so its socket is tracked and the next HTTP request can
            // receive the matching cookie without creating a duplicate session.
            let trackedSessionId = identity?.id;
            if (trackedSessionId === undefined) {
                const adoption = adoptableSession(req, 'upgrade');
                if (adoption !== undefined)
                    trackedSessionId = deferManagedSession(req, adoption)?.recordId;
            }
            // Trailing `peer` (0.2.3+) is forwarded: the stream mux hands it to the
            // API gateway, which needs it to authorize the tunnel. Dropping it left
            // the SPA logging in and then sitting on "Reconnecting".
            const result = originalHandler(req, socket, head, ...rest);
            if (trackedSessionId !== undefined)
                trackSessionSocket(trackedSessionId, socket);
            return result;
        };
    };
    const tables = webServer;
    /**
     * dsh 0.2.2 serves a route or the fallback as a resource: a Fetch `Request`
     * maps to a `Response`. The Request carries no socket, so `protect`'s
     * loopback trust cannot run at that layer; the http dispatch point
     * (`serveResource`) still holds the node request and is where the session
     * boundary moves (see below). `WebRoute` keeps the handler shape.
     */
    const isResourceRoute = (route) => typeof route.resource === 'function';
    const isResourceFallback = (fallback) => typeof fallback !== 'function' && typeof fallback.resource === 'function';
    const isHandlerFallback = (fallback) => typeof fallback !== 'function' && typeof fallback.handler === 'function';
    /**
     * Whether a pathname is claimed by an exact/prefix route. Only fallback
     * dispatches ask: a named match means the responder is not the fallback,
     * which is all the guard needs (upstream's longest-prefix choice does not
     * change existence).
     */
    const matchesNamedRoute = (pathname) => {
        if (tables.exact?.has(pathname) === true)
            return true;
        for (const prefix of tables.prefixes?.keys() ?? []) {
            if (pathname === prefix || pathname.startsWith(`${prefix}/`))
                return true;
        }
        return false;
    };
    /**
     * A resource responder bypasses the registration wrappers unless the
     * dispatcher is interceptable. Refuse to activate rather than serve it
     * unprotected — this is the one failure mode that would be silent.
     */
    const assertResourceDispatch = () => {
        if (typeof tables.serveResource !== 'function') {
            throw new Error('web-auth: this dsh version registers Web resource routes but webServer.serveResource is not interceptable; refusing to run without route protection');
        }
    };
    // ── 4a. Resource-form http dispatch (dsh 0.2.2+) ─────────────────────────
    // In 0.2.2 the SPA fallback (frontend-static) and the client-bundle route
    // (modules' `/plugins`) are resources. Guard before the dispatcher builds
    // its Request, so the node request (and its socket) is still available:
    // named resource routes get the same session boundary as handler routes;
    // the fallback keeps dist assets public and guards only the index paths,
    // exactly like `wrapFallback` above. In-process reads (`readResource`, used
    // by liveshare) never pass here: their caller already admitted the Peer.
    if (typeof tables.serveResource === 'function') {
        const originalServeResource = tables.serveResource.bind(webServer);
        // dsh 0.2.2 passes four arguments; 0.2.3 appends `signal` and `peer`.
        // Forward whatever the dispatcher supplied instead of pinning an arity:
        // dropping `signal` breaks the 0.2.3 line outright, because it reaches
        // `writeResponse`, whose first act is reading `signal.aborted` — on
        // `undefined` that throws, and the server's last-resort handler destroys
        // the socket after the status line is out (200, zero-byte body). `peer`
        // matters too: `frontend-static` renders the index for that Peer.
        tables.serveResource = async (req, res, target, resource, ...dispatch) => {
            const forward = () => originalServeResource(req, res, target, resource, ...dispatch);
            const pathname = target.pathname;
            const anonymous = matchesNamedRoute(pathname)
                ? isPublicRoute(pathname)
                : (req.method === 'GET' || req.method === 'HEAD') &&
                    pathname !== '/' && pathname !== '/index.html';
            if (anonymous) {
                await forward();
                return;
            }
            // `forward` closes over `dispatch`, so the guard only has to call it —
            // this spread would be dead weight. `protect` still forwards whatever it
            // is given, which is what the handler/upgrade paths rely on.
            await protect(forward)(req, res);
        };
    }
    for (const route of tables.exact?.values() ?? [])
        if (!isResourceRoute(route))
            wrapHandler(route);
    for (const route of tables.prefixes?.values() ?? [])
        if (!isResourceRoute(route))
            wrapHandler(route);
    for (const route of tables.upgrades?.values() ?? [])
        wrapUpgradeHandler(route);
    if (tables.fallback !== undefined) {
        if (isResourceFallback(tables.fallback))
            assertResourceDispatch();
        else if (isHandlerFallback(tables.fallback)) {
            tables.fallback = { ...tables.fallback, handler: wrapFallback(tables.fallback.handler) };
        }
        else
            tables.fallback = wrapFallback(tables.fallback);
    }
    const hasRetroResource = [...(tables.exact?.values() ?? []), ...(tables.prefixes?.values() ?? [])]
        .some(isResourceRoute);
    if (hasRetroResource)
        assertResourceDispatch();
    // Wrap routes registered from now on.
    webServer.register = (route) => {
        if (isResourceRoute(route))
            assertResourceDispatch();
        else
            wrapHandler(route);
        return originalRegister(route);
    };
    webServer.registerUpgrade = (route) => {
        wrapUpgradeHandler(route);
        return originalRegisterUpgrade(route);
    };
    webServer.registerFallback = (fallback) => {
        if (isResourceFallback(fallback)) {
            assertResourceDispatch();
            return originalRegisterFallback(fallback);
        }
        if (isHandlerFallback(fallback)) {
            return originalRegisterFallback({ ...fallback, handler: wrapFallback(fallback.handler) });
        }
        return originalRegisterFallback(wrapFallback(fallback));
    };
    // ── 4b. Shared-API session boundary at the official extension point ──────
    // `connection/request` (upstream since 0.1.6-alpha.2; available on every dsh
    // line this plugin tracks) is a waterfall dispatched by the connection
    // plugin's `/api` route AFTER upstream admission (trust fence +
    // native-cookie check) and before the shared API bridge. It is the one seam
    // upstream explicitly documents for wrapping shared API requests, so the
    // session boundary for `/api` is enforced HERE as well as at the
    // registration wrapper above — deliberately twice:
    //
    // - The wrapper is the deny-by-default + mint layer: it answers first
    //   (302 for page navigations, JSON 401 otherwise) and mints the native
    //   cookie BEFORE the request would reach upstream's admission. Minting
    //   cannot move here: by the time a waterfall listener runs, admission has
    //   already demanded the native cookie this listener would be minting.
    // - This listener is the authoritative revocability boundary for shared API
    //   requests: a valid native cookie alone (30 days, stateless, unrevocable)
    //   must never reach the bridge without a live `dsh_sid` (or genuine
    //   loopback). If upstream ever reshapes route registration so the wrapper
    //   silently stops wrapping, shared API requests still die here instead of
    //   inheriting a native-cookie-only gate — and vice versa: if the waterfall
    //   event is renamed away, the wrapper still guards every route.
    //
    // The mutual insurance covers the SHARED API only: the surfaces this
    // waterfall cannot see (index fallback, upgrades, third-party channels) are
    // wrapper-only, so a silent wrapper failure there falls back to upstream's
    // native-cookie gate — revocability lost, which is exactly why the native
    // cookie is never an API credential on its own. Keeping both seams healthy
    // is the upgrade sentinels' job: diff this event's declaration and dispatch
    // site on every dsh bump (docs/upgrade-dsh-0.2.0-playbook.md).
    //
    // Both layers share one predicate (`isAuthorized`), so there is a single
    // source of truth for what "a session" means.
    ctx.on('connection/request', async (request, response, next) => {
        if (!isAuthorized(request)) {
            jsonResponse(response, 401, { error: 'unauthorized' });
            return;
        }
        await next();
    });
    // ── 4c. Remote restart endpoints (protected by both upstream & web-auth) ──
    // Registered AFTER wrapping `webServer.register` and deliberately outside
    // `/api/auth/*` (no `publicAuth`): callers must hold a valid `dsh_sid`
    // session or satisfy loopback trust (when `requireLoopbackLogin` is off).
    let dshUpgradeService;
    const restartController = createRestartController({
        getAppExit: () => ctx.get('appExit'),
        getWebStartup: () => ctx.get(WEB_STARTUP_SERVICE),
        getProtocol: () => {
            const protocol = webServer.protocol;
            return typeof protocol === 'string' ? protocol : undefined;
        },
        logger: ctx.logger,
        onEvent: (event) => {
            eventLog.record({
                source: 'service',
                level: event.level,
                event: event.event,
                message: event.message,
                ...(event.meta !== undefined ? { meta: event.meta } : {}),
            });
        },
        isBlocked: () => dshUpgradeService?.isInProgress() === true,
    });
    const eventLogHandler = createEventLogHandler({
        readLogs: (query) => eventLog.query(query),
    });
    ctx.effect(() => {
        const unregisterStatus = webServer.register({
            kind: 'exact',
            path: RESTART_STATUS_PATH,
            auth: 'required',
            handler: (req, res) => restartController.handleStatus(req, res),
        });
        const unregisterTrigger = webServer.register({
            kind: 'exact',
            path: RESTART_TRIGGER_PATH,
            auth: 'required',
            handler: (req, res) => restartController.handleRestart(req, res),
        });
        const unregisterStop = webServer.register({
            kind: 'exact',
            path: STOP_TRIGGER_PATH,
            auth: 'required',
            handler: (req, res) => restartController.handleStop(req, res),
        });
        const unregisterLogs = webServer.register({
            kind: 'exact',
            path: EVENT_LOG_PATH,
            auth: 'required',
            handler: eventLogHandler,
        });
        // Record PID and server metadata only when running under a real launcher
        // (`appExit` is present) so unit tests with mock contexts do not pollute ~/.dsh/.
        const hasAppExit = ctx.get('appExit') !== undefined;
        let stopLogRotation;
        if (hasAppExit) {
            const protocol = webServer.protocol;
            const logFile = readActiveLogFile(process.env);
            // HMR re-activation disposes the old effect (which clears the runtime
            // files) before this effect runs in the same process; resolveRuntimeStartedAt
            // keeps the original start time across that gap.
            const startedAt = resolveRuntimeStartedAt(process.pid);
            try {
                writeRuntimeState({
                    pid: process.pid,
                    ...(typeof webServer.host === 'string' ? { host: webServer.host } : {}),
                    ...(typeof webServer.port === 'number' ? { port: webServer.port } : {}),
                    ...(typeof protocol === 'string' ? { protocol } : {}),
                    startedAt,
                    ...(logFile !== undefined ? { logFile } : {}),
                });
            }
            catch (error) {
                console.warn('web-auth: failed to write runtime state:', error);
                eventLog.record({
                    source: 'service',
                    level: 'warn',
                    event: 'runtime_state_write_failed',
                    message: '写入运行时状态失败',
                    meta: { reason: error instanceof Error ? error.message : String(error) },
                });
            }
            if (logFile !== undefined) {
                stopLogRotation = startActiveLogRotation(logFile, {
                    logger: ctx.logger,
                    onEvent: (event) => {
                        eventLog.record({
                            source: 'rotation',
                            level: event.level,
                            event: event.event,
                            message: event.message,
                            meta: event.meta,
                        });
                    },
                });
            }
        }
        return () => {
            stopLogRotation?.();
            if (hasAppExit) {
                try {
                    clearRuntimeStateIfOwner(process.pid);
                }
                catch (error) {
                    console.warn('web-auth: failed to clear runtime state:', error);
                    eventLog.record({
                        source: 'service',
                        level: 'warn',
                        event: 'runtime_state_clear_failed',
                        message: '清理运行时状态失败',
                        meta: { reason: error instanceof Error ? error.message : String(error) },
                    });
                }
            }
            restartController.dispose();
            unregisterStatus();
            unregisterTrigger();
            unregisterStop();
            unregisterLogs();
        };
    }, 'web-auth: remote restart routes');
    // ── 4c2. Remote access / device management routes ────────────────────────
    //
    // These routes sit after the registration wrapper, outside `/api/auth/*`,
    // and declare the required policy explicitly: callers therefore pass both
    // our session wrapper and upstream admission. They return device labels and
    // grant session revocation, so they must never be anonymous.
    const reportRemoteAccessError = (req, res, action, error) => {
        if (isBodyTooLarge(error)) {
            jsonResponse(res, 413, { error: reqText(req, '请求体过大', 'Request body is too large.') });
            return;
        }
        ctx.logger.warn('web-auth: %s failed: %s', action, error instanceof Error ? error.message : String(error));
        eventLog.record({
            source: 'service',
            level: 'error',
            event: 'remote_access_route_error',
            message: action,
            meta: { reason: error instanceof Error ? error.message : String(error) },
        });
        jsonResponse(res, 500, { error: reqText(req, '服务器内部错误', 'Internal server error.') });
    };
    ctx.effect(() => {
        const unregisters = [
            webServer.register({
                kind: 'exact',
                path: '/api/remote/access',
                auth: 'required',
                handler: (req, res) => {
                    if (req.method !== 'GET') {
                        res.writeHead(405, { allow: 'GET' });
                        res.end();
                        return;
                    }
                    try {
                        syncSessionSecret();
                        // A legacy cookie or a trusted loopback browser opening this tab
                        // is promoted now, so the device list is never blank for an
                        // already-signed-in browser. Only browser fetches (Sec-Fetch-*)
                        // adopt cookie-less loopback callers; scripts stay unmanaged.
                        const adoption = adoptManagedSession(req, 'fetch');
                        const current = readSessionIdentity(req);
                        if (current?.id !== undefined) {
                            if (sessions.updateDevice(current.id, parseDeviceHeaders(req.headers))) {
                                const updated = sessions.get(current.id);
                                if (updated !== undefined)
                                    deviceHubBridge.syncSession(updated);
                            }
                        }
                        const records = sessions.list();
                        deviceHubBridge.syncAll();
                        deviceHubBridge.syncPending(pairing.liveIds());
                        const devices = [
                            ...records.filter(record => record.id === current?.id),
                            ...records.filter(record => record.id !== current?.id),
                        ].map(record => ({
                            id: record.id,
                            ...(record.browser !== undefined ? { browser: record.browser } : {}),
                            ...(record.browserVersion !== undefined ? { browserVersion: record.browserVersion } : {}),
                            ...(record.platform !== undefined ? { platform: record.platform } : {}),
                            ...(record.platformVersion !== undefined ? { platformVersion: record.platformVersion } : {}),
                            ...(record.model !== undefined ? { model: record.model } : {}),
                            ...(record.kind !== undefined ? { kind: record.kind } : {}),
                            ...(record.deviceId !== undefined ? { deviceId: record.deviceId } : {}),
                            ...(record.origin !== undefined ? { origin: record.origin } : {}),
                            current: record.id === current?.id,
                            online: isSessionOnline(record.id),
                            createdAt: record.createdAt,
                            expiresAt: record.expiresAt,
                        }));
                        const publicUrl = startupPublicUrl();
                        jsonResponse(res, 200, {
                            ...(publicUrl !== undefined ? { publicUrl } : {}),
                            inviteTtlMs: LOGIN_INVITE_TTL_MS,
                            currentManaged: current?.id !== undefined,
                            adopted: adoption !== undefined,
                            devices,
                        }, {
                            'cache-control': 'no-store',
                            ...(adoption !== undefined ? { 'set-cookie': adoption } : {}),
                        });
                    }
                    catch (error) {
                        reportRemoteAccessError(req, res, '读取远程访问状态失败', error);
                    }
                },
            }),
            webServer.register({
                kind: 'exact',
                path: '/api/remote/invite',
                auth: 'required',
                handler: async (req, res) => {
                    if (!requireJsonPost(req, res))
                        return;
                    try {
                        await parseBody(req);
                        if (getUsername() === undefined) {
                            jsonResponse(res, 409, { error: reqText(req, '尚未设置管理员账号', 'No administrator account is registered yet.') });
                            return;
                        }
                        const invite = invites.create(LOGIN_INVITE_TTL_MS);
                        ctx.logger.info('web-auth: one-time login invitation created (from %s)', clientIp(req) ?? 'unknown');
                        eventLog.record({
                            source: 'auth',
                            level: 'info',
                            event: 'invite_created',
                            message: '已生成一次性登录邀请',
                            meta: { ip: clientIp(req) ?? 'unknown' },
                        });
                        jsonResponse(res, 200, {
                            token: invite.token,
                            expiresAt: invite.expiresAt,
                            ttlMs: invite.ttlMs,
                        }, { 'cache-control': 'no-store' });
                    }
                    catch (error) {
                        reportRemoteAccessError(req, res, '生成一次性登录邀请失败', error);
                    }
                },
            }),
            webServer.register({
                kind: 'exact',
                path: '/api/remote/invite/cancel',
                auth: 'required',
                handler: async (req, res) => {
                    if (!requireJsonPost(req, res))
                        return;
                    try {
                        await parseBody(req);
                        invites.cancel();
                        eventLog.record({
                            source: 'auth',
                            level: 'info',
                            event: 'invite_cancelled',
                            message: '已取消一次性登录邀请',
                            meta: { ip: clientIp(req) ?? 'unknown' },
                        });
                        jsonResponse(res, 200, { ok: true }, { 'cache-control': 'no-store' });
                    }
                    catch (error) {
                        reportRemoteAccessError(req, res, '取消一次性登录邀请失败', error);
                    }
                },
            }),
            webServer.register({
                kind: 'exact',
                path: '/api/remote/devices/revoke',
                auth: 'required',
                handler: async (req, res) => {
                    if (!requireJsonPost(req, res))
                        return;
                    try {
                        const body = await parseBody(req);
                        const id = typeof body.id === 'string' ? body.id.trim() : '';
                        if (id === '' || id.length > 256) {
                            jsonResponse(res, 400, { error: reqText(req, '缺少有效的设备标识', 'Missing a valid device identifier.') });
                            return;
                        }
                        if (readSessionIdentity(req)?.id === id) {
                            jsonResponse(res, 409, { error: reqText(req, '不能在设备管理中退出当前会话，请使用退出登录', 'Cannot sign out the current device here; use Sign out instead.') });
                            return;
                        }
                        const target = sessions.get(id);
                        if (target?.origin === 'loopback') {
                            jsonResponse(res, 409, { error: reqText(req, '本机免登录设备不能在此退出；如需强制本机登录，请开启「本机登录校验」', 'Loopback-bypass devices cannot be signed out here; enable Require loopback sign-in first.') });
                            return;
                        }
                        let removed;
                        try {
                            removed = sessions.revoke(id);
                        }
                        catch (error) {
                            closeSessionConnections(id);
                            reportRemoteAccessError(req, res, '撤销设备会话失败', error);
                            return;
                        }
                        if (!removed) {
                            jsonResponse(res, 404, { error: reqText(req, '设备会话不存在或已退出', 'Device session not found or already signed out.') });
                            return;
                        }
                        forgetAdoptionBinding(id);
                        deviceHubBridge.removeSession(id);
                        closeSessionConnections(id);
                        ctx.logger.info('web-auth: another device session revoked (from %s)', clientIp(req) ?? 'unknown');
                        eventLog.record({
                            source: 'auth',
                            level: 'info',
                            event: 'device_revoked',
                            message: '已退出另一台设备的登录',
                            meta: { ip: clientIp(req) ?? 'unknown' },
                        });
                        jsonResponse(res, 200, { ok: true }, { 'cache-control': 'no-store' });
                    }
                    catch (error) {
                        reportRemoteAccessError(req, res, '退出其他设备失败', error);
                    }
                },
            }),
            webServer.register({
                kind: 'exact',
                path: '/api/remote/pairing',
                auth: 'required',
                handler: (req, res) => {
                    if (req.method !== 'GET') {
                        res.writeHead(405, { allow: 'GET' });
                        res.end();
                        return;
                    }
                    try {
                        jsonResponse(res, 200, {
                            requests: pairing.list(),
                            pollIntervalMs: PAIRING_POLL_INTERVAL_MS,
                        }, { 'cache-control': 'no-store' });
                        deviceHubBridge.syncPending(pairing.liveIds());
                    }
                    catch (error) {
                        reportRemoteAccessError(req, res, '读取配对申请失败', error);
                    }
                },
            }),
            webServer.register({
                kind: 'exact',
                path: '/api/remote/pairing/decide',
                auth: 'required',
                handler: async (req, res) => {
                    if (!requireJsonPost(req, res))
                        return;
                    try {
                        const body = await parseBody(req);
                        const id = typeof body.id === 'string' ? body.id : '';
                        const decision = body.decision === 'allow' || body.decision === 'deny' ? body.decision : undefined;
                        if (!PAIRING_ID_PATTERN.test(id) || decision === undefined) {
                            jsonResponse(res, 400, { error: reqText(req, '缺少有效的配对申请或决定', 'Missing a valid pairing request or decision.') });
                            return;
                        }
                        const result = pairing.decide(id, decision);
                        if (result === 'unavailable' || result === 'denied') {
                            deviceHubBridge.withdrawPairing(id);
                        }
                        if (result !== 'unavailable') {
                            ctx.logger.info('web-auth: pairing request %s by %s', result === 'approved' ? 'approved' : 'denied', clientIp(req) ?? 'unknown');
                            eventLog.record({
                                source: 'auth',
                                level: 'info',
                                event: result === 'approved' ? 'pairing_approved' : 'pairing_denied',
                                message: result === 'approved' ? '已批准设备配对申请' : '已拒绝设备配对申请',
                                meta: { ip: clientIp(req) ?? 'unknown' },
                            });
                        }
                        jsonResponse(res, 200, { result }, { 'cache-control': 'no-store' });
                    }
                    catch (error) {
                        reportRemoteAccessError(req, res, '处理配对申请失败', error);
                    }
                },
            }),
        ];
        return () => {
            for (const unregister of unregisters)
                unregister();
        };
    }, 'web-auth: remote access routes');
    // ── 4d. Built-in update channel (protected like the remote restart routes) ──
    // The plugin never downloads files itself: it asks the harness plugin manager
    // for facts and delegates the install to `pnpm add` in the profile directory
    // (see `plugin-update-install.ts` for why `updateBundle` cannot be used here).
    // `ctx.get` deliberately avoids an `inject` requirement so a host without the
    // service still loads this plugin (and reports `unsupported`). Registered
    // after the `webServer.register` wrapper so every update endpoint sits behind
    // both our session gate and upstream's admission.
    const updateService = new UpdateService({
        resolveManager: () => ctx.get('pluginManager'),
        currentVersion: pluginManifest.version ?? '',
        installExactVersion: createProfileInstaller(ctx),
        isBlocked: () => dshUpgradeService?.isInProgress() === true,
    });
    ctx.effect(() => {
        const startup = ctx.get(WEB_STARTUP_SERVICE);
        const unregisters = createPluginUpdateRoutes({
            service: updateService,
            publicUrl: startup?.publicUrl,
            expectedProtocol: webServer.protocol === 'https:' ? 'https:' : undefined,
            onEvent: (event) => {
                eventLog.record({
                    source: 'update',
                    level: event.level,
                    event: event.event,
                    message: event.message,
                    ...(event.meta !== undefined ? { meta: event.meta } : {}),
                });
            },
        }).map(route => webServer.register(route));
        return () => {
            for (const unregister of unregisters)
                unregister();
        };
    }, 'web-auth: plugin update routes');
    // ── 4e. DSH host upgrade channel (self-respawn mode only) ─────────────────
    // The running server never installs the launcher itself: it writes a journal
    // and a detached worker performs the global install after this process has
    // exited, then launches the replacement and verifies it through this
    // plugin's public login/about surface. Only self-respawn mode is eligible
    // because an external supervisor would restart the server mid-install.
    dshUpgradeService = new DshUpgradeService({
        ...(installAnchor === undefined ? {} : { installAnchorPath: installAnchor }),
        ...(storageDir === undefined ? {} : { storageDir }),
        argvEntry: process.argv[1],
        ...(pluginManifest.version === undefined ? {} : { pluginVersion: pluginManifest.version }),
        ...(hostVersion === undefined ? {} : { hostVersion }),
        ...(pluginCompatibility.ranges === undefined ? {} : { pluginDshRanges: pluginCompatibility.ranges }),
        ...(pluginCompatibility.error === undefined ? {} : { pluginManifestError: pluginCompatibility.error }),
        isPluginUpdateApplying: () => updateService.isApplying(),
        getPluginOnlineIneligibility: () => updateService.onlineIneligibilityStatus(),
        resolveManager: () => ctx.get('pluginManager'),
        getRestartStatus: () => restartController.getStatus(),
        getHealth: () => {
            const host = typeof webServer.host === 'string' ? webServer.host : '127.0.0.1';
            const port = typeof webServer.port === 'number' ? webServer.port : 3080;
            const protocol = webServer.protocol === 'https:' ? 'https' : 'http';
            const config = webServer.config;
            const configuredPort = typeof config?.port === 'number' ? config.port : undefined;
            return {
                protocol,
                hosts: dshUpgradeHealthHosts(host),
                port,
                ...(configuredPort === undefined ? {} : { configuredPort }),
            };
        },
        onEvent: (event) => {
            eventLog.record({
                source: 'update',
                level: event.level,
                event: event.event,
                message: event.message,
                ...(event.meta !== undefined ? { meta: event.meta } : {}),
            });
        },
    });
    const activeDshUpgradeService = dshUpgradeService;
    ctx.effect(() => {
        const startup = ctx.get(WEB_STARTUP_SERVICE);
        const expectedProtocol = webServer.protocol === 'https:' ? 'https:' : undefined;
        const unregisters = createDshUpgradeRoutes({
            service: activeDshUpgradeService,
            publicUrl: startup?.publicUrl,
            ...(expectedProtocol === undefined ? {} : { expectedProtocol }),
            requestExit: (res) => {
                scheduleExitAfterResponse(res, () => {
                    const appExit = ctx.get('appExit');
                    if (appExit === undefined) {
                        ctx.logger.warn('web-auth: DSH upgrade accepted but appExit is unavailable; the worker will time out');
                        return;
                    }
                    try {
                        appExit(0);
                    }
                    catch (error) {
                        ctx.logger.error?.('web-auth: DSH upgrade appExit failed:', error);
                    }
                });
            },
        }).map(route => webServer.register(route));
        return () => {
            for (const unregister of unregisters)
                unregister();
        };
    }, 'web-auth: dsh upgrade routes');
    // ── 5. Provide the auth service ───────────────────────────────────────────
    ctx.effect(() => () => { closeAllSessionConnections(); }, 'web-auth: session connections');
    const service = {
        authenticate(request) {
            return isAuthorized(request);
        },
    };
    ctx.provide('webAuth', service);
    const credentialsState = hasCredentials() ? 'set' : 'not set';
    ctx.logger.info('web-auth: active (bind host %s, tls %s, credentials: %s)', bindHost, secure ? 'on' : 'off', credentialsState);
    eventLog.record({
        source: 'service',
        level: 'info',
        event: 'auth_active',
        message: 'web-auth 已启动',
        meta: { bindHost, tls: secure ? 'on' : 'off', credentials: credentialsState },
    });
    void ctx.get(WEB_STARTUP_SERVICE); // ensure injection is satisfied
}
