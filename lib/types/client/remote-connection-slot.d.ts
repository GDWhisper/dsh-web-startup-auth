/**
 * Structural client-slot registration for taking over the official Remote
 * connection settings panel.
 *
 * DSH 0.3.0+ ships `settings.remoteConnection.content` as a single-root slot
 * owned by `@deepseek-ai/dsh-client-remote-connection`. Its default panel is
 * registered at priority 0; a lower priority replaces it while the shell keeps
 * the official navigation entry. The slot declaration lives in another
 * plugin's client bundle, so this package does not depend on its types: the
 * registrar is read structurally and `slots.inject` waits for the declaration
 * at runtime. On DSH versions without this slot the callback never runs.
 *
 * The official device-management card is a list entry with id `devices` in
 * the sibling `settings.remoteConnection.extensions` slot. A list slot lets
 * an entry shadow another entry of the same id at a lower priority, so a
 * null component at priority -1 hides only that official card and leaves
 * third-party extensions in the same slot visible.
 *
 * Unlocking is temporary and local to the current page view: the content
 * entry and the devices shadow are disposed so the official panel and device
 * card render, while an invisible sentinel stays in the extensions list. When
 * that section unmounts (leaving or closing settings), the sentinel re-arms
 * the takeover, so the next visit shows the notice again. A page reload resets
 * the in-memory state and also restores the takeover.
 */
/** Slot key of the official Remote connection panel content. */
export declare const REMOTE_CONNECTION_CONTENT_SLOT = "settings.remoteConnection.content";
/** Slot key of the options appended after the official Remote connection panel. */
export declare const REMOTE_CONNECTION_EXTENSIONS_SLOT = "settings.remoteConnection.extensions";
/** The official Device management extension entry's id. */
export declare const REMOTE_CONNECTION_DEVICE_EXTENSION_ID = "devices";
/** Hidden lifecycle entry that re-arms the takeover after leaving the section. */
export declare const REMOTE_CONNECTION_SENTINEL_ID = "dsh-web-startup-auth.takeover-sentinel";
/** Rendered after the official and third-party extensions. */
export declare const REMOTE_CONNECTION_SENTINEL_ORDER = 1000;
/** Lower than the official panel's default priority (0). */
export declare const REMOTE_CONNECTION_TAKEOVER_PRIORITY = -1;
/** Client slot registration shape used by this bundle. */
export interface ClientSlotSpec {
    name: string;
    id?: string;
    order?: number;
    label?: () => string;
    priority?: number;
    inject?: () => Record<string, unknown>;
}
/** Structural view of the client `slots` service used by this bundle. */
export interface ClientSlotRegistrar {
    inject(name: string, supplier: () => unknown): unknown;
    register(spec: ClientSlotSpec, component: unknown): unknown;
}
/** Component that shadows the official Device management extension. */
export declare function EmptyRemoteConnectionExtension(): null;
/**
 * Replace the official Remote connection panel with our takeover view, shadow
 * the official Device management extension and keep a hidden lifecycle
 * sentinel for temporary unlock. Registrations wait for their slot declarations
 * and are re-armed when the official settings section mounts again.
 * @param slots - Client `slots` service.
 * @param component - React component rendered in place of the official panel.
 * @param onError - Called when a registration is refused (for example, a
 * priority conflict); the remaining registration still proceeds.
 */
export declare function registerRemoteConnectionTakeover(slots: ClientSlotRegistrar, component: unknown, onError?: (slot: string, error: unknown) => void): void;
