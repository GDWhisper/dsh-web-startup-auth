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
 */

/** Slot key of the official Remote connection panel content. */
export const REMOTE_CONNECTION_CONTENT_SLOT = 'settings.remoteConnection.content'

/** Slot key of the options appended after the official Remote connection panel. */
export const REMOTE_CONNECTION_EXTENSIONS_SLOT = 'settings.remoteConnection.extensions'

/** The official Device management extension entry's id. */
export const REMOTE_CONNECTION_DEVICE_EXTENSION_ID = 'devices'

/** Lower than the official panel's default priority (0). */
export const REMOTE_CONNECTION_TAKEOVER_PRIORITY = -1

/** Client slot registration shapes used by this bundle. */
export type ClientSlotSpec =
  | { name: string; id: string; order: number; label: () => string }
  | { name: string; priority?: number }

/** Structural view of the client `slots` service used by this bundle. */
export interface ClientSlotRegistrar {
  inject(name: string, supplier: () => unknown): void
  register(spec: ClientSlotSpec, component: unknown): unknown
}

/** Component that shadows the official Device management extension. */
export function EmptyRemoteConnectionExtension(): null {
  return null
}

/**
 * Replace the official Remote connection panel with our takeover view and
 * shadow the official Device management extension once their slots exist.
 * @param slots - Client `slots` service.
 * @param component - React component rendered in place of the official panel.
 * @param onError - Called when a registration is refused (for example, a
 * priority conflict); the remaining registration still proceeds.
 */
export function registerRemoteConnectionTakeover(
  slots: ClientSlotRegistrar,
  component: unknown,
  onError?: (slot: string, error: unknown) => void,
): void {
  const inject = (name: string, supplier: () => unknown): void => {
    slots.inject(name, () => {
      try {
        return supplier()
      } catch (error) {
        // One failed replacement must not take down the settings section
        // that already registered successfully in this plugin.
        onError?.(name, error)
        return undefined
      }
    })
  }
  inject(REMOTE_CONNECTION_CONTENT_SLOT, () => slots.register({
    name: REMOTE_CONNECTION_CONTENT_SLOT,
    priority: REMOTE_CONNECTION_TAKEOVER_PRIORITY,
  }, component))
  inject(REMOTE_CONNECTION_EXTENSIONS_SLOT, () => slots.register({
    name: REMOTE_CONNECTION_EXTENSIONS_SLOT,
    id: REMOTE_CONNECTION_DEVICE_EXTENSION_ID,
    priority: REMOTE_CONNECTION_TAKEOVER_PRIORITY,
  }, EmptyRemoteConnectionExtension))
}
