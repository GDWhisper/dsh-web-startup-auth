/**
 * Optional bridge from `dsh-web-startup-auth`'s session ledger and pairing
 * store into DSH's official `@deepseek-ai/dsh-device-hub` directory.
 *
 * All Hub and Connection types are structural so this package does not require
 * `@deepseek-ai/dsh-device-hub` as a runtime dependency and never modifies the
 * `connection` row's inject list in `cordis.patch.yml`.
 */

import { deriveDeviceId, type RichDeviceInfo } from './device-info.ts'
import type { SessionRecord } from './session-store.ts'

/** Issuer id registered with `deviceHub.registerLogoutProvider`. */
export const WEB_AUTH_ISSUER = 'web-auth'

/** Presence source name registered with `deviceHub.registerPresence`. */
const PRESENCE_SOURCE = 'web-auth'

/** Minimal `PeerScope` surface used by this bridge. */
export interface PeerScopeLike {
  readonly id: string
  readonly signal: AbortSignal
  dispose?: () => Promise<void> | void
}

/** Minimal `connection` service surface used to create owner Peers. */
export interface ConnectionServiceLike {
  createPeer?: (options: {
    readonly principal: { readonly kind: 'owner' }
  }) => PeerScopeLike
}

/** Minimal Device Hub browser info shape. */
export interface HubDeviceBrowser {
  readonly name: string
  readonly version?: string
}

/** Official `DeviceKind` values accepted by DSH 0.4.0 Device Hub. */
export type HubDeviceKind = 'phone' | 'desktop' | 'browser' | 'unknown'

/** Minimal `DeviceIdentity` shape accepted by `deviceHub.pending`. */
export interface HubDeviceIdentity {
  readonly id: string
  readonly kind: HubDeviceKind
  readonly model?: string
  readonly platform?: string
  readonly platformVersion?: string
  readonly browser?: HubDeviceBrowser
  readonly secure: boolean
}

/** Minimal `DeviceLoginIdentity` shape accepted by `deviceHub.bind`. */
export interface HubDeviceLoginIdentity extends HubDeviceIdentity {
  readonly loginAt?: number
}

/** Minimal logout provider contract matching `DeviceLogoutProvider`. */
export interface HubLogoutProvider {
  readonly mode: 'revoke'
  ownsDevice: (deviceId: string) => boolean
  revokeDevice: (deviceId: string) => { readonly state: 'revoked' | 'partial' | 'failed'; readonly details?: { readonly revokedCount: number } }
  onLogoutFailed: (failure: { readonly deviceId: string; readonly issuer: string; readonly code: string }, cause?: unknown) => void
}

/** Minimal `deviceHub` service surface used by this bridge. */
export interface DeviceHubLike {
  bind?: (peer: PeerScopeLike, device: HubDeviceLoginIdentity) => () => void
  pending?: (device: HubDeviceIdentity) => () => void
  registerPresence?: (
    peer: PeerScopeLike,
    source: string,
    open: (signal: AbortSignal) => AsyncIterable<string>,
  ) => () => Promise<void> | void
  registerLogoutProvider?: (issuer: string, provider: HubLogoutProvider) => () => void
  notifyDeviceCredentialsChanged?: (issuer: string, deviceId: string) => void
}

/** Callbacks connecting the bridge to `auth.ts` state. */
export interface DeviceHubBridgeOptions {
  /** Return whether the server currently observes TLS (`https:`). */
  readonly isSecure: () => boolean
  /** Return the current live managed sessions from the ledger. */
  readonly listSessions: () => readonly SessionRecord[]
  /** Return whether a session currently has at least one active WebSocket. */
  readonly isOnline: (sessionId: string) => boolean
  /** Persist revocation and close active WebSockets for one managed session. */
  readonly revokeSession: (sessionId: string) => boolean
  /** Diagnostic warning sink. */
  readonly onWarning?: (message: string, error?: unknown) => void
  /** Called when a logout request initiated via Device Hub fails. */
  readonly onLogoutFailed?: (failure: { readonly deviceId: string; readonly issuer: string; readonly code: string }, cause?: unknown) => void
}

/** Derive the stable Device Hub directory UUID for a managed session. */
export function sessionDeviceId(record: Pick<SessionRecord, 'id' | 'deviceId'>): string {
  return record.deviceId ?? deriveDeviceId('session', record.id)
}

/** Derive the stable Device Hub directory UUID for a pending pairing ticket. */
export function pairingDeviceId(ticketId: string): string {
  return deriveDeviceId('pairing', ticketId)
}

function buildIdentity(
  id: string,
  info: RichDeviceInfo,
  secure: boolean,
): HubDeviceIdentity {
  // Official DSH 0.4.0 DeviceKind omits 'tablet' and maps tablets to 'phone'
  // (dsh-device-hub/src/identity.ts).
  const kind: HubDeviceKind = info.kind === 'tablet'
    ? 'phone'
    : (info.kind ?? 'browser')
  return {
    id,
    kind,
    ...(info.model !== undefined ? { model: info.model } : {}),
    ...(info.platform !== undefined ? { platform: info.platform } : {}),
    ...(info.platformVersion !== undefined ? { platformVersion: info.platformVersion } : {}),
    ...(info.browser !== undefined
      ? {
          browser: {
            name: info.browser,
            ...(info.browserVersion !== undefined ? { version: info.browserVersion } : {}),
          },
        }
      : {}),
    secure,
  }
}

function sessionFingerprint(record: SessionRecord, secure: boolean): string {
  return JSON.stringify([
    sessionDeviceId(record),
    record.kind ?? 'browser',
    record.model ?? '',
    record.platform ?? '',
    record.platformVersion ?? '',
    record.browser ?? '',
    record.browserVersion ?? '',
    secure,
    record.createdAt,
  ])
}

function isHubEligible(record: SessionRecord): boolean {
  // Loopback bypass rows cannot be signed out individually and deferred rows
  // have not yet delivered a cookie to the browser.
  return record.origin !== 'loopback' && record.deferred !== true
}

interface PresenceController {
  set: (status: 'live' | 'disconnected') => void
  open: (signal: AbortSignal) => AsyncIterable<string>
}

function createPresenceController(initial: 'live' | 'disconnected'): PresenceController {
  let current = initial
  const waiters = new Set<() => void>()
  let dirty = true
  return {
    set(status) {
      if (current === status) return
      current = status
      dirty = true
      for (const wake of [...waiters]) {
        waiters.delete(wake)
        wake()
      }
    },
    async *open(signal) {
      while (!signal.aborted) {
        if (dirty) {
          dirty = false
          yield current
          continue
        }
        await new Promise<void>((resolve) => {
          const onAbort = (): void => {
            waiters.delete(wake)
            resolve()
          }
          const wake = (): void => {
            signal.removeEventListener('abort', onAbort)
            resolve()
          }
          waiters.add(wake)
          signal.addEventListener('abort', onAbort, { once: true })
        })
      }
    },
  }
}

interface BoundSession {
  readonly peer: PeerScopeLike
  readonly fingerprint: string
  readonly deviceId: string
  readonly presence: PresenceController
  readonly stopPresence?: () => Promise<void> | void
  readonly stopBind: () => void
}

interface PendingPairing {
  readonly identity: HubDeviceIdentity
  dispose?: () => void
}

/**
 * Coordinates live session bindings, presence streams, pending pairing rows,
 * and Hub-initiated logout with an optional `deviceHub` service instance.
 */
export class DeviceHubBridge {
  private hub?: DeviceHubLike
  private connection?: ConnectionServiceLike
  private stopLogout?: () => void
  private readonly bound = new Map<string, BoundSession>()
  private readonly pending = new Map<string, PendingPairing>()

  constructor(private readonly options: DeviceHubBridgeOptions) {}

  private warn(message: string, error?: unknown): void {
    this.options.onWarning?.(message, error)
  }

  /**
   * Attach an active `(deviceHub, connection)` pair. Safe to call again on
   * Hub reload: detaches any previous attachment first, then re-publishes all
   * eligible sessions and pending pairing rows.
   */
  attach(hub: DeviceHubLike, connection: ConnectionServiceLike): () => void {
    this.detach()
    this.hub = hub
    this.connection = connection

    if (typeof hub.registerLogoutProvider === 'function') {
      try {
        this.stopLogout = hub.registerLogoutProvider(WEB_AUTH_ISSUER, {
          mode: 'revoke',
          ownsDevice: (deviceId) => this.ownsDevice(deviceId),
          revokeDevice: (deviceId) => this.revokeDevice(deviceId),
          onLogoutFailed: (failure, cause) => {
            this.options.onLogoutFailed?.(failure, cause)
            this.warn(`device-hub logout failed for ${failure.deviceId} (${failure.code})`, cause)
          },
        })
      } catch (error) {
        this.warn('failed to register web-auth logout provider with deviceHub', error)
      }
    }

    // Re-publish live sessions and pending pairing requests onto the new Hub.
    this.syncAll()
    for (const entry of this.pending.values()) {
      this.publishPendingEntry(entry)
    }

    return () => {
      if (this.hub === hub) this.detach()
    }
  }

  /** Detach the current Hub instance and dispose every synthetic Peer. */
  detach(): void {
    if (this.stopLogout !== undefined) {
      try { this.stopLogout() } catch { /* ignore */ }
      this.stopLogout = undefined
    }
    for (const entry of this.pending.values()) {
      if (entry.dispose !== undefined) {
        try { entry.dispose() } catch { /* ignore */ }
        entry.dispose = undefined
      }
    }
    for (const sessionId of [...this.bound.keys()]) {
      this.unbindSession(sessionId)
    }
    this.hub = undefined
    this.connection = undefined
  }

  /** Reconcile every bound session against the current ledger snapshot. */
  syncAll(): void {
    if (this.hub === undefined || this.connection === undefined) return
    const eligibleIds = new Set<string>()
    for (const record of this.options.listSessions()) {
      if (!isHubEligible(record)) continue
      eligibleIds.add(record.id)
      this.syncSession(record)
    }
    for (const sessionId of [...this.bound.keys()]) {
      if (!eligibleIds.has(sessionId)) this.unbindSession(sessionId)
    }
  }

  /** Create, update, or update presence for one managed session. */
  syncSession(record: SessionRecord): void {
    if (this.hub === undefined || this.connection === undefined) return
    if (!isHubEligible(record)) {
      this.unbindSession(record.id)
      return
    }
    const online = this.options.isOnline(record.id)
    const secure = this.options.isSecure()
    const fingerprint = sessionFingerprint(record, secure)
    const existing = this.bound.get(record.id)
    if (existing !== undefined && existing.fingerprint === fingerprint) {
      existing.presence.set(online ? 'live' : 'disconnected')
      return
    }
    if (existing !== undefined) {
      this.unbindSession(record.id)
    }
    if (typeof this.connection.createPeer !== 'function' || typeof this.hub.bind !== 'function') return
    let peer: PeerScopeLike
    try {
      peer = this.connection.createPeer({ principal: { kind: 'owner' } })
    } catch (error) {
      this.warn('failed to create Peer for deviceHub session binding', error)
      return
    }
    const deviceId = sessionDeviceId(record)
    const login: HubDeviceLoginIdentity = {
      ...buildIdentity(deviceId, record, secure),
      loginAt: record.createdAt,
    }
    let stopBind: () => void
    try {
      stopBind = this.hub.bind(peer, login)
    } catch (error) {
      this.warn(`failed to bind session ${record.id.slice(0, 8)} into deviceHub`, error)
      try { void peer.dispose?.() } catch { /* ignore */ }
      return
    }
    const presence = createPresenceController(online ? 'live' : 'disconnected')
    let stopPresence: (() => Promise<void> | void) | undefined
    if (typeof this.hub.registerPresence === 'function') {
      try {
        stopPresence = this.hub.registerPresence(peer, PRESENCE_SOURCE, signal => presence.open(signal))
      } catch (error) {
        this.warn(`failed to register presence for session ${record.id.slice(0, 8)}`, error)
      }
    }
    this.bound.set(record.id, {
      peer,
      fingerprint,
      deviceId,
      presence,
      ...(stopPresence !== undefined ? { stopPresence } : {}),
      stopBind,
    })
    try {
      this.hub.notifyDeviceCredentialsChanged?.(WEB_AUTH_ISSUER, deviceId)
    } catch {
      // Optional notification; ignore errors.
    }
  }

  /** Remove one session from Device Hub and dispose its Peer. */
  removeSession(sessionId: string): void {
    const existing = this.bound.get(sessionId)
    const deviceId = existing?.deviceId
    this.unbindSession(sessionId)
    if (deviceId !== undefined) {
      try {
        this.hub?.notifyDeviceCredentialsChanged?.(WEB_AUTH_ISSUER, deviceId)
      } catch {
        // Optional notification; ignore errors.
      }
    }
  }

  /** Register or replace a pending pairing applicant in Device Hub. */
  publishPairing(ticketId: string, info: RichDeviceInfo, secure = this.options.isSecure()): void {
    this.withdrawPairing(ticketId)
    const entry: PendingPairing = {
      identity: buildIdentity(pairingDeviceId(ticketId), info, secure),
    }
    this.pending.set(ticketId, entry)
    this.publishPendingEntry(entry)
  }

  /** Remove a pending pairing applicant from Device Hub. */
  withdrawPairing(ticketId: string): void {
    const entry = this.pending.get(ticketId)
    if (entry === undefined) return
    this.pending.delete(ticketId)
    if (entry.dispose !== undefined) {
      try { entry.dispose() } catch { /* ignore */ }
      entry.dispose = undefined
    }
  }

  /** Clear all pending pairing applicants (for example on secret rotation). */
  clearPairings(): void {
    for (const ticketId of [...this.pending.keys()]) {
      this.withdrawPairing(ticketId)
    }
  }

  /** Withdraw pending entries whose pairing tickets are no longer live. */
  syncPending(activeTicketIds: readonly string[]): void {
    const active = new Set(activeTicketIds)
    for (const ticketId of [...this.pending.keys()]) {
      if (!active.has(ticketId)) this.withdrawPairing(ticketId)
    }
  }

  /** Whether this bridge owns any live non-loopback session for `deviceId`. */
  ownsDevice(deviceId: string): boolean {
    return this.matchingSessions(deviceId).length > 0
  }

  /** Revoke every live non-loopback session mapped to `deviceId`. */
  revokeDevice(deviceId: string): { readonly state: 'revoked' | 'partial' | 'failed'; readonly details?: { readonly revokedCount: number } } {
    const targets = this.matchingSessions(deviceId)
    if (targets.length === 0) return { state: 'revoked', details: { revokedCount: 0 } }
    let revokedCount = 0
    for (const record of targets) {
      try {
        if (this.options.revokeSession(record.id)) {
          revokedCount += 1
          this.unbindSession(record.id)
        }
      } catch (error) {
        this.warn(`failed to revoke session ${record.id.slice(0, 8)} via deviceHub`, error)
      }
    }
    if (revokedCount === targets.length) return { state: 'revoked', details: { revokedCount } }
    if (revokedCount > 0) return { state: 'partial', details: { revokedCount } }
    return { state: 'failed', details: { revokedCount: 0 } }
  }

  private matchingSessions(deviceId: string): SessionRecord[] {
    return this.options.listSessions().filter(record =>
      isHubEligible(record)
      && (sessionDeviceId(record) === deviceId || record.deviceId === deviceId))
  }

  private publishPendingEntry(entry: PendingPairing): void {
    if (this.hub === undefined || typeof this.hub.pending !== 'function') return
    try {
      entry.dispose = this.hub.pending(entry.identity)
    } catch (error) {
      this.warn('failed to publish pending pairing row to deviceHub', error)
    }
  }

  private unbindSession(sessionId: string): void {
    const entry = this.bound.get(sessionId)
    if (entry === undefined) return
    this.bound.delete(sessionId)
    if (entry.stopPresence !== undefined) {
      try { void Promise.resolve(entry.stopPresence()).catch(() => {}) } catch { /* ignore */ }
    }
    try { entry.stopBind() } catch { /* ignore */ }
    try { void Promise.resolve(entry.peer.dispose?.()).catch(() => {}) } catch { /* ignore */ }
  }
}
