import { describe, expect, it } from 'vitest'
import {
  normalizePairingSourceIp,
  parsePairingCredential,
  PAIRING_POLL_INTERVAL_MS,
  PAIRING_REQUEST_INTERVAL_MS,
  PAIRING_REQUEST_TTL_MS,
  PAIRING_TERMINAL_RETENTION_MS,
  PairingRequestStore,
} from '../src/pairing-store.ts'

const UUID_A = '00000000-0000-4000-8000-000000000001'
const UUID_B = '00000000-0000-4000-8000-000000000002'
const SECRET_A = 'A'.repeat(43)
const SECRET_B = 'B'.repeat(43)
const AUTHORITY = '192.0.2.10:3080'

function makeStore(overrides: { now?: () => number; requestIntervalMs?: number; pollIntervalMs?: number; maxRequests?: number; requestTtlMs?: number; maxActivePerSource?: number; terminalRetentionMs?: number } = {}) {
  let now = 1_000_000
  const clock = overrides.now ?? (() => now)
  const store = new PairingRequestStore({
    now: clock,
    requestIntervalMs: 0,
    pollIntervalMs: 0,
    ...overrides,
  })
  return {
    store,
    advance(ms: number) { now += ms },
    set(value: number) { now = value },
  }
}

async function okCookies(): Promise<string[]> {
  return ['dsh_sid=test; HttpOnly; Path=/']
}

describe('PairingRequestStore', () => {
  it('creates a ticket with an 8-character unambiguous code and no secret', () => {
    const { store } = makeStore()
    const ticket = store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })
    expect(ticket).not.toBe('busy')
    const value = ticket as Exclude<typeof ticket, 'busy'>
    expect(value.id).toBe(UUID_A)
    expect(value.code).toMatch(/^[2-9A-HJ-NP-Z]{8}$/u)
    expect(value.sourceIp).toBe('192.0.2.10')
    expect(value.pollIntervalMs).toBe(0)
    expect(value.expiresInMs).toBeGreaterThan(0)
    expect(Object.keys(value).sort()).toEqual(['code', 'expiresInMs', 'id', 'pollIntervalMs', 'sourceIp'])
    expect(store.list()).toHaveLength(1)
  })

  it('replays the same ticket for the same credential without renewing it', () => {
    const { store, advance } = makeStore({ requestIntervalMs: PAIRING_REQUEST_INTERVAL_MS })
    const first = store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    expect(first).not.toBe('busy')
    const initial = (first as Exclude<typeof first, 'busy'>).expiresInMs
    advance(1000)
    const replay = store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    expect(replay).not.toBe('busy')
    const value = replay as Exclude<typeof replay, 'busy'>
    expect(value.code).toBe((first as Exclude<typeof first, 'busy'>).code)
    expect(value.expiresInMs).toBe(initial - 1000)
    expect(store.list()).toHaveLength(1)

    // Replaying creation after a decision still returns the retained ticket
    // and never reopens the request for approval.
    store.decide(UUID_A, 'allow')
    const afterDecision = store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    expect(afterDecision).not.toBe('busy')
    expect((afterDecision as Exclude<typeof afterDecision, 'busy'>).code).toBe(value.code)
    expect(store.list()).toHaveLength(0)
  })

  it('treats a reused id with another secret or authority as busy', () => {
    const { store } = makeStore()
    expect(store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })).not.toBe('busy')
    expect(store.create({ id: UUID_A, secret: SECRET_B }, { authority: AUTHORITY, sourceIp: null })).toBe('busy')
    expect(store.create({ id: UUID_A, secret: SECRET_A }, { authority: 'other.example:3080', sourceIp: null })).toBe('busy')
  })

  it('rate-limits creations and bounds the pool', () => {
    const { store, advance } = makeStore({ requestIntervalMs: PAIRING_REQUEST_INTERVAL_MS })
    expect(store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })).not.toBe('busy')
    expect(store.create({ id: UUID_B, secret: SECRET_B }, { authority: AUTHORITY, sourceIp: null })).toBe('busy')
    advance(PAIRING_REQUEST_INTERVAL_MS)
    expect(store.create({ id: UUID_B, secret: SECRET_B }, { authority: AUTHORITY, sourceIp: null })).not.toBe('busy')

    const bounded = makeStore({ maxRequests: 2 })
    expect(bounded.store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })).not.toBe('busy')
    expect(bounded.store.create({ id: UUID_B, secret: SECRET_B }, { authority: AUTHORITY, sourceIp: null })).not.toBe('busy')
    expect(bounded.store.create({ id: '00000000-0000-4000-8000-000000000003', secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })).toBe('busy')
  })

  it('lists only pending requests and removes them after a decision', () => {
    const { store } = makeStore()
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })
    expect(store.list()).toEqual([{ id: UUID_A, code: expect.any(String), sourceIp: '192.0.2.10', expiresInMs: expect.any(Number) }])
    expect(store.decide(UUID_A, 'allow')).toBe('approved')
    expect(store.list()).toEqual([])
    // First decision wins, even when retried or reversed.
    expect(store.decide(UUID_A, 'deny')).toBe('approved')
    expect(store.decide(UUID_B, 'allow')).toBe('unavailable')
  })

  it('keeps a denial and makes repeated decisions idempotent', () => {
    const { store } = makeStore()
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    expect(store.decide(UUID_A, 'deny')).toBe('denied')
    expect(store.decide(UUID_A, 'allow')).toBe('denied')
    expect(store.list()).toEqual([])
  })

  it('only answers polls with the matching secret, authority and live ticket', async () => {
    const { store } = makeStore({ pollIntervalMs: PAIRING_POLL_INTERVAL_MS })
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    expect(await store.poll(UUID_A, SECRET_B, AUTHORITY, false, okCookies)).toEqual({ status: 'expired' })
    expect(await store.poll(UUID_A, SECRET_A, 'other.example:3080', false, okCookies)).toEqual({ status: 'expired' })
    expect(await store.poll(UUID_B, SECRET_B, AUTHORITY, false, okCookies)).toEqual({ status: 'expired' })
    // First poll is inside the initial interval.
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, okCookies)).toEqual({ status: 'slow-down' })
  })

  it('throttles status polls per ticket', async () => {
    const { store, advance } = makeStore({ pollIntervalMs: PAIRING_POLL_INTERVAL_MS })
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    advance(PAIRING_POLL_INTERVAL_MS)
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, okCookies)).toEqual({ status: 'pending' })
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, okCookies)).toEqual({ status: 'slow-down' })
    advance(PAIRING_POLL_INTERVAL_MS)
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, okCookies)).toEqual({ status: 'pending' })
  })

  it('delivers cookies once after approval and replays the same cookies until expiry', async () => {
    const { store, advance } = makeStore({ pollIntervalMs: PAIRING_POLL_INTERVAL_MS })
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    store.decide(UUID_A, 'allow')
    advance(PAIRING_POLL_INTERVAL_MS)
    let issued = 0
    const cookies = ['dsh_sid=abc; HttpOnly; Path=/']
    const issue = async (): Promise<string[]> => {
      issued += 1
      return cookies
    }
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)).toEqual({ status: 'completed', cookies })
    expect(issued).toBe(1)
    expect(store.decide(UUID_A, 'deny')).toBe('unavailable')
    advance(PAIRING_POLL_INTERVAL_MS)
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)).toEqual({ status: 'completed', cookies })
    expect(issued).toBe(1)
    // Cancelling after completion reports the completed state and keeps the
    // retryable cookie response instead of pretending it was withdrawn.
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, true, issue)).toEqual({ status: 'completed', cookies })
    expect(issued).toBe(1)
    // A completed ticket stays collectable until expiry, then disappears.
    advance(PAIRING_REQUEST_TTL_MS)
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)).toEqual({ status: 'expired' })
  })

  it('shares one delivery across concurrent polls', async () => {
    const { store } = makeStore({ pollIntervalMs: 0 })
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    store.decide(UUID_A, 'allow')
    let calls = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const issue = async (): Promise<string[]> => {
      calls += 1
      await gate
      return ['dsh_sid=shared; HttpOnly; Path=/']
    }
    const first = store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)
    const second = store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)
    release?.()
    const [a, b] = await Promise.all([first, second])
    expect(calls).toBe(1)
    expect(a).toEqual({ status: 'completed', cookies: ['dsh_sid=shared; HttpOnly; Path=/'] })
    expect(b).toEqual(a)
  })

  it('keeps the approval when the issuer fails and lets a later poll retry', async () => {
    const { store, advance } = makeStore({ pollIntervalMs: PAIRING_POLL_INTERVAL_MS })
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    store.decide(UUID_A, 'allow')
    advance(PAIRING_POLL_INTERVAL_MS)
    let attempts = 0
    const issue = async (): Promise<string[] | undefined> => {
      attempts += 1
      if (attempts === 1) return undefined
      return ['dsh_sid=retry; HttpOnly; Path=/']
    }
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)).toEqual({ status: 'unavailable' })
    advance(PAIRING_POLL_INTERVAL_MS)
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)).toEqual({
      status: 'completed',
      cookies: ['dsh_sid=retry; HttpOnly; Path=/'],
    })
    expect(attempts).toBe(2)
  })

  it('never issues cookies for a denied, cancelled or expired request', async () => {
    const { store, advance } = makeStore({ pollIntervalMs: 0 })
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    store.decide(UUID_A, 'deny')
    store.create({ id: UUID_B, secret: SECRET_B }, { authority: AUTHORITY, sourceIp: null })
    let issued = 0
    const issue = async (): Promise<string[]> => {
      issued += 1
      return ['dsh_sid=nope; HttpOnly; Path=/']
    }
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)).toEqual({ status: 'denied' })
    expect(await store.poll(UUID_B, SECRET_B, AUTHORITY, true, issue)).toEqual({ status: 'cancelled' })
    expect(await store.poll(UUID_B, SECRET_B, AUTHORITY, false, issue)).toEqual({ status: 'cancelled' })
    expect(issued).toBe(0)

    store.create({ id: '00000000-0000-4000-8000-000000000003', secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    store.decide('00000000-0000-4000-8000-000000000003', 'allow')
    advance(PAIRING_REQUEST_TTL_MS + 1)
    expect(await store.poll('00000000-0000-4000-8000-000000000003', SECRET_A, AUTHORITY, false, issue)).toEqual({ status: 'expired' })
    expect(issued).toBe(0)
  })

  it('cancels an approved request before its cookies were collected', async () => {
    const { store } = makeStore({ pollIntervalMs: 0 })
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    store.decide(UUID_A, 'allow')
    let issued = 0
    const issue = async (): Promise<string[]> => {
      issued += 1
      return ['dsh_sid=late; HttpOnly; Path=/']
    }
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, true, issue)).toEqual({ status: 'cancelled' })
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)).toEqual({ status: 'cancelled' })
    expect(issued).toBe(0)
  })

  it('honours the default limits', () => {
    const { store } = makeStore({ requestIntervalMs: PAIRING_REQUEST_INTERVAL_MS, pollIntervalMs: PAIRING_POLL_INTERVAL_MS })
    const ticket = store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    expect(ticket).not.toBe('busy')
    expect(PAIRING_REQUEST_TTL_MS).toBe(5 * 60 * 1000)
    expect(PAIRING_POLL_INTERVAL_MS).toBe(2000)
    expect(PAIRING_REQUEST_INTERVAL_MS).toBe(1000)
    expect((ticket as Exclude<typeof ticket, 'busy'>).pollIntervalMs).toBe(PAIRING_POLL_INTERVAL_MS)
    expect((ticket as Exclude<typeof ticket, 'busy'>).expiresInMs).toBe(PAIRING_REQUEST_TTL_MS)
  })

  it('completes an in-flight delivery instead of cancelling behind a minted session', async () => {
    const { store } = makeStore({ pollIntervalMs: 0 })
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    store.decide(UUID_A, 'allow')
    let calls = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const issue = async (): Promise<string[]> => {
      calls += 1
      await gate
      return ['dsh_sid=inflight; HttpOnly; Path=/']
    }
    const polling = store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)
    // Let the delivery start and wait on its issuer.
    await Promise.resolve()
    const cancelling = store.poll(UUID_A, SECRET_A, AUTHORITY, true, issue)
    release?.()
    const expected = { status: 'completed', cookies: ['dsh_sid=inflight; HttpOnly; Path=/'] }
    expect(await polling).toEqual(expected)
    expect(await cancelling).toEqual(expected)
    expect(calls).toBe(1)
    expect(store.list()).toEqual([])
  })

  it('expires a ticket that crosses its deadline while the issuer is awaiting', async () => {
    const { store, advance } = makeStore({ pollIntervalMs: 0 })
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    store.decide(UUID_A, 'allow')
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    let guard: (() => boolean) | undefined
    let issued = 0
    const issue = async (stillWanted: () => boolean): Promise<string[] | undefined> => {
      guard = stillWanted
      await gate
      if (!stillWanted()) return undefined
      issued += 1
      return ['dsh_sid=late; HttpOnly; Path=/']
    }
    const polling = store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)
    await Promise.resolve()
    advance(PAIRING_REQUEST_TTL_MS + 1)
    release?.()
    expect(await polling).toEqual({ status: 'expired' })
    expect(guard?.()).toBe(false)
    expect(issued).toBe(0)
    expect(store.list()).toEqual([])
    // A retry after expiry also sees nothing.
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)).toEqual({ status: 'expired' })
  })

  it('keeps the approval when the issuer throws and lets a later poll retry', async () => {
    const { store, advance } = makeStore({ pollIntervalMs: PAIRING_POLL_INTERVAL_MS })
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    store.decide(UUID_A, 'allow')
    advance(PAIRING_POLL_INTERVAL_MS)
    let attempts = 0
    const issue = async (): Promise<string[]> => {
      attempts += 1
      if (attempts === 1) throw new Error('ledger write failed')
      return ['dsh_sid=retry; HttpOnly; Path=/']
    }
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)).toEqual({ status: 'unavailable' })
    advance(PAIRING_POLL_INTERVAL_MS)
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, issue)).toEqual({
      status: 'completed',
      cookies: ['dsh_sid=retry; HttpOnly; Path=/'],
    })
    expect(attempts).toBe(2)
  })

  it('caps retained requests per source address and frees them with the retention window', () => {
    const { store, advance } = makeStore({ maxRequests: 10, maxActivePerSource: 2 })
    const uuidC = '00000000-0000-4000-8000-000000000003'
    const uuidD = '00000000-0000-4000-8000-000000000004'
    expect(store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })).not.toBe('busy')
    expect(store.create({ id: UUID_B, secret: SECRET_B }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })).not.toBe('busy')
    expect(store.create({ id: uuidC, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })).toBe('busy')
    expect(store.create({ id: uuidC, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: '192.0.2.11' })).not.toBe('busy')
    // Denied/cancelled tickets keep occupying their source's quota during the
    // short retention window, so creating and cancelling cannot refill it.
    expect(store.decide(UUID_A, 'deny')).toBe('denied')
    expect(store.create({ id: uuidD, secret: SECRET_B }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })).toBe('busy')
    advance(PAIRING_TERMINAL_RETENTION_MS)
    expect(store.create({ id: uuidD, secret: SECRET_B }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })).not.toBe('busy')
  })

  it('does not let a create-and-cancel loop bypass the per-source cap', async () => {
    const { store, advance } = makeStore({ maxRequests: 10, maxActivePerSource: 2 })
    const uuidC = '00000000-0000-4000-8000-000000000003'
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, true, async () => undefined)).toEqual({ status: 'cancelled' })
    store.create({ id: UUID_B, secret: SECRET_B }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })
    expect(await store.poll(UUID_B, SECRET_B, AUTHORITY, true, async () => undefined)).toEqual({ status: 'cancelled' })
    // Both cancelled rows still count against the source, so a third ticket
    // cannot occupy the global creation gate immediately.
    expect(store.create({ id: uuidC, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })).toBe('busy')
    advance(PAIRING_TERMINAL_RETENTION_MS)
    expect(store.create({ id: uuidC, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })).not.toBe('busy')
  })

  it('lets a completed login be followed by another pairing from the same source', async () => {
    const { store } = makeStore({ maxRequests: 10, maxActivePerSource: 1, pollIntervalMs: 0 })
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })
    store.decide(UUID_A, 'allow')
    expect(await store.poll(UUID_A, SECRET_A, AUTHORITY, false, async () => ['dsh_sid=one; HttpOnly; Path=/']))
      .toEqual({ status: 'completed', cookies: ['dsh_sid=one; HttpOnly; Path=/'] })
    // Completed logins do not count against the source quota.
    expect(store.create({ id: UUID_B, secret: SECRET_B }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })).not.toBe('busy')
    expect(store.create({ id: '00000000-0000-4000-8000-000000000003', secret: SECRET_A }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })).toBe('busy')
  })

  it('frees terminal capacity after the retention window', async () => {
    const { store, advance } = makeStore({ maxRequests: 2, maxActivePerSource: 4 })
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })
    store.decide(UUID_A, 'deny')
    store.create({ id: UUID_B, secret: SECRET_B }, { authority: AUTHORITY, sourceIp: '192.0.2.10' })
    expect(await store.poll(UUID_B, SECRET_B, AUTHORITY, true, async () => undefined)).toEqual({ status: 'cancelled' })
    expect(store.list()).toEqual([])
    // Pool is full with one denied and one cancelled record.
    const uuidC = '00000000-0000-4000-8000-000000000005'
    expect(store.create({ id: uuidC, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: '192.0.2.12' })).toBe('busy')
    // After the terminal retention window both records leave and capacity returns.
    advance(PAIRING_TERMINAL_RETENTION_MS)
    expect(store.create({ id: uuidC, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: '192.0.2.12' })).not.toBe('busy')
  })

  it('retains only a digest of the applicant secret', () => {
    const { store } = makeStore()
    const ticket = store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    expect(JSON.stringify(ticket)).not.toContain(SECRET_A)
    expect(JSON.stringify(store.list())).not.toContain(SECRET_A)
    const internal = store as unknown as {
      records: Map<string, { secretDigest?: Buffer; secret?: unknown }>
    }
    const record = internal.records.get(UUID_A)
    expect(record?.secret).toBeUndefined()
    expect(record?.secretDigest).toBeInstanceOf(Buffer)
    expect(record?.secretDigest?.byteLength).toBe(32)
    expect(record?.secretDigest?.equals(Buffer.from(SECRET_A))).toBe(false)
    expect(JSON.stringify(record)).not.toContain(SECRET_A)
  })

  it('clears every request on demand', () => {
    const { store } = makeStore()
    store.create({ id: UUID_A, secret: SECRET_A }, { authority: AUTHORITY, sourceIp: null })
    store.clear()
    expect(store.list()).toEqual([])
    expect(store.decide(UUID_A, 'allow')).toBe('unavailable')
  })
})

describe('pairing helpers', () => {
  it('normalizes IPv4-mapped addresses and leaves other addresses alone', () => {
    expect(normalizePairingSourceIp('::ffff:192.168.5.10')).toBe('192.168.5.10')
    expect(normalizePairingSourceIp('::1')).toBe('::1')
    expect(normalizePairingSourceIp('fe80::1%eth0')).toBe('fe80::1%eth0')
    expect(normalizePairingSourceIp(' 192.0.2.10 ')).toBe('192.0.2.10')
    expect(normalizePairingSourceIp(undefined)).toBeNull()
    expect(normalizePairingSourceIp('')).toBeNull()
  })

  it('accepts only a UUID id and a 43-character base64url secret', () => {
    expect(parsePairingCredential({ id: UUID_A, secret: SECRET_A })).toEqual({ id: UUID_A, secret: SECRET_A })
    expect(parsePairingCredential({ id: UUID_A, secret: SECRET_A, extra: 1 })).toEqual({ id: UUID_A, secret: SECRET_A })
    expect(parsePairingCredential({ id: 'not-a-uuid', secret: SECRET_A })).toBeUndefined()
    expect(parsePairingCredential({ id: UUID_A, secret: 'short' })).toBeUndefined()
    expect(parsePairingCredential({ id: UUID_A, secret: `${SECRET_A}!` })).toBeUndefined()
    expect(parsePairingCredential({ id: UUID_A, secret: 'A'.repeat(42) })).toBeUndefined()
    expect(parsePairingCredential({ id: 1, secret: SECRET_A })).toBeUndefined()
    expect(parsePairingCredential({})).toBeUndefined()
    expect(parsePairingCredential(null)).toBeUndefined()
    expect(parsePairingCredential([])).toBeUndefined()
    expect(parsePairingCredential('text')).toBeUndefined()
  })
})
