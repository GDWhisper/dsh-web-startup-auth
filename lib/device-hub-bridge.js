/**
 * Optional bridge from `dsh-web-startup-auth`'s session ledger and pairing
 * store into DSH's official `@deepseek-ai/dsh-device-hub` directory.
 *
 * All Hub and Connection types are structural so this package does not require
 * `@deepseek-ai/dsh-device-hub` as a runtime dependency and never modifies the
 * `connection` row's inject list in `cordis.patch.yml`.
 */
import { deriveDeviceId } from "./device-info.js";
/** Issuer id registered with `deviceHub.registerLogoutProvider`. */
export const WEB_AUTH_ISSUER = 'web-auth';
/** Presence source name registered with `deviceHub.registerPresence`. */
const PRESENCE_SOURCE = 'web-auth';
/** Derive the stable Device Hub directory UUID for a managed session. */
export function sessionDeviceId(record) {
    return record.deviceId ?? deriveDeviceId('session', record.id);
}
/** Derive the stable Device Hub directory UUID for a pending pairing ticket. */
export function pairingDeviceId(ticketId) {
    return deriveDeviceId('pairing', ticketId);
}
function buildIdentity(id, info, secure) {
    // Official DSH 0.4.0 DeviceKind omits 'tablet' and maps tablets to 'phone'
    // (dsh-device-hub/src/identity.ts).
    const kind = info.kind === 'tablet'
        ? 'phone'
        : (info.kind ?? 'browser');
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
    };
}
function sessionFingerprint(record, secure) {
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
    ]);
}
function isHubEligible(record) {
    // Loopback bypass rows cannot be signed out individually and deferred rows
    // have not yet delivered a cookie to the browser.
    return record.origin !== 'loopback' && record.deferred !== true;
}
function createPresenceController(initial) {
    let current = initial;
    const waiters = new Set();
    let dirty = true;
    return {
        set(status) {
            if (current === status)
                return;
            current = status;
            dirty = true;
            for (const wake of [...waiters]) {
                waiters.delete(wake);
                wake();
            }
        },
        async *open(signal) {
            while (!signal.aborted) {
                if (dirty) {
                    dirty = false;
                    yield current;
                    continue;
                }
                await new Promise((resolve) => {
                    const onAbort = () => {
                        waiters.delete(wake);
                        resolve();
                    };
                    const wake = () => {
                        signal.removeEventListener('abort', onAbort);
                        resolve();
                    };
                    waiters.add(wake);
                    signal.addEventListener('abort', onAbort, { once: true });
                });
            }
        },
    };
}
/**
 * Coordinates live session bindings, presence streams, pending pairing rows,
 * and Hub-initiated logout with an optional `deviceHub` service instance.
 */
export class DeviceHubBridge {
    options;
    hub;
    connection;
    stopLogout;
    bound = new Map();
    pending = new Map();
    constructor(options) {
        this.options = options;
    }
    warn(message, error) {
        this.options.onWarning?.(message, error);
    }
    /**
     * Attach an active `(deviceHub, connection)` pair. Safe to call again on
     * Hub reload: detaches any previous attachment first, then re-publishes all
     * eligible sessions and pending pairing rows.
     */
    attach(hub, connection) {
        this.detach();
        this.hub = hub;
        this.connection = connection;
        if (typeof hub.registerLogoutProvider === 'function') {
            try {
                this.stopLogout = hub.registerLogoutProvider(WEB_AUTH_ISSUER, {
                    mode: 'revoke',
                    ownsDevice: (deviceId) => this.ownsDevice(deviceId),
                    revokeDevice: (deviceId) => this.revokeDevice(deviceId),
                    onLogoutFailed: (failure, cause) => {
                        this.options.onLogoutFailed?.(failure, cause);
                        this.warn(`device-hub logout failed for ${failure.deviceId} (${failure.code})`, cause);
                    },
                });
            }
            catch (error) {
                this.warn('failed to register web-auth logout provider with deviceHub', error);
            }
        }
        // Re-publish live sessions and pending pairing requests onto the new Hub.
        this.syncAll();
        for (const entry of this.pending.values()) {
            this.publishPendingEntry(entry);
        }
        return () => {
            if (this.hub === hub)
                this.detach();
        };
    }
    /** Detach the current Hub instance and dispose every synthetic Peer. */
    detach() {
        if (this.stopLogout !== undefined) {
            try {
                this.stopLogout();
            }
            catch { /* ignore */ }
            this.stopLogout = undefined;
        }
        for (const entry of this.pending.values()) {
            if (entry.dispose !== undefined) {
                try {
                    entry.dispose();
                }
                catch { /* ignore */ }
                entry.dispose = undefined;
            }
        }
        for (const sessionId of [...this.bound.keys()]) {
            this.unbindSession(sessionId);
        }
        this.hub = undefined;
        this.connection = undefined;
    }
    /** Reconcile every bound session against the current ledger snapshot. */
    syncAll() {
        if (this.hub === undefined || this.connection === undefined)
            return;
        const eligibleIds = new Set();
        for (const record of this.options.listSessions()) {
            if (!isHubEligible(record))
                continue;
            eligibleIds.add(record.id);
            this.syncSession(record);
        }
        for (const sessionId of [...this.bound.keys()]) {
            if (!eligibleIds.has(sessionId))
                this.unbindSession(sessionId);
        }
    }
    /** Create, update, or update presence for one managed session. */
    syncSession(record) {
        if (this.hub === undefined || this.connection === undefined)
            return;
        if (!isHubEligible(record)) {
            this.unbindSession(record.id);
            return;
        }
        const online = this.options.isOnline(record.id);
        const secure = this.options.isSecure();
        const fingerprint = sessionFingerprint(record, secure);
        const existing = this.bound.get(record.id);
        if (existing !== undefined && existing.fingerprint === fingerprint) {
            existing.presence.set(online ? 'live' : 'disconnected');
            return;
        }
        if (existing !== undefined) {
            this.unbindSession(record.id);
        }
        if (typeof this.connection.createPeer !== 'function' || typeof this.hub.bind !== 'function')
            return;
        let peer;
        try {
            peer = this.connection.createPeer({ principal: { kind: 'owner' } });
        }
        catch (error) {
            this.warn('failed to create Peer for deviceHub session binding', error);
            return;
        }
        const deviceId = sessionDeviceId(record);
        const login = {
            ...buildIdentity(deviceId, record, secure),
            loginAt: record.createdAt,
        };
        let stopBind;
        try {
            stopBind = this.hub.bind(peer, login);
        }
        catch (error) {
            this.warn(`failed to bind session ${record.id.slice(0, 8)} into deviceHub`, error);
            try {
                void peer.dispose?.();
            }
            catch { /* ignore */ }
            return;
        }
        const presence = createPresenceController(online ? 'live' : 'disconnected');
        let stopPresence;
        if (typeof this.hub.registerPresence === 'function') {
            try {
                stopPresence = this.hub.registerPresence(peer, PRESENCE_SOURCE, signal => presence.open(signal));
            }
            catch (error) {
                this.warn(`failed to register presence for session ${record.id.slice(0, 8)}`, error);
            }
        }
        this.bound.set(record.id, {
            peer,
            fingerprint,
            deviceId,
            presence,
            ...(stopPresence !== undefined ? { stopPresence } : {}),
            stopBind,
        });
        try {
            this.hub.notifyDeviceCredentialsChanged?.(WEB_AUTH_ISSUER, deviceId);
        }
        catch {
            // Optional notification; ignore errors.
        }
    }
    /** Remove one session from Device Hub and dispose its Peer. */
    removeSession(sessionId) {
        const existing = this.bound.get(sessionId);
        const deviceId = existing?.deviceId;
        this.unbindSession(sessionId);
        if (deviceId !== undefined) {
            try {
                this.hub?.notifyDeviceCredentialsChanged?.(WEB_AUTH_ISSUER, deviceId);
            }
            catch {
                // Optional notification; ignore errors.
            }
        }
    }
    /** Register or replace a pending pairing applicant in Device Hub. */
    publishPairing(ticketId, info, secure = this.options.isSecure()) {
        this.withdrawPairing(ticketId);
        const entry = {
            identity: buildIdentity(pairingDeviceId(ticketId), info, secure),
        };
        this.pending.set(ticketId, entry);
        this.publishPendingEntry(entry);
    }
    /** Remove a pending pairing applicant from Device Hub. */
    withdrawPairing(ticketId) {
        const entry = this.pending.get(ticketId);
        if (entry === undefined)
            return;
        this.pending.delete(ticketId);
        if (entry.dispose !== undefined) {
            try {
                entry.dispose();
            }
            catch { /* ignore */ }
            entry.dispose = undefined;
        }
    }
    /** Clear all pending pairing applicants (for example on secret rotation). */
    clearPairings() {
        for (const ticketId of [...this.pending.keys()]) {
            this.withdrawPairing(ticketId);
        }
    }
    /** Withdraw pending entries whose pairing tickets are no longer live. */
    syncPending(activeTicketIds) {
        const active = new Set(activeTicketIds);
        for (const ticketId of [...this.pending.keys()]) {
            if (!active.has(ticketId))
                this.withdrawPairing(ticketId);
        }
    }
    /** Whether this bridge owns any live non-loopback session for `deviceId`. */
    ownsDevice(deviceId) {
        return this.matchingSessions(deviceId).length > 0;
    }
    /** Revoke every live non-loopback session mapped to `deviceId`. */
    revokeDevice(deviceId) {
        const targets = this.matchingSessions(deviceId);
        if (targets.length === 0)
            return { state: 'revoked', details: { revokedCount: 0 } };
        let revokedCount = 0;
        for (const record of targets) {
            try {
                if (this.options.revokeSession(record.id)) {
                    revokedCount += 1;
                    this.unbindSession(record.id);
                }
            }
            catch (error) {
                this.warn(`failed to revoke session ${record.id.slice(0, 8)} via deviceHub`, error);
            }
        }
        if (revokedCount === targets.length)
            return { state: 'revoked', details: { revokedCount } };
        if (revokedCount > 0)
            return { state: 'partial', details: { revokedCount } };
        return { state: 'failed', details: { revokedCount: 0 } };
    }
    matchingSessions(deviceId) {
        return this.options.listSessions().filter(record => isHubEligible(record)
            && (sessionDeviceId(record) === deviceId || record.deviceId === deviceId));
    }
    publishPendingEntry(entry) {
        if (this.hub === undefined || typeof this.hub.pending !== 'function')
            return;
        try {
            entry.dispose = this.hub.pending(entry.identity);
        }
        catch (error) {
            this.warn('failed to publish pending pairing row to deviceHub', error);
        }
    }
    unbindSession(sessionId) {
        const entry = this.bound.get(sessionId);
        if (entry === undefined)
            return;
        this.bound.delete(sessionId);
        if (entry.stopPresence !== undefined) {
            try {
                void Promise.resolve(entry.stopPresence()).catch(() => { });
            }
            catch { /* ignore */ }
        }
        try {
            entry.stopBind();
        }
        catch { /* ignore */ }
        try {
            void Promise.resolve(entry.peer.dispose?.()).catch(() => { });
        }
        catch { /* ignore */ }
    }
}
