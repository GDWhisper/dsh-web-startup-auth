/**
 * Process-local device pairing requests.
 *
 * A browser that is not signed in can ask to pair: it generates an opaque
 * request id and a private secret locally, posts them to the anonymous pairing
 * route, and shows the short display code the Host assigns. The administrator
 * sees the code and the applicant's source IP in the settings tab, compares
 * both screens and approves or denies it. Only the applicant can poll the
 * ticket with its secret; an approved poll issues the regular managed session
 * cookie once and retains the same response for retries until expiry.
 *
 * The pool is in memory and bounded: a restart clears it, and nothing about a
 * pending request is persisted. The display code alone never authenticates an
 * applicant and the secret is stored only as a digest.
 */
/** Default lifetime of one pairing request (matches the official default). */
export declare const PAIRING_REQUEST_TTL_MS: number;
/** Maximum retained requests (pending or terminal) before new creations are refused. */
export declare const PAIRING_MAX_REQUESTS = 32;
/** Minimum interval between two creations across all applicants. */
export declare const PAIRING_REQUEST_INTERVAL_MS = 1000;
/** Minimum interval between two status polls of the same ticket. */
export declare const PAIRING_POLL_INTERVAL_MS = 2000;
/**
 * Maximum retained requests one source address may hold at once. Pending,
 * approved, denied and cancelled tickets all count until they are pruned, so
 * a create-then-cancel loop cannot bypass the per-source bound; completed
 * logins do not block later pairing from the same address.
 */
export declare const PAIRING_MAX_ACTIVE_PER_SOURCE = 4;
/** How long a denied or cancelled ticket stays readable before freeing its slot. */
export declare const PAIRING_TERMINAL_RETENTION_MS = 30000;
/** Shape of an applicant-generated request id (UUID). */
export declare const PAIRING_ID_PATTERN: RegExp;
/** Shape of an applicant-generated secret (32 random bytes, base64url). */
export declare const PAIRING_SECRET_PATTERN: RegExp;
/** Owner decision for a pending request. */
export type PairingDecision = 'allow' | 'deny';
/** Outcome of an owner decision; the first committed decision wins. */
export type PairingDecisionResult = 'approved' | 'denied' | 'unavailable';
/** A request as shown to the owner; never contains the applicant's secret. */
export interface PendingPairingRequest {
    id: string;
    code: string;
    /** Normalized source IP observed on the creating connection, or null. */
    sourceIp: string | null;
    /** Remaining lifetime in milliseconds. */
    expiresInMs: number;
}
/** Response to the applicant's creation call; the secret is the one it sent. */
export interface PairingTicket extends PendingPairingRequest {
    /** Minimum interval between status polls. */
    pollIntervalMs: number;
}
/** Result of polling or cancelling one ticket. */
export type PairingPoll = {
    status: 'pending' | 'denied' | 'cancelled' | 'expired' | 'slow-down';
} | {
    status: 'unavailable';
} | {
    status: 'completed';
    cookies: string[];
};
/** Clock and limit overrides (tests inject a deterministic clock). */
export interface PairingStoreOptions {
    now?: () => number;
    requestTtlMs?: number;
    maxRequests?: number;
    requestIntervalMs?: number;
    pollIntervalMs?: number;
    maxActivePerSource?: number;
    terminalRetentionMs?: number;
}
/**
 * Normalize an address accepted from a socket for display.
 *
 * Forwarded headers are deliberately ignored: behind a proxy the code is
 * shown with the proxy's address, never a client-supplied value.
 * @param address - raw `socket.remoteAddress`.
 * @returns IPv4-mapped IPv6 folded to IPv4, or the address as-is; null when absent.
 */
export declare function normalizePairingSourceIp(address: string | undefined): string | null;
/**
 * Whether a parsed request body carries a well-formed pairing credential.
 * @param body - parsed JSON value; non-objects are rejected without throwing.
 * @returns the validated credential, or undefined for any malformed body.
 */
export declare function parsePairingCredential(body: unknown): {
    id: string;
    secret: string;
} | undefined;
/** Bounded, process-local pairing request pool for one plugin activation. */
export declare class PairingRequestStore {
    private readonly records;
    private readonly now;
    private readonly requestTtlMs;
    private readonly maxRequests;
    private readonly requestIntervalMs;
    private readonly pollIntervalMs;
    private readonly maxActivePerSource;
    private readonly terminalRetentionMs;
    private nextCreationAt;
    /**
     * @param options - clock and limit overrides.
     */
    constructor(options?: PairingStoreOptions);
    /**
     * Allocate a ticket or replay the retained one for the same identity.
     *
     * A repeated creation with the same id, secret and authority returns the
     * existing ticket without renewing its lifetime or changing a decision.
     * @param credential - applicant-generated id and secret.
     * @param context - listener authority and normalized source IP of the creating request.
     * @returns the ticket, or `'busy'` for a conflict, creation rate limit or full pool.
     */
    create(credential: {
        id: string;
        secret: string;
    }, context: {
        authority: string;
        sourceIp: string | null;
    }): PairingTicket | 'busy';
    /**
     * Pending, unexpired requests for the owner's approval list.
     * @returns rows without any secret material.
     */
    list(): PendingPairingRequest[];
    /**
     * Ids of currently live pending or approved (awaiting delivery) tickets.
     * Prunes expired entries first so callers can reconcile external directories.
     */
    liveIds(): string[];
    /**
     * Commit the owner's first decision.
     * @param id - request selected after comparing the displayed code.
     * @param decision - allow or deny access.
     * @returns committed decision, or `'unavailable'` once the request is gone or already collected.
     */
    decide(id: string, decision: PairingDecision): PairingDecisionResult;
    /**
     * Poll or cancel one ticket.
     *
     * Only the applicant holding the secret can poll, and only its own listener
     * authority matches the ticket. Approval alone never issues a session; the
     * first poll after approval calls `issueCookie` once and retains its cookies
     * for later deliveries of the same ticket. A failed issuer leaves the
     * approval intact so a later poll can retry.
     * @param id - applicant's request identity.
     * @param secret - applicant's private secret.
     * @param authority - listener authority of this request.
     * @param cancel - withdraw the request instead of polling.
     * @param issueCookie - issues the session cookies when an approved ticket is collected;
     *        it receives a guard that must be checked immediately before creating
     *        the session so a cancellation or expiry during an await cannot mint
     *        an unwanted session.
     * @returns poll state, and the retained cookies only for a collected ticket.
     */
    poll(id: string, secret: string, authority: string, cancel: boolean, issueCookie: (stillWanted: () => boolean) => Promise<string[] | undefined>): Promise<PairingPoll>;
    /** Drop every request when the owning plugin unloads. */
    clear(): void;
    private stillDeliverable;
    /**
     * Resolve a delivery that produced no cookies without losing the approval
     * when the failure is transient: expiry expires the ticket, a cancellation
     * reports itself, and an issuer failure stays retryable.
     */
    private settleFailedDelivery;
    private deliver;
    private pollResult;
    private ticketView;
    private pendingView;
    private allocateCode;
    private prune;
}
