/**
 * Optional bridge from `dsh-web-startup-auth`'s session ledger and pairing
 * store into DSH's official `@deepseek-ai/dsh-device-hub` directory.
 *
 * All Hub and Connection types are structural so this package does not require
 * `@deepseek-ai/dsh-device-hub` as a runtime dependency and never modifies the
 * `connection` row's inject list in `cordis.patch.yml`.
 */
import { type RichDeviceInfo } from './device-info.ts';
import type { SessionRecord } from './session-store.ts';
/** Issuer id registered with `deviceHub.registerLogoutProvider`. */
export declare const WEB_AUTH_ISSUER = "web-auth";
/** Minimal `PeerScope` surface used by this bridge. */
export interface PeerScopeLike {
    readonly id: string;
    readonly signal: AbortSignal;
    dispose?: () => Promise<void> | void;
}
/** Minimal `connection` service surface used to create owner Peers. */
export interface ConnectionServiceLike {
    createPeer?: (options: {
        readonly principal: {
            readonly kind: 'owner';
        };
    }) => PeerScopeLike;
}
/** Minimal Device Hub browser info shape. */
export interface HubDeviceBrowser {
    readonly name: string;
    readonly version?: string;
}
/** Official `DeviceKind` values accepted by DSH 0.4.0 Device Hub. */
export type HubDeviceKind = 'phone' | 'desktop' | 'browser' | 'unknown';
/** Minimal `DeviceIdentity` shape accepted by `deviceHub.pending`. */
export interface HubDeviceIdentity {
    readonly id: string;
    readonly kind: HubDeviceKind;
    readonly model?: string;
    readonly platform?: string;
    readonly platformVersion?: string;
    readonly browser?: HubDeviceBrowser;
    readonly secure: boolean;
}
/** Minimal `DeviceLoginIdentity` shape accepted by `deviceHub.bind`. */
export interface HubDeviceLoginIdentity extends HubDeviceIdentity {
    readonly loginAt?: number;
}
/** Minimal logout provider contract matching `DeviceLogoutProvider`. */
export interface HubLogoutProvider {
    readonly mode: 'revoke';
    ownsDevice: (deviceId: string) => boolean;
    revokeDevice: (deviceId: string) => {
        readonly state: 'revoked' | 'partial' | 'failed';
        readonly details?: {
            readonly revokedCount: number;
        };
    };
    onLogoutFailed: (failure: {
        readonly deviceId: string;
        readonly issuer: string;
        readonly code: string;
    }, cause?: unknown) => void;
}
/** Minimal `deviceHub` service surface used by this bridge. */
export interface DeviceHubLike {
    bind?: (peer: PeerScopeLike, device: HubDeviceLoginIdentity) => () => void;
    pending?: (device: HubDeviceIdentity) => () => void;
    registerPresence?: (peer: PeerScopeLike, source: string, open: (signal: AbortSignal) => AsyncIterable<string>) => () => Promise<void> | void;
    registerLogoutProvider?: (issuer: string, provider: HubLogoutProvider) => () => void;
    notifyDeviceCredentialsChanged?: (issuer: string, deviceId: string) => void;
}
/** Callbacks connecting the bridge to `auth.ts` state. */
export interface DeviceHubBridgeOptions {
    /** Return whether the server currently observes TLS (`https:`). */
    readonly isSecure: () => boolean;
    /** Return the current live managed sessions from the ledger. */
    readonly listSessions: () => readonly SessionRecord[];
    /** Return whether a session currently has at least one active WebSocket. */
    readonly isOnline: (sessionId: string) => boolean;
    /** Persist revocation and close active WebSockets for one managed session. */
    readonly revokeSession: (sessionId: string) => boolean;
    /** Diagnostic warning sink. */
    readonly onWarning?: (message: string, error?: unknown) => void;
    /** Called when a logout request initiated via Device Hub fails. */
    readonly onLogoutFailed?: (failure: {
        readonly deviceId: string;
        readonly issuer: string;
        readonly code: string;
    }, cause?: unknown) => void;
}
/** Derive the stable Device Hub directory UUID for a managed session. */
export declare function sessionDeviceId(record: Pick<SessionRecord, 'id' | 'deviceId'>): string;
/** Derive the stable Device Hub directory UUID for a pending pairing ticket. */
export declare function pairingDeviceId(ticketId: string): string;
/**
 * Coordinates live session bindings, presence streams, pending pairing rows,
 * and Hub-initiated logout with an optional `deviceHub` service instance.
 */
export declare class DeviceHubBridge {
    private readonly options;
    private hub?;
    private connection?;
    private stopLogout?;
    private readonly bound;
    private readonly pending;
    constructor(options: DeviceHubBridgeOptions);
    private warn;
    /**
     * Attach an active `(deviceHub, connection)` pair. Safe to call again on
     * Hub reload: detaches any previous attachment first, then re-publishes all
     * eligible sessions and pending pairing rows.
     */
    attach(hub: DeviceHubLike, connection: ConnectionServiceLike): () => void;
    /** Detach the current Hub instance and dispose every synthetic Peer. */
    detach(): void;
    /** Reconcile every bound session against the current ledger snapshot. */
    syncAll(): void;
    /** Create, update, or update presence for one managed session. */
    syncSession(record: SessionRecord): void;
    /** Remove one session from Device Hub and dispose its Peer. */
    removeSession(sessionId: string): void;
    /** Register or replace a pending pairing applicant in Device Hub. */
    publishPairing(ticketId: string, info: RichDeviceInfo, secure?: boolean): void;
    /** Remove a pending pairing applicant from Device Hub. */
    withdrawPairing(ticketId: string): void;
    /** Clear all pending pairing applicants (for example on secret rotation). */
    clearPairings(): void;
    /** Withdraw pending entries whose pairing tickets are no longer live. */
    syncPending(activeTicketIds: readonly string[]): void;
    /** Whether this bridge owns any live non-loopback session for `deviceId`. */
    ownsDevice(deviceId: string): boolean;
    /** Revoke every live non-loopback session mapped to `deviceId`. */
    revokeDevice(deviceId: string): {
        readonly state: 'revoked' | 'partial' | 'failed';
        readonly details?: {
            readonly revokedCount: number;
        };
    };
    private matchingSessions;
    private publishPendingEntry;
    private unbindSession;
}
