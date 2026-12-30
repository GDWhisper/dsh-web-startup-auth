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

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/** Default lifetime of one pairing request (matches the official default). */
export const PAIRING_REQUEST_TTL_MS = 5 * 60 * 1000

/** Maximum retained requests (pending or terminal) before new creations are refused. */
export const PAIRING_MAX_REQUESTS = 32

/** Minimum interval between two creations across all applicants. */
export const PAIRING_REQUEST_INTERVAL_MS = 1000

/** Minimum interval between two status polls of the same ticket. */
export const PAIRING_POLL_INTERVAL_MS = 2000

/**
 * Maximum retained requests one source address may hold at once. Pending,
 * approved, denied and cancelled tickets all count until they are pruned, so
 * a create-then-cancel loop cannot bypass the per-source bound; completed
 * logins do not block later pairing from the same address.
 */
export const PAIRING_MAX_ACTIVE_PER_SOURCE = 4

/** How long a denied or cancelled ticket stays readable before freeing its slot. */
export const PAIRING_TERMINAL_RETENTION_MS = 30_000

/** Shape of an applicant-generated request id (UUID). */
export const PAIRING_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

/** Shape of an applicant-generated secret (32 random bytes, base64url). */
export const PAIRING_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/u

/** Unambiguous display-code alphabet (no 0/O/1/I). */
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

/** Owner decision for a pending request. */
export type PairingDecision = 'allow' | 'deny'

/** Outcome of an owner decision; the first committed decision wins. */
export type PairingDecisionResult = 'approved' | 'denied' | 'unavailable'

/** A request as shown to the owner; never contains the applicant's secret. */
export interface PendingPairingRequest {
  id: string
  code: string
  /** Normalized source IP observed on the creating connection, or null. */
  sourceIp: string | null
  /** Remaining lifetime in milliseconds. */
  expiresInMs: number
}

/** Response to the applicant's creation call; the secret is the one it sent. */
export interface PairingTicket extends PendingPairingRequest {
  /** Minimum interval between status polls. */
  pollIntervalMs: number
}

/** Result of polling or cancelling one ticket. */
export type PairingPoll =
  | { status: 'pending' | 'denied' | 'cancelled' | 'expired' | 'slow-down' }
  | { status: 'unavailable' }
  | { status: 'completed'; cookies: string[] }

/** Clock and limit overrides (tests inject a deterministic clock). */
export interface PairingStoreOptions {
  now?: () => number
  requestTtlMs?: number
  maxRequests?: number
  requestIntervalMs?: number
  pollIntervalMs?: number
  maxActivePerSource?: number
  terminalRetentionMs?: number
}

type PairingOutcome =
  | { status: 'pending' }
  | { status: 'approved' }
  | { status: 'denied' }
  | { status: 'cancelled' }
  | { status: 'completed'; cookies: string[] }

interface PairingRecord {
  id: string
  code: string
  secretDigest: Buffer
  authority: string
  sourceIp: string | null
  expiresAt: number
  nextPollAt: number
  outcome: PairingOutcome
  /** When a denied or cancelled ticket entered its terminal state. */
  settledAt?: number
  delivery?: Promise<PairingPoll>
}

/** SHA-256 digest of an applicant secret (only the digest is retained). */
function digestSecret(secret: string): Buffer {
  return createHash('sha256').update(secret).digest()
}

/** Constant-time comparison of an applicant secret against its retained digest. */
function matchesSecret(secret: string, expected: Buffer): boolean {
  const actual = digestSecret(secret)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/**
 * Normalize an address accepted from a socket for display.
 *
 * Forwarded headers are deliberately ignored: behind a proxy the code is
 * shown with the proxy's address, never a client-supplied value.
 * @param address - raw `socket.remoteAddress`.
 * @returns IPv4-mapped IPv6 folded to IPv4, or the address as-is; null when absent.
 */
export function normalizePairingSourceIp(address: string | undefined): string | null {
  const raw = typeof address === 'string' ? address.trim() : ''
  if (raw === '') return null
  if (raw.startsWith('::ffff:')) {
    const tail = raw.slice('::ffff:'.length)
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(tail)) return tail
  }
  return raw
}

/**
 * Whether a parsed request body carries a well-formed pairing credential.
 * @param body - parsed JSON value; non-objects are rejected without throwing.
 * @returns the validated credential, or undefined for any malformed body.
 */
export function parsePairingCredential(body: unknown): { id: string; secret: string } | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined
  const value = body as Record<string, unknown>
  const id = typeof value.id === 'string' ? value.id : ''
  const secret = typeof value.secret === 'string' ? value.secret : ''
  if (!PAIRING_ID_PATTERN.test(id) || !PAIRING_SECRET_PATTERN.test(secret)) return undefined
  return { id, secret }
}

/** Bounded, process-local pairing request pool for one plugin activation. */
export class PairingRequestStore {
  private readonly records = new Map<string, PairingRecord>()
  private readonly now: () => number
  private readonly requestTtlMs: number
  private readonly maxRequests: number
  private readonly requestIntervalMs: number
  private readonly pollIntervalMs: number
  private readonly maxActivePerSource: number
  private readonly terminalRetentionMs: number
  private nextCreationAt = 0

  /**
   * @param options - clock and limit overrides.
   */
  constructor(options: PairingStoreOptions = {}) {
    this.now = options.now ?? Date.now
    this.requestTtlMs = options.requestTtlMs ?? PAIRING_REQUEST_TTL_MS
    this.maxRequests = options.maxRequests ?? PAIRING_MAX_REQUESTS
    this.requestIntervalMs = options.requestIntervalMs ?? PAIRING_REQUEST_INTERVAL_MS
    this.pollIntervalMs = options.pollIntervalMs ?? PAIRING_POLL_INTERVAL_MS
    this.maxActivePerSource = options.maxActivePerSource ?? PAIRING_MAX_ACTIVE_PER_SOURCE
    this.terminalRetentionMs = options.terminalRetentionMs ?? PAIRING_TERMINAL_RETENTION_MS
  }

  /**
   * Allocate a ticket or replay the retained one for the same identity.
   *
   * A repeated creation with the same id, secret and authority returns the
   * existing ticket without renewing its lifetime or changing a decision.
   * @param credential - applicant-generated id and secret.
   * @param context - listener authority and normalized source IP of the creating request.
   * @returns the ticket, or `'busy'` for a conflict, creation rate limit or full pool.
   */
  create(
    credential: { id: string; secret: string },
    context: { authority: string; sourceIp: string | null },
  ): PairingTicket | 'busy' {
    this.prune()
    const existing = this.records.get(credential.id)
    if (existing !== undefined) {
      if (existing.authority !== context.authority || !matchesSecret(credential.secret, existing.secretDigest)) {
        return 'busy'
      }
      return this.ticketView(existing)
    }
    const now = this.now()
    if (now < this.nextCreationAt || this.records.size >= this.maxRequests) return 'busy'
    // A single source may not monopolize the pool. Denied/cancelled rows keep
    // counting until the terminal retention window releases them, so a
    // create-then-cancel loop cannot bypass the per-source bound; completed
    // logins are excluded so success never blocks a later pairing.
    let retainedForSource = 0
    for (const record of this.records.values()) {
      if (record.sourceIp === context.sourceIp && record.outcome.status !== 'completed') retainedForSource += 1
    }
    if (retainedForSource >= this.maxActivePerSource) return 'busy'
    const record: PairingRecord = {
      id: credential.id,
      code: this.allocateCode(),
      secretDigest: digestSecret(credential.secret),
      authority: context.authority,
      sourceIp: context.sourceIp,
      expiresAt: now + this.requestTtlMs,
      nextPollAt: now + this.pollIntervalMs,
      outcome: { status: 'pending' },
    }
    this.records.set(record.id, record)
    this.nextCreationAt = now + this.requestIntervalMs
    return this.ticketView(record)
  }

  /**
   * Pending, unexpired requests for the owner's approval list.
   * @returns rows without any secret material.
   */
  list(): PendingPairingRequest[] {
    this.prune()
    return Array.from(this.records.values())
      .filter(record => record.outcome.status === 'pending')
      .map(record => this.pendingView(record))
  }

  /**
   * Ids of currently live pending or approved (awaiting delivery) tickets.
   * Prunes expired entries first so callers can reconcile external directories.
   */
  liveIds(): string[] {
    this.prune()
    const ids: string[] = []
    for (const record of this.records.values()) {
      if (record.outcome.status === 'pending' || record.outcome.status === 'approved') {
        ids.push(record.id)
      }
    }
    return ids
  }

  /**
   * Commit the owner's first decision.
   * @param id - request selected after comparing the displayed code.
   * @param decision - allow or deny access.
   * @returns committed decision, or `'unavailable'` once the request is gone or already collected.
   */
  decide(id: string, decision: PairingDecision): PairingDecisionResult {
    this.prune()
    const record = this.records.get(id)
    if (record === undefined) return 'unavailable'
    if (record.outcome.status === 'pending') {
      record.outcome = { status: decision === 'allow' ? 'approved' : 'denied' }
      if (decision === 'deny') record.settledAt = this.now()
    }
    return record.outcome.status === 'approved' || record.outcome.status === 'denied'
      ? record.outcome.status
      : 'unavailable'
  }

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
  async poll(
    id: string,
    secret: string,
    authority: string,
    cancel: boolean,
    issueCookie: (stillWanted: () => boolean) => Promise<string[] | undefined>,
  ): Promise<PairingPoll> {
    this.prune()
    const record = this.records.get(id)
    if (record === undefined || record.authority !== authority || !matchesSecret(secret, record.secretDigest)) {
      return { status: 'expired' }
    }
    if (cancel) {
      // If a collection is already in flight, wait for it instead of
      // cancelling behind a session that may have been minted. A completed
      // collection is reported as completed (the applicant's poll carries
      // the cookies); otherwise the cancellation now takes effect.
      if (record.delivery !== undefined) {
        try {
          await record.delivery
        } catch {
          // The delivery promise reports failures through its resolved value.
        }
        if (record.outcome.status === 'completed') return { status: 'completed', cookies: record.outcome.cookies }
      }
      if (record.outcome.status === 'pending' || record.outcome.status === 'approved') {
        record.outcome = { status: 'cancelled' }
        record.settledAt = this.now()
      }
      return this.pollResult(record)
    }
    const now = this.now()
    if (now < record.nextPollAt) return { status: 'slow-down' }
    record.nextPollAt = now + this.pollIntervalMs
    if (record.outcome.status !== 'approved') return this.pollResult(record)
    record.delivery ??= this.deliver(record, issueCookie).finally(() => {
      delete record.delivery
    })
    return record.delivery
  }

  /** Drop every request when the owning plugin unloads. */
  clear(): void {
    this.records.clear()
  }

  private stillDeliverable(record: PairingRecord): boolean {
    return this.records.get(record.id) === record
      && record.outcome.status === 'approved'
      && this.now() < record.expiresAt
  }

  /**
   * Resolve a delivery that produced no cookies without losing the approval
   * when the failure is transient: expiry expires the ticket, a cancellation
   * reports itself, and an issuer failure stays retryable.
   */
  private settleFailedDelivery(record: PairingRecord): PairingPoll {
    if (this.now() >= record.expiresAt) {
      this.records.delete(record.id)
      return { status: 'expired' }
    }
    if (record.outcome.status !== 'approved') return this.pollResult(record)
    return { status: 'unavailable' }
  }

  private async deliver(
    record: PairingRecord,
    issueCookie: (stillWanted: () => boolean) => Promise<string[] | undefined>,
  ): Promise<PairingPoll> {
    if (!this.stillDeliverable(record)) return this.settleFailedDelivery(record)
    let cookies: string[] | undefined
    try {
      cookies = await issueCookie(() => this.stillDeliverable(record))
    } catch {
      cookies = undefined
    }
    if (cookies === undefined || cookies.length === 0) return this.settleFailedDelivery(record)
    // The record may have been removed (expiry, rotation, unload) while the
    // issuer awaited; a session that was created then is still reported so
    // the applicant can use it rather than losing the cookie.
    if (record.outcome.status === 'completed') return { status: 'completed', cookies: record.outcome.cookies }
    if (record.outcome.status !== 'approved') return this.pollResult(record)
    record.outcome = { status: 'completed', cookies }
    return { status: 'completed', cookies }
  }

  private pollResult(record: PairingRecord): PairingPoll {
    const outcome = record.outcome
    if (outcome.status === 'completed') return { status: 'completed', cookies: outcome.cookies }
    // Approved is only observable through a successful delivery; callers
    // convert or deliver it before asking for a plain poll result.
    if (outcome.status === 'approved') return { status: 'pending' }
    return { status: outcome.status }
  }

  private ticketView(record: PairingRecord): PairingTicket {
    return {
      ...this.pendingView(record),
      pollIntervalMs: this.pollIntervalMs,
    }
  }

  private pendingView(record: PairingRecord): PendingPairingRequest {
    return {
      id: record.id,
      code: record.code,
      sourceIp: record.sourceIp,
      expiresInMs: Math.max(0, record.expiresAt - this.now()),
    }
  }

  private allocateCode(): string {
    for (let attempt = 0; attempt < 32; attempt += 1) {
      const bytes = randomBytes(8)
      let code = ''
      for (let index = 0; index < 8; index += 1) {
        code += CODE_ALPHABET[(bytes[index] ?? 0) & 31]
      }
      let taken = false
      for (const record of this.records.values()) {
        if (record.code === code) {
          taken = true
          break
        }
      }
      if (!taken) return code
    }
    // 32 collisions in a row is astronomically unlikely; keep the pool safe
    // rather than returning a duplicate display code.
    throw new Error('web-auth: unable to allocate a unique pairing code')
  }

  private prune(): void {
    const now = this.now()
    for (const record of this.records.values()) {
      if (record.expiresAt <= now) {
        this.records.delete(record.id)
        continue
      }
      const terminal = record.outcome.status === 'denied' || record.outcome.status === 'cancelled'
      if (terminal && record.settledAt !== undefined && now - record.settledAt >= this.terminalRetentionMs) {
        this.records.delete(record.id)
      }
    }
  }
}
