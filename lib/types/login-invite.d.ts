/**
 * In-memory one-time login invitations.
 *
 * An owner can issue one active invitation at a time. The token is returned
 * once, only its digest is retained, and a successful redemption consumes
 * it. A restart invalidates every invitation; that is intentional for a
 * short-lived credential and matches the 120-second default lifetime.
 */
/** Default invitation lifetime: two minutes. */
export declare const LOGIN_INVITE_TTL_MS: number;
/** Result of redeeming an invitation token. */
export type LoginInviteRedeemResult = 'ok' | 'expired' | 'invalid';
/** Single-use, short-lived invitation store. */
export declare class LoginInviteStore {
    private readonly now;
    private active;
    /**
     * @param now - clock source (injectable for tests).
     */
    constructor(now?: () => number);
    /**
     * Issue a fresh invitation, replacing any previous one.
     * @param ttlMs - lifetime in milliseconds.
     * @returns the raw token (shown once) and its absolute expiry.
     */
    create(ttlMs?: number): {
        token: string;
        expiresAt: number;
        ttlMs: number;
    };
    /** Cancel the currently active invitation, if any. */
    cancel(): void;
    /**
     * Attempt to consume an invitation token.
     * @param token - raw token from the login-link fragment.
     * @returns ok only for a live, matching, unused invitation.
     */
    redeem(token: string): LoginInviteRedeemResult;
}
