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

import { createHash, randomBytes } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'
import { mergeDeviceInfo, type DeviceKind, type RichDeviceInfo } from './device-info.ts'

/** Current on-disk format version. */
const LEDGER_VERSION = 1

/** Default bound on retained records; oldest records are dropped beyond it. */
const DEFAULT_MAX_RECORDS = 512

/** Displayable device fields derived from the User-Agent header. */
export interface SessionDevice {
  browser?: string
  platform?: string
  browserVersion?: string
  platformVersion?: string
  model?: string
  kind?: DeviceKind
}

/**
 * How a session entered the ledger when it was not a normal password/invite/
 * pairing login. Legacy sessions replaced an old `{u,e}` cookie; loopback
 * sessions were adopted for an implicitly trusted local browser and remain
 * passive while loopback trust is active.
 */
export type SessionOrigin = 'legacy' | 'loopback'

/** One device-bound login session. */
export interface SessionRecord {
  /** SHA-256 digest of the raw cookie session id. */
  id: string
  username: string
  createdAt: number
  expiresAt: number
  browser?: string
  platform?: string
  browserVersion?: string
  platformVersion?: string
  model?: string
  kind?: DeviceKind
  /** Optional Device Hub directory UUID linked to this session. */
  deviceId?: string
  origin?: SessionOrigin
  /**
   * True while an adopted session only exists because a WebSocket handshake
   * was tracked; its cookie has not been delivered to the browser yet.
   */
  deferred?: boolean
}

/** Options for {@link SessionLedger}. */
export interface SessionLedgerOptions {
  now?: () => number
  onWarning?: (message: string) => void
  maxRecords?: number
}

interface LedgerFile {
  version?: unknown
  secretFingerprint?: unknown
  sessions?: unknown
}

/** SHA-256 of a raw cookie session id, base64url encoded. */
export function sessionRecordId(sessionId: string): string {
  return createHash('sha256').update(sessionId).digest('base64url')
}

/**
 * Fingerprint of the credentials signing secret.
 * @param secret - stored session HMAC secret.
 * @returns a non-secret digest used to detect secret rotation.
 */
export function secretFingerprint(secret: string): string {
  return createHash('sha256').update(secret).digest('base64url')
}

/**
 * Derive display fields from a User-Agent header.
 * @param userAgent - raw User-Agent value, if present.
 * @returns browser and OS labels, omitted when unrecognized.
 */
export function describeDevice(userAgent: string | undefined): SessionDevice {
  const ua = userAgent ?? ''
  const browser = /Edg\//.test(ua)
    ? 'Microsoft Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /FxiOS\/|Firefox\//.test(ua)
        ? 'Firefox'
        : /CriOS\/|Chrome\/|Chromium\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : undefined
  const platform = /Windows NT/.test(ua)
    ? 'Windows'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Android/.test(ua)
        ? 'Android'
        : /CrOS/.test(ua)
          ? 'ChromeOS'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'macOS'
            : /Linux|X11/.test(ua)
              ? 'Linux'
              : undefined
  return {
    ...(browser !== undefined ? { browser } : {}),
    ...(platform !== undefined ? { platform } : {}),
  }
}

/**
 * A bounded, persisted session ledger.
 */
export class SessionLedger {
  private readonly records = new Map<string, SessionRecord>()
  private readonly now: () => number
  private readonly onWarning?: (message: string) => void
  private readonly maxRecords: number
  private fingerprint: string | undefined

  /**
   * @param file - ledger file path.
   * @param options - clock, warning sink and retention bound.
   */
  constructor(private readonly file: string, options: SessionLedgerOptions = {}) {
    this.now = options.now ?? Date.now
    this.onWarning = options.onWarning
    const configuredMax = options.maxRecords
    this.maxRecords = typeof configuredMax === 'number' && Number.isSafeInteger(configuredMax) && configuredMax > 0
      ? configuredMax
      : DEFAULT_MAX_RECORDS
    this.load()
  }

  private warn(message: string): void {
    this.onWarning?.(message)
  }

  private load(): void {
    if (!existsSync(this.file)) return
    try {
      chmodSync(this.file, 0o600)
    } catch {
      this.warn('session ledger permissions could not be restricted')
    }
    let parsed: LedgerFile
    try {
      parsed = JSON.parse(readFileSync(this.file, 'utf8')) as LedgerFile
    } catch {
      this.warn('session ledger is unreadable; starting with no managed sessions')
      return
    }
    if (parsed.version !== LEDGER_VERSION || !Array.isArray(parsed.sessions)) {
      this.warn('session ledger has an unsupported format; starting with no managed sessions')
      return
    }
    this.fingerprint = typeof parsed.secretFingerprint === 'string' ? parsed.secretFingerprint : undefined
    const now = this.now()
    for (const entry of parsed.sessions) {
      if (typeof entry !== 'object' || entry === null) continue
      const candidate = entry as Partial<SessionRecord>
      if (
        typeof candidate.id !== 'string' || candidate.id === ''
        || typeof candidate.username !== 'string' || candidate.username === ''
        || typeof candidate.createdAt !== 'number' || !Number.isFinite(candidate.createdAt)
        || typeof candidate.expiresAt !== 'number' || !Number.isFinite(candidate.expiresAt)
      ) continue
      if (candidate.expiresAt <= now) continue
      const record: SessionRecord = {
        id: candidate.id,
        username: candidate.username,
        createdAt: candidate.createdAt,
        expiresAt: candidate.expiresAt,
        ...(typeof candidate.browser === 'string' && candidate.browser !== '' ? { browser: candidate.browser } : {}),
        ...(typeof candidate.platform === 'string' && candidate.platform !== '' ? { platform: candidate.platform } : {}),
        ...(typeof candidate.browserVersion === 'string' && candidate.browserVersion !== '' ? { browserVersion: candidate.browserVersion } : {}),
        ...(typeof candidate.platformVersion === 'string' && candidate.platformVersion !== '' ? { platformVersion: candidate.platformVersion } : {}),
        ...(typeof candidate.model === 'string' && candidate.model !== '' ? { model: candidate.model } : {}),
        ...(candidate.kind === 'phone' || candidate.kind === 'tablet' || candidate.kind === 'desktop' || candidate.kind === 'browser' ? { kind: candidate.kind } : {}),
        ...(typeof candidate.deviceId === 'string' && candidate.deviceId !== '' ? { deviceId: candidate.deviceId } : {}),
        ...(candidate.origin === 'legacy' || candidate.origin === 'loopback' ? { origin: candidate.origin } : {}),
        ...(candidate.deferred === true ? { deferred: true } : {}),
      }
      this.records.set(record.id, record)
    }
    this.prune(now)
  }

  private prune(now: number): boolean {
    let changed = false
    for (const [id, record] of this.records) {
      if (record.expiresAt <= now) {
        this.records.delete(id)
        changed = true
      }
    }
    if (this.records.size > this.maxRecords) {
      const oldestFirst = [...this.records.values()].sort((a, b) => a.createdAt - b.createdAt)
      for (const record of oldestFirst.slice(0, this.records.size - this.maxRecords)) {
        this.records.delete(record.id)
        changed = true
      }
    }
    return changed
  }

  private save(): void {
    const directory = dirname(this.file)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const payload = {
      version: LEDGER_VERSION,
      ...(this.fingerprint !== undefined ? { secretFingerprint: this.fingerprint } : {}),
      sessions: [...this.records.values()],
    }
    const temporary = `${this.file}.${process.pid}.tmp`
    try {
      writeFileSync(temporary, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 })
      renameSync(temporary, this.file)
    } catch (error) {
      try {
        unlinkSync(temporary)
      } catch {
        // best effort cleanup
      }
      throw error
    }
  }

  /**
   * Adopt the current credentials secret fingerprint.
   *
   * A changed fingerprint (password/username reset, manual recovery) drops
   * every managed session; the credential rotation already invalidated the
   * corresponding cookies.
   * @param fingerprint - digest of the current signing secret, or undefined
   * when no credentials are registered.
   */
  setSecretFingerprint(fingerprint: string | undefined): void {
    if (fingerprint === this.fingerprint) return
    this.records.clear()
    this.fingerprint = fingerprint
    if (existsSync(this.file)) this.save()
  }

  /**
   * Digest of the secret the ledger currently trusts, or undefined when the
   * ledger has not adopted one yet. Callers compare this before rotating so
   * they can react to a change (closing connections, cancelling invitations).
   * @returns the adopted fingerprint, if any.
   */
  currentSecretFingerprint(): string | undefined {
    return this.fingerprint
  }

  /**
   * Create and persist a session.
   * @param input - owning username, absolute expiry and display fields.
   * @returns the raw cookie session id and its stored record.
   */
  create(input: {
    username: string
    expiresAt: number
    browser?: string
    platform?: string
    browserVersion?: string
    platformVersion?: string
    model?: string
    kind?: DeviceKind
    deviceId?: string
    origin?: SessionOrigin
    deferred?: boolean
  }): {
    sessionId: string
    record: SessionRecord
  } {
    const now = this.now()
    this.prune(now)
    const sessionId = randomBytes(32).toString('base64url')
    const record: SessionRecord = {
      id: sessionRecordId(sessionId),
      username: input.username,
      createdAt: now,
      expiresAt: input.expiresAt,
      ...(input.browser !== undefined ? { browser: input.browser } : {}),
      ...(input.platform !== undefined ? { platform: input.platform } : {}),
      ...(input.browserVersion !== undefined ? { browserVersion: input.browserVersion } : {}),
      ...(input.platformVersion !== undefined ? { platformVersion: input.platformVersion } : {}),
      ...(input.model !== undefined ? { model: input.model } : {}),
      ...(input.kind !== undefined ? { kind: input.kind } : {}),
      ...(input.deviceId !== undefined ? { deviceId: input.deviceId } : {}),
      ...(input.origin !== undefined ? { origin: input.origin } : {}),
      ...(input.deferred === true ? { deferred: true } : {}),
    }
    this.records.set(record.id, record)
    this.prune(now)
    try {
      this.save()
    } catch (error) {
      this.records.delete(record.id)
      throw error
    }
    return { sessionId, record: { ...record } }
  }

  /**
   * Validate a raw cookie session id.
   * @param sessionId - raw id carried by the cookie.
   * @returns a copy of the live record, or undefined when unknown/expired.
   */
  validate(sessionId: string): SessionRecord | undefined {
    const record = this.records.get(sessionRecordId(sessionId))
    if (record === undefined || record.expiresAt <= this.now()) return undefined
    return { ...record }
  }

  /**
   * Mark a deferred session as delivered (its cookie has reached the browser)
   * and persist the change. Used when the access panel reuses a session first
   * created during a WebSocket handshake.
   * @param id - stored record id.
   * @returns true when a deferred record was updated.
   */
  markDelivered(id: string): boolean {
    const record = this.records.get(id)
    if (record === undefined || record.deferred !== true) return false
    delete record.deferred
    try {
      this.save()
    } catch (error) {
      record.deferred = true
      throw error
    }
    return true
  }

  /**
   * Enrich stored device metadata when richer Client Hints arrive on a later
   * request. Persists only when at least one field actually changed.
   */
  updateDevice(id: string, incoming: RichDeviceInfo): boolean {
    const record = this.records.get(id)
    if (record === undefined) return false
    const existing: RichDeviceInfo = {
      ...(record.browser !== undefined ? { browser: record.browser } : {}),
      ...(record.browserVersion !== undefined ? { browserVersion: record.browserVersion } : {}),
      ...(record.platform !== undefined ? { platform: record.platform } : {}),
      ...(record.platformVersion !== undefined ? { platformVersion: record.platformVersion } : {}),
      ...(record.model !== undefined ? { model: record.model } : {}),
      ...(record.kind !== undefined ? { kind: record.kind } : {}),
    }
    const merged = mergeDeviceInfo(existing, incoming)
    if (
      merged.browser === record.browser
      && merged.browserVersion === record.browserVersion
      && merged.platform === record.platform
      && merged.platformVersion === record.platformVersion
      && merged.model === record.model
      && merged.kind === record.kind
    ) {
      return false
    }
    const previous = { ...record }
    if (merged.browser !== undefined) record.browser = merged.browser
    else delete record.browser
    if (merged.browserVersion !== undefined) record.browserVersion = merged.browserVersion
    else delete record.browserVersion
    if (merged.platform !== undefined) record.platform = merged.platform
    else delete record.platform
    if (merged.platformVersion !== undefined) record.platformVersion = merged.platformVersion
    else delete record.platformVersion
    if (merged.model !== undefined) record.model = merged.model
    else delete record.model
    if (merged.kind !== undefined) record.kind = merged.kind
    else delete record.kind
    try {
      this.save()
    } catch {
      this.records.set(id, previous)
      return false
    }
    return true
  }

  /**
   * Record the Device Hub directory UUID associated with this session.
   */
  setDeviceId(id: string, deviceId: string): boolean {
    const record = this.records.get(id)
    if (record === undefined || record.deviceId === deviceId) return false
    const previous = record.deviceId
    record.deviceId = deviceId
    try {
      this.save()
    } catch {
      if (previous === undefined) delete record.deviceId
      else record.deviceId = previous
      return false
    }
    return true
  }

  /**
   * Read one live record by its stored id.
   * @param id - stored record id (SHA-256 digest).
   * @returns a copy of the record, or undefined when absent or expired.
   */
  get(id: string): SessionRecord | undefined {
    const record = this.records.get(id)
    if (record === undefined) return undefined
    if (record.expiresAt <= this.now()) {
      this.records.delete(id)
      try {
        this.save()
      } catch {
        // Expiry is already enforced in memory; a failed prune write only
        // leaves a stale row on disk until the next successful save.
      }
      return undefined
    }
    return { ...record }
  }

  /**
   * List live records, newest first. Expired entries are pruned and persisted
   * when removal occurs.
   * @returns detached record copies.
   */
  list(): SessionRecord[] {
    const removed = this.prune(this.now())
    if (removed) this.save()
    return [...this.records.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(record => ({ ...record }))
  }

  /**
   * Revoke one record by its stored id.
   * @param id - stored record id (the hash exposed to the owner UI).
   * @returns true when a record was removed.
   */
  revoke(id: string): boolean {
    const record = this.records.get(id)
    if (record === undefined) return false
    this.records.delete(id)
    try {
      this.save()
    } catch (error) {
      // Credential revocation must be durable before it is reported: restore
      // the live record so a failed write cannot resurrect the session after
      // the next restart or list it as revoked while the disk still trusts it.
      this.records.set(id, record)
      throw error
    }
    return true
  }

  /** Revoke every managed session and persist the empty ledger. */
  revokeAll(): void {
    const previous = [...this.records.values()]
    this.records.clear()
    if (previous.length === 0 && !existsSync(this.file)) return
    try {
      this.save()
    } catch (error) {
      for (const record of previous) this.records.set(record.id, record)
      throw error
    }
  }
}
