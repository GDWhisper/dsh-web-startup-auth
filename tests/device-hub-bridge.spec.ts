import { describe, expect, it } from 'vitest'
import {
  DeviceHubBridge,
  pairingDeviceId,
  sessionDeviceId,
  WEB_AUTH_ISSUER,
  type ConnectionServiceLike,
  type DeviceHubLike,
  type HubDeviceIdentity,
  type HubDeviceLoginIdentity,
  type HubLogoutProvider,
  type PeerScopeLike,
} from '../src/device-hub-bridge.ts'
import type { SessionRecord } from '../src/session-store.ts'

function fakeHub() {
  const bindings = new Map<PeerScopeLike, HubDeviceLoginIdentity>()
  const pendings = new Map<string, HubDeviceIdentity>()
  const presences = new Map<PeerScopeLike, { source: string; open: (signal: AbortSignal) => AsyncIterable<string>; stopped: boolean }>()
  let logoutProvider: { issuer: string; provider: HubLogoutProvider } | undefined
  let notified: string[] = []
  let peerSeq = 0
  let disposedPeers = 0
  const connection: ConnectionServiceLike = {
    createPeer: () => {
      const controller = new AbortController()
      peerSeq += 1
      return {
        id: `peer-${peerSeq}`,
        signal: controller.signal,
        dispose: () => {
          disposedPeers += 1
          controller.abort()
        },
      }
    },
  }
  const hub: DeviceHubLike = {
    bind: (peer, device) => {
      bindings.set(peer, device)
      return () => { bindings.delete(peer) }
    },
    pending: (device) => {
      pendings.set(device.id, device)
      return () => { pendings.delete(device.id) }
    },
    registerPresence: (peer, source, open) => {
      const entry = { source, open, stopped: false }
      presences.set(peer, entry)
      return () => {
        entry.stopped = true
        presences.delete(peer)
      }
    },
    registerLogoutProvider: (issuer, provider) => {
      logoutProvider = { issuer, provider }
      return () => {
        if (logoutProvider?.issuer === issuer) logoutProvider = undefined
      }
    },
    notifyDeviceCredentialsChanged: (_issuer, deviceId) => {
      notified.push(deviceId)
    },
  }
  return {
    hub,
    connection,
    bindings,
    pendings,
    presences,
    notified,
    getLogoutProvider: () => logoutProvider,
    getDisposedPeers: () => disposedPeers,
  }
}

function makeRecord(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: 'session-hash-1',
    username: 'admin',
    createdAt: 1_000,
    expiresAt: 999_999,
    browser: 'Chrome',
    browserVersion: '131.0.6778.85',
    platform: 'Windows',
    platformVersion: '11',
    kind: 'desktop',
    ...overrides,
  }
}

describe('DeviceHubBridge', () => {
  it('binds eligible sessions, skips loopback and deferred rows, and re-binds on Hub reload', () => {
    const records: SessionRecord[] = [
      makeRecord({ id: 'normal-1' }),
      makeRecord({ id: 'loopback-1', origin: 'loopback' }),
      makeRecord({ id: 'deferred-1', origin: 'legacy', deferred: true }),
    ]
    const online = new Set<string>(['normal-1'])
    const bridge = new DeviceHubBridge({
      isSecure: () => true,
      listSessions: () => records,
      isOnline: id => online.has(id),
      revokeSession: () => true,
    })

    const h1 = fakeHub()
    const detach1 = bridge.attach(h1.hub, h1.connection)
    expect(h1.bindings.size).toBe(1)
    expect(h1.getLogoutProvider()?.issuer).toBe(WEB_AUTH_ISSUER)
    const [boundDevice] = [...h1.bindings.values()]
    expect(boundDevice).toMatchObject({
      id: sessionDeviceId(records[0]!),
      kind: 'desktop',
      platform: 'Windows',
      platformVersion: '11',
      browser: { name: 'Chrome', version: '131.0.6778.85' },
      secure: true,
      loginAt: 1_000,
    })
    expect(h1.presences.size).toBe(1)

    // Hub reload: attaching a second Hub tears down the first cleanly and re-publishes.
    const h2 = fakeHub()
    const detach2 = bridge.attach(h2.hub, h2.connection)
    expect(h1.bindings.size).toBe(0)
    expect(h1.getLogoutProvider()).toBeUndefined()
    expect(h1.getDisposedPeers()).toBe(1)
    expect(h2.bindings.size).toBe(1)

    // Old detach must not tear down the new Hub attachment.
    detach1()
    expect(h2.bindings.size).toBe(1)

    detach2()
    expect(h2.bindings.size).toBe(0)
  })

  it('publishes and withdraws pending pairing applicants across Hub reloads', () => {
    const bridge = new DeviceHubBridge({
      isSecure: () => false,
      listSessions: () => [],
      isOnline: () => false,
      revokeSession: () => false,
    })
    bridge.publishPairing('ticket-1', { browser: 'Safari', platform: 'iOS', model: 'iPhone', kind: 'phone' })

    const h1 = fakeHub()
    bridge.attach(h1.hub, h1.connection)
    expect(h1.pendings.get(pairingDeviceId('ticket-1'))).toMatchObject({
      id: pairingDeviceId('ticket-1'),
      kind: 'phone',
      model: 'iPhone',
      platform: 'iOS',
      browser: { name: 'Safari' },
      secure: false,
    })

    bridge.withdrawPairing('ticket-1')
    expect(h1.pendings.size).toBe(0)
    bridge.detach()
  })

  it('revokes matching sessions via the registered logout provider', () => {
    const records: SessionRecord[] = [
      makeRecord({ id: 'remote-1' }),
      makeRecord({ id: 'loopback-1', origin: 'loopback' }),
    ]
    const revoked: string[] = []
    const bridge = new DeviceHubBridge({
      isSecure: () => false,
      listSessions: () => records,
      isOnline: () => false,
      revokeSession: (id) => {
        const index = records.findIndex(row => row.id === id)
        if (index < 0) return false
        records.splice(index, 1)
        revoked.push(id)
        return true
      },
    })
    const h = fakeHub()
    bridge.attach(h.hub, h.connection)
    const provider = h.getLogoutProvider()!.provider
    const remoteDeviceId = sessionDeviceId(records[0]!)
    const loopbackDeviceId = sessionDeviceId(records[1]!)

    expect(provider.ownsDevice(remoteDeviceId)).toBe(true)
    expect(provider.ownsDevice(loopbackDeviceId)).toBe(false)
    expect(provider.revokeDevice(remoteDeviceId)).toEqual({ state: 'revoked', details: { revokedCount: 1 } })
    expect(revoked).toEqual(['remote-1'])
    expect(h.bindings.size).toBe(0)
    expect(provider.ownsDevice(remoteDeviceId)).toBe(false)
    bridge.detach()
  })

  it('reports partial or failed when revocation fails', () => {
    const records: SessionRecord[] = [
      makeRecord({ id: 's1', deviceId: 'shared-dev-id' }),
      makeRecord({ id: 's2', deviceId: 'shared-dev-id' }),
    ]
    const bridge = new DeviceHubBridge({
      isSecure: () => false,
      listSessions: () => records,
      isOnline: () => false,
      revokeSession: id => id === 's1',
    })
    expect(bridge.revokeDevice('shared-dev-id')).toEqual({ state: 'partial', details: { revokedCount: 1 } })

    const failing = new DeviceHubBridge({
      isSecure: () => false,
      listSessions: () => records,
      isOnline: () => false,
      revokeSession: () => false,
    })
    expect(failing.revokeDevice('shared-dev-id')).toEqual({ state: 'failed', details: { revokedCount: 0 } })
  })

  it('maps tablet kind to phone for DSH 0.4.0 Device Hub and reconciles stale pending rows', () => {
    const bridge = new DeviceHubBridge({
      isSecure: () => false,
      listSessions: () => [],
      isOnline: () => false,
      revokeSession: () => false,
    })
    const h = fakeHub()
    bridge.attach(h.hub, h.connection)
    bridge.publishPairing('keep-me', { browser: 'Safari', platform: 'iOS', model: 'iPad', kind: 'tablet' })
    bridge.publishPairing('drop-me', { browser: 'Chrome', platform: 'Android', kind: 'phone' })

    expect(h.pendings.get(pairingDeviceId('keep-me'))?.kind).toBe('phone')
    expect(h.pendings.size).toBe(2)

    bridge.syncPending(['keep-me'])
    expect(h.pendings.has(pairingDeviceId('keep-me'))).toBe(true)
    expect(h.pendings.has(pairingDeviceId('drop-me'))).toBe(false)
    bridge.detach()
  })

  it('streams live/disconnected presence transitions and terminates cleanly on abort', async () => {
    const records: SessionRecord[] = [makeRecord({ id: 'p1' })]
    const online = new Set<string>(['p1'])
    const bridge = new DeviceHubBridge({
      isSecure: () => false,
      listSessions: () => records,
      isOnline: id => online.has(id),
      revokeSession: () => true,
    })
    const h = fakeHub()
    bridge.attach(h.hub, h.connection)
    const [entry] = [...h.presences.values()]
    const controller = new AbortController()
    const iterator = entry!.open(controller.signal)[Symbol.asyncIterator]()

    expect((await iterator.next()).value).toBe('live')
    online.delete('p1')
    bridge.syncSession(records[0]!)
    expect((await iterator.next()).value).toBe('disconnected')

    controller.abort()
    expect((await iterator.next()).done).toBe(true)
    bridge.detach()
  })
})
