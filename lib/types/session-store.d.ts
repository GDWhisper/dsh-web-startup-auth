/**
 * Persistent, revocable session ledger for the `dsh_sid` browser session.
 *
 * The cookie remains a signed HMAC token, but a session issued by this
 * version carries an additional random id. The ledger stores only the
 * SHA-256 digest of that id, the device label and the absolute expiry, so a
 * leaked ledger cannot be replayed as a cookie. Validation requires both a
 * valid cookie signature and a live ledger record; the cookie payload alone
 * is therefore revocable per device.
 *
 * A cookie with no id is a legacy session from before the ledger existed and
 * remains accepted until its own signed expiry. Legacy sessions enter this
 * ledger only through the controlled adoption paths in `auth.ts`; a row marked
 * `deferred` is a WebSocket handshake placeholder whose cookie has not reached
 * the browser yet and is pruned on the next activation.
 *
 * The file is a sibling of the credential file (`web-auth-sessions.json` by
 * default), written atomically with mode 0600. Loading a damaged file yields
 * an empty ledger with a warning instead of breaking plugin activation: the
 * failure direction is closed (existing sessions stop validating), not open.
 */
import { type DeviceKind, type RichDeviceInfo } from './device-info.ts';
/** Displayable device fields derived from the User-Agent header. */
export interface SessionDevice {
    browser?: string;
    platform?: string;
    browserVersion?: string;
    platformVersion?: string;
    model?: string;
    kind?: DeviceKind;
}
/**
 * How a session entered the ledger when it was not a normal password/invite/
 * pairing login. Legacy sessions replaced an old `{u,e}` cookie; loopback
 * sessions were adopted for an implicitly trusted local browser and remain
 * passive while loopback trust is active.
 */
export type SessionOrigin = 'legacy' | 'loopback';
/** One device-bound login session. */
export interface SessionRecord {
    /** SHA-256 digest of the raw cookie session id. */
    id: string;
    username: string;
    createdAt: number;
    expiresAt: number;
    browser?: string;
    platform?: string;
    browserVersion?: string;
    platformVersion?: string;
    model?: string;
    kind?: DeviceKind;
    /** Optional Device Hub directory UUID linked to this session. */
    deviceId?: string;
    origin?: SessionOrigin;
    /**
     * True while an adopted session only exists because a WebSocket handshake
     * was tracked; its cookie has not been delivered to the browser yet.
     */
    deferred?: boolean;
}
/** Options for {@link SessionLedger}. */
export interface SessionLedgerOptions {
    now?: () => number;
    onWarning?: (message: string) => void;
    maxRecords?: number;
}
/** SHA-256 of a raw cookie session id, base64url encoded. */
export declare function sessionRecordId(sessionId: string): string;
/**
 * Fingerprint of the credentials signing secret.
 * @param secret - stored session HMAC secret.
 * @returns a non-secret digest used to detect secret rotation.
 */
export declare function secretFingerprint(secret: string): string;
/**
 * Derive display fields from a User-Agent header.
 * @param userAgent - raw User-Agent value, if present.
 * @returns browser and OS labels, omitted when unrecognized.
 */
export declare function describeDevice(userAgent: string | undefined): SessionDevice;
/**
 * A bounded, persisted session ledger.
 */
export declare class SessionLedger {
    private readonly file;
    private readonly records;
    private readonly now;
    private readonly onWarning?;
    private readonly maxRecords;
    private fingerprint;
    /**
     * @param file - ledger file path.
     * @param options - clock, warning sink and retention bound.
     */
    constructor(file: string, options?: SessionLedgerOptions);
    private warn;
    private load;
    private prune;
    private save;
    /**
     * Adopt the current credentials secret fingerprint.
     *
     * A changed fingerprint (password/username reset, manual recovery) drops
     * every managed session; the credential rotation already invalidated the
     * corresponding cookies.
     * @param fingerprint - digest of the current signing secret, or undefined
     * when no credentials are registered.
     */
    setSecretFingerprint(fingerprint: string | undefined): void;
    /**
     * Digest of the secret the ledger currently trusts, or undefined when the
     * ledger has not adopted one yet. Callers compare this before rotating so
     * they can react to a change (closing connections, cancelling invitations).
     * @returns the adopted fingerprint, if any.
     */
    currentSecretFingerprint(): string | undefined;
    /**
     * Create and persist a session.
     * @param input - owning username, absolute expiry and display fields.
     * @returns the raw cookie session id and its stored record.
     */
    create(input: {
        username: string;
        expiresAt: number;
        browser?: string;
        platform?: string;
        browserVersion?: string;
        platformVersion?: string;
        model?: string;
        kind?: DeviceKind;
        deviceId?: string;
        origin?: SessionOrigin;
        deferred?: boolean;
    }): {
        sessionId: string;
        record: SessionRecord;
    };
    /**
     * Validate a raw cookie session id.
     * @param sessionId - raw id carried by the cookie.
     * @returns a copy of the live record, or undefined when unknown/expired.
     */
    validate(sessionId: string): SessionRecord | undefined;
    /**
     * Mark a deferred session as delivered (its cookie has reached the browser)
     * and persist the change. Used when the access panel reuses a session first
     * created during a WebSocket handshake.
     * @param id - stored record id.
     * @returns true when a deferred record was updated.
     */
    markDelivered(id: string): boolean;
    /**
     * Enrich stored device metadata when richer Client Hints arrive on a later
     * request. Persists only when at least one field actually changed.
     */
    updateDevice(id: string, incoming: RichDeviceInfo): boolean;
    /**
     * Record the Device Hub directory UUID associated with this session.
     */
    setDeviceId(id: string, deviceId: string): boolean;
    /**
     * Read one live record by its stored id.
     * @param id - stored record id (SHA-256 digest).
     * @returns a copy of the record, or undefined when absent or expired.
     */
    get(id: string): SessionRecord | undefined;
    /**
     * List live records, newest first. Expired entries are pruned and persisted
     * when removal occurs.
     * @returns detached record copies.
     */
    list(): SessionRecord[];
    /**
     * Revoke one record by its stored id.
     * @param id - stored record id (the hash exposed to the owner UI).
     * @returns true when a record was removed.
     */
    revoke(id: string): boolean;
    /** Revoke every managed session and persist the empty ledger. */
    revokeAll(): void;
}
