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

import { TakeoverSectionSentinel } from './remote-connection-takeover.tsx'

/** Slot key of the official Remote connection panel content. */
export const REMOTE_CONNECTION_CONTENT_SLOT = 'settings.remoteConnection.content'

/** Slot key of the options appended after the official Remote connection panel. */
export const REMOTE_CONNECTION_EXTENSIONS_SLOT = 'settings.remoteConnection.extensions'

/** The official Device management extension entry's id. */
export const REMOTE_CONNECTION_DEVICE_EXTENSION_ID = 'devices'

/** Hidden lifecycle entry that re-arms the takeover after leaving the section. */
export const REMOTE_CONNECTION_SENTINEL_ID = 'dsh-web-startup-auth.takeover-sentinel'

/** Rendered after the official and third-party extensions. */
export const REMOTE_CONNECTION_SENTINEL_ORDER = 1000

/** Lower than the official panel's default priority (0). */
export const REMOTE_CONNECTION_TAKEOVER_PRIORITY = -1

/** Client slot registration shape used by this bundle. */
export interface ClientSlotSpec {
  name: string
  id?: string
  order?: number
  label?: () => string
  priority?: number
  inject?: () => Record<string, unknown>
}

/** Structural view of the client `slots` service used by this bundle. */
export interface ClientSlotRegistrar {
  inject(name: string, supplier: () => unknown): unknown
  register(spec: ClientSlotSpec, component: unknown): unknown
}

/** Component that shadows the official Device management extension. */
export function EmptyRemoteConnectionExtension(): null {
  return null
}

type Disposer = () => void

interface EntryState {
  declared: boolean
  dispose: Disposer | undefined
}

/** Read a registration disposer without assuming the registrar's return value. */
function toDisposer(value: unknown): Disposer | undefined {
  return typeof value === 'function' ? value as Disposer : undefined
}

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
export function registerRemoteConnectionTakeover(
  slots: ClientSlotRegistrar,
  component: unknown,
  onError?: (slot: string, error: unknown) => void,
): void {
  let locked = true
  const content: EntryState = { declared: false, dispose: undefined }
  const devices: EntryState = { declared: false, dispose: undefined }
  const sentinel: EntryState = { declared: false, dispose: undefined }

  const clear = (slot: string, state: EntryState): void => {
    const dispose = state.dispose
    state.dispose = undefined
    if (dispose === undefined) return
    try {
      dispose()
    } catch (error) {
      onError?.(slot, error)
    }
  }

  const add = (slot: string, state: EntryState, spec: ClientSlotSpec, entry: unknown): void => {
    if (state.dispose !== undefined || !state.declared) return
    try {
      state.dispose = toDisposer(slots.register(spec, entry))
    } catch (error) {
      state.dispose = undefined
      onError?.(slot, error)
    }
  }

  const ensureContent = (): void => {
    if (!locked) return
    add(REMOTE_CONNECTION_CONTENT_SLOT, content, {
      name: REMOTE_CONNECTION_CONTENT_SLOT,
      priority: REMOTE_CONNECTION_TAKEOVER_PRIORITY,
      inject: () => ({ onUnlock: unlock }),
    }, component)
  }

  const ensureDevices = (): void => {
    if (!locked) return
    add(REMOTE_CONNECTION_EXTENSIONS_SLOT, devices, {
      name: REMOTE_CONNECTION_EXTENSIONS_SLOT,
      id: REMOTE_CONNECTION_DEVICE_EXTENSION_ID,
      priority: REMOTE_CONNECTION_TAKEOVER_PRIORITY,
    }, EmptyRemoteConnectionExtension)
  }

  const ensureSentinel = (): void => {
    add(REMOTE_CONNECTION_EXTENSIONS_SLOT, sentinel, {
      name: REMOTE_CONNECTION_EXTENSIONS_SLOT,
      id: REMOTE_CONNECTION_SENTINEL_ID,
      order: REMOTE_CONNECTION_SENTINEL_ORDER,
      inject: () => ({ onLeave: lock }),
    }, TakeoverSectionSentinel)
  }

  /** Temporarily expose the official panel and its device-management card. */
  const unlock = (): void => {
    if (!locked) return
    // Without a live sentinel there is nothing left to re-arm the takeover
    // when the section unmounts, so keep the takeover rather than stranding
    // the page in the official view until a reload.
    if (!sentinel.declared || sentinel.dispose === undefined) {
      onError?.(REMOTE_CONNECTION_EXTENSIONS_SLOT, new Error('unlock requires the mounted takeover sentinel'))
      return
    }
    locked = false
    clear(REMOTE_CONNECTION_CONTENT_SLOT, content)
    clear(REMOTE_CONNECTION_EXTENSIONS_SLOT, devices)
  }

  /** Re-arm the takeover after the official settings section unmounts. */
  const lock = (): void => {
    if (locked) return
    locked = true
    ensureContent()
    ensureDevices()
  }

  const watch = (name: string, lifecycle: () => () => void): void => {
    try {
      slots.inject(name, () => {
        try {
          return lifecycle()
        } catch (error) {
          // One failed replacement must not take down the settings section
          // that already registered successfully in this plugin.
          onError?.(name, error)
          return undefined
        }
      })
    } catch (error) {
      onError?.(name, error)
    }
  }

  watch(REMOTE_CONNECTION_CONTENT_SLOT, () => {
    content.declared = true
    ensureContent()
    return () => {
      content.declared = false
      clear(REMOTE_CONNECTION_CONTENT_SLOT, content)
    }
  })
  watch(REMOTE_CONNECTION_EXTENSIONS_SLOT, () => {
    devices.declared = true
    sentinel.declared = true
    ensureDevices()
    ensureSentinel()
    return () => {
      devices.declared = false
      sentinel.declared = false
      clear(REMOTE_CONNECTION_EXTENSIONS_SLOT, devices)
      clear(REMOTE_CONNECTION_EXTENSIONS_SLOT, sentinel)
    }
  })
}
