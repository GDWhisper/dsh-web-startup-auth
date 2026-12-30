import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  SessionLedger,
  describeDevice,
  secretFingerprint,
  sessionRecordId,
} from '../src/session-store.ts'

let dir: string
let file: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-session-ledger-'))
  file = join(dir, 'web-auth-sessions.json')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('describeDevice', () => {
  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', 'Microsoft Edge', 'Windows'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 'Safari', 'macOS'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1', 'Chrome', 'iOS'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0', 'Firefox', 'Linux'],
    ['Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', 'Chrome', 'Android'],
  ])('classifies %s', (ua, browser, platform) => {
    expect(describeDevice(ua)).toEqual({ browser, platform })
  })

  it('omits fields it cannot identify', () => {
    expect(describeDevice(undefined)).toEqual({})
    expect(describeDevice('curl/8.0')).toEqual({})
  })
})

describe('SessionLedger', () => {
  it('creates, validates, lists and persists a session', () => {
    let now = 1_000_000
    const ledger = new SessionLedger(file, { now: () => now })
    ledger.setSecretFingerprint('fp1')
    const created = ledger.create({
      username: 'admin',
      expiresAt: now + 60_000,
      browser: 'Chrome',
      platform: 'Linux',
    })
    expect(created.record.id).toBe(sessionRecordId(created.sessionId))
    expect(ledger.validate(created.sessionId)).toMatchObject({
      id: created.record.id,
      username: 'admin',
      browser: 'Chrome',
      platform: 'Linux',
    })
    expect(ledger.list()).toHaveLength(1)
    expect(ledger.validate('not-the-session')).toBeUndefined()

    const reopened = new SessionLedger(file, { now: () => now })
    expect(reopened.validate(created.sessionId)?.username).toBe('admin')
    if (process.platform !== 'win32') {
      expect(statSync(file).mode & 0o077).toBe(0)
    }
  })

  it('rejects an expired session and prunes it from the list', () => {
    let now = 1_000_000
    const ledger = new SessionLedger(file, { now: () => now })
    ledger.setSecretFingerprint('fp1')
    const created = ledger.create({ username: 'admin', expiresAt: now + 1_000 })
    now += 1_001
    expect(ledger.validate(created.sessionId)).toBeUndefined()
    expect(ledger.list()).toEqual([])
  })

  it('revokes one session and persists the revocation', () => {
    let now = 1_000_000
    const ledger = new SessionLedger(file, { now: () => now })
    ledger.setSecretFingerprint('fp1')
    const first = ledger.create({ username: 'admin', expiresAt: now + 60_000 })
    now += 1
    const second = ledger.create({ username: 'admin', expiresAt: now + 60_000 })
    expect(ledger.revoke(first.record.id)).toBe(true)
    expect(ledger.revoke(first.record.id)).toBe(false)
    expect(ledger.validate(first.sessionId)).toBeUndefined()
    expect(ledger.validate(second.sessionId)?.username).toBe('admin')

    const reopened = new SessionLedger(file, { now: () => now })
    expect(reopened.validate(second.sessionId)?.username).toBe('admin')
    expect(reopened.validate(first.sessionId)).toBeUndefined()
  })

  it('persists the deferred marker and clears it once the cookie is delivered', () => {
    const now = 1_000_000
    const ledger = new SessionLedger(file, { now: () => now })
    ledger.setSecretFingerprint('fp1')
    const created = ledger.create({
      username: 'admin',
      expiresAt: now + 60_000,
      origin: 'legacy',
      deferred: true,
    })
    expect(ledger.validate(created.sessionId)).toMatchObject({ origin: 'legacy', deferred: true })

    const reopened = new SessionLedger(file, { now: () => now })
    expect(reopened.validate(created.sessionId)?.deferred).toBe(true)
    expect(reopened.markDelivered(created.record.id)).toBe(true)
    expect(reopened.validate(created.sessionId)?.deferred).toBeUndefined()
    // Idempotent: a row that is already delivered is left alone.
    expect(reopened.markDelivered(created.record.id)).toBe(false)

    const reopenedAgain = new SessionLedger(file, { now: () => now })
    expect(reopenedAgain.validate(created.sessionId)).toMatchObject({ username: 'admin' })
    expect(reopenedAgain.validate(created.sessionId)?.deferred).toBeUndefined()
  })

  it('rolls back the deferred marker when delivery cannot be persisted', () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    const now = 1_000_000
    const ledger = new SessionLedger(file, { now: () => now })
    ledger.setSecretFingerprint('fp1')
    const created = ledger.create({ username: 'admin', expiresAt: now + 60_000, origin: 'legacy', deferred: true })
    const originalMode = statSync(dir).mode & 0o777
    try {
      chmodSync(dir, 0o500)
      expect(() => ledger.markDelivered(created.record.id)).toThrow()
      expect(ledger.validate(created.sessionId)?.deferred).toBe(true)
    } finally {
      chmodSync(dir, originalMode)
    }
    expect(ledger.markDelivered(created.record.id)).toBe(true)
    expect(ledger.validate(created.sessionId)?.deferred).toBeUndefined()
  })

  it('rolls back an in-memory revocation when the ledger cannot be written', () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    let now = 1_000_000
    const ledger = new SessionLedger(file, { now: () => now })
    ledger.setSecretFingerprint('fp1')
    const created = ledger.create({ username: 'admin', expiresAt: now + 60_000 })
    const originalMode = statSync(dir).mode & 0o777
    try {
      chmodSync(dir, 0o500)
      expect(() => ledger.revoke(created.record.id)).toThrow()
      expect(ledger.validate(created.sessionId)?.username).toBe('admin')
      expect(ledger.list().map(record => record.id)).toEqual([created.record.id])
    } finally {
      chmodSync(dir, originalMode)
    }
    expect(ledger.revoke(created.record.id)).toBe(true)
    expect(ledger.validate(created.sessionId)).toBeUndefined()
  })

  it('drops every managed session when the signing secret rotates', () => {
    let now = 1_000_000
    const ledger = new SessionLedger(file, { now: () => now })
    ledger.setSecretFingerprint(secretFingerprint('secret-one'))
    const created = ledger.create({ username: 'admin', expiresAt: now + 60_000 })
    expect(ledger.validate(created.sessionId)).toBeDefined()

    ledger.setSecretFingerprint(secretFingerprint('secret-two'))
    expect(ledger.validate(created.sessionId)).toBeUndefined()
    expect(ledger.list()).toEqual([])
    const reopened = new SessionLedger(file, { now: () => now })
    expect(reopened.validate(created.sessionId)).toBeUndefined()
  })

  it('keeps at most the configured number of records, dropping the oldest', () => {
    let now = 1_000_000
    const ledger = new SessionLedger(file, { now: () => now, maxRecords: 2 })
    ledger.setSecretFingerprint('fp1')
    const first = ledger.create({ username: 'admin', expiresAt: now + 60_000 })
    now += 1
    const second = ledger.create({ username: 'admin', expiresAt: now + 60_000 })
    now += 1
    const third = ledger.create({ username: 'admin', expiresAt: now + 60_000 })
    expect(ledger.validate(first.sessionId)).toBeUndefined()
    expect(ledger.validate(second.sessionId)).toBeDefined()
    expect(ledger.validate(third.sessionId)).toBeDefined()
  })

  it('warms and starts empty when the file is corrupt or unsupported', () => {
    const warnings: string[] = []
    writeFileSync(file, '{not json', 'utf8')
    const broken = new SessionLedger(file, { onWarning: (message) => { warnings.push(message) } })
    expect(broken.list()).toEqual([])
    expect(warnings).toHaveLength(1)

    writeFileSync(file, JSON.stringify({ version: 99, sessions: [] }), 'utf8')
    const unsupported = new SessionLedger(file, { onWarning: (message) => { warnings.push(message) } })
    expect(unsupported.list()).toEqual([])
    expect(warnings).toHaveLength(2)
  })

  it('drops malformed and expired records from an otherwise valid file', () => {
    const now = 1_000_000
    const validId = sessionRecordId('valid')
    writeFileSync(file, JSON.stringify({
      version: 1,
      secretFingerprint: 'fp',
      sessions: [
        { id: validId, username: 'admin', createdAt: now, expiresAt: now + 60_000 },
        { id: 42, username: 'admin', createdAt: now, expiresAt: now + 60_000 },
        { id: 'expired', username: 'admin', createdAt: now - 10_000, expiresAt: now - 1 },
      ],
    }), 'utf8')
    const ledger = new SessionLedger(file, { now: () => now })
    expect(ledger.list().map(record => record.id)).toEqual([validId])
    expect(readFileSync(file, 'utf8')).toContain(validId)
  })
})
