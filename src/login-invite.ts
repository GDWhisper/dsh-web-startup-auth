/**
 * In-memory one-time login invitations.
 *
 * An owner can issue one active invitation at a time. The token is returned
 * once, only its digest is retained, and a successful redemption consumes
 * it. A restart invalidates every invitation; that is intentional for a
 * short-lived credential and matches the 120-second default lifetime.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/** Default invitation lifetime: two minutes. */
export const LOGIN_INVITE_TTL_MS = 2 * 60 * 1000

/** Result of redeeming an invitation token. */
export type LoginInviteRedeemResult = 'ok' | 'expired' | 'invalid'

interface ActiveInvite {
  digest: Buffer
  expiresAt: number
}

/** Single-use, short-lived invitation store. */
export class LoginInviteStore {
  private active: ActiveInvite | undefined

  /**
   * @param now - clock source (injectable for tests).
   */
  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Issue a fresh invitation, replacing any previous one.
   * @param ttlMs - lifetime in milliseconds.
   * @returns the raw token (shown once) and its absolute expiry.
   */
  create(ttlMs: number = LOGIN_INVITE_TTL_MS): { token: string; expiresAt: number; ttlMs: number } {
    const now = this.now()
    const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? Math.floor(ttlMs) : LOGIN_INVITE_TTL_MS
    const token = randomBytes(32).toString('base64url')
    const expiresAt = now + ttl
    this.active = { digest: digestToken(token), expiresAt }
    return { token, expiresAt, ttlMs: ttl }
  }

  /** Cancel the currently active invitation, if any. */
  cancel(): void {
    this.active = undefined
  }

  /**
   * Attempt to consume an invitation token.
   * @param token - raw token from the login-link fragment.
   * @returns ok only for a live, matching, unused invitation.
   */
  redeem(token: string): LoginInviteRedeemResult {
    const active = this.active
    if (active === undefined) return 'invalid'
    if (active.expiresAt <= this.now()) {
      this.active = undefined
      return 'expired'
    }
    const digest = digestToken(token)
    if (digest.length !== active.digest.length || !timingSafeEqual(digest, active.digest)) return 'invalid'
    this.active = undefined
    return 'ok'
  }
}

function digestToken(token: string): Buffer {
  return createHash('sha256').update(token).digest()
}
