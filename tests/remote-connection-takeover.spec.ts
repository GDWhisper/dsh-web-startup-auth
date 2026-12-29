import { describe, expect, it } from 'vitest'
import {
  EmptyRemoteConnectionExtension,
  REMOTE_CONNECTION_CONTENT_SLOT,
  REMOTE_CONNECTION_DEVICE_EXTENSION_ID,
  REMOTE_CONNECTION_EXTENSIONS_SLOT,
  REMOTE_CONNECTION_TAKEOVER_PRIORITY,
  registerRemoteConnectionTakeover,
  type ClientSlotRegistrar,
  type ClientSlotSpec,
} from '../src/client/remote-connection-slot.ts'

describe('registerRemoteConnectionTakeover', () => {
  it('waits for both official slots, replaces the panel and shadows only the devices extension', () => {
    const injected: Array<{ name: string; supplier: () => unknown }> = []
    const registrations: Array<{ spec: ClientSlotSpec; component: unknown }> = []
    const panel = () => null
    const slots: ClientSlotRegistrar = {
      inject(name, supplier) { injected.push({ name, supplier }) },
      register(spec, component) { registrations.push({ spec, component }); return 'handle' },
    }

    registerRemoteConnectionTakeover(slots, panel)

    expect(injected.map(entry => entry.name)).toEqual([
      REMOTE_CONNECTION_CONTENT_SLOT,
      REMOTE_CONNECTION_EXTENSIONS_SLOT,
    ])
    expect(registrations).toHaveLength(0)

    injected[0]!.supplier()
    expect(registrations).toEqual([
      {
        spec: { name: REMOTE_CONNECTION_CONTENT_SLOT, priority: REMOTE_CONNECTION_TAKEOVER_PRIORITY },
        component: panel,
      },
    ])

    injected[1]!.supplier()
    expect(registrations).toEqual([
      {
        spec: { name: REMOTE_CONNECTION_CONTENT_SLOT, priority: REMOTE_CONNECTION_TAKEOVER_PRIORITY },
        component: panel,
      },
      {
        spec: {
          name: REMOTE_CONNECTION_EXTENSIONS_SLOT,
          id: REMOTE_CONNECTION_DEVICE_EXTENSION_ID,
          priority: REMOTE_CONNECTION_TAKEOVER_PRIORITY,
        },
        component: EmptyRemoteConnectionExtension,
      },
    ])
    expect(REMOTE_CONNECTION_CONTENT_SLOT).toBe('settings.remoteConnection.content')
    expect(REMOTE_CONNECTION_EXTENSIONS_SLOT).toBe('settings.remoteConnection.extensions')
    expect(REMOTE_CONNECTION_DEVICE_EXTENSION_ID).toBe('devices')
    expect(REMOTE_CONNECTION_TAKEOVER_PRIORITY).toBeLessThan(0)
    expect(EmptyRemoteConnectionExtension()).toBeNull()
  })

  it('isolates a refused registration and still registers the remaining slot', () => {
    const attempts: ClientSlotSpec[] = []
    const errors: Array<{ slot: string; error: unknown }> = []
    const slots: ClientSlotRegistrar = {
      inject(_name, supplier) {
        // A slot already declared invokes the supplier synchronously.
        supplier()
      },
      register(spec) {
        attempts.push(spec)
        if (spec.name === REMOTE_CONNECTION_CONTENT_SLOT) throw new Error('priority conflict')
        return 'handle'
      },
    }

    expect(() => registerRemoteConnectionTakeover(slots, () => null, (slot, error) => {
      errors.push({ slot, error })
    })).not.toThrow()

    expect(attempts.map(spec => spec.name)).toEqual([
      REMOTE_CONNECTION_CONTENT_SLOT,
      REMOTE_CONNECTION_EXTENSIONS_SLOT,
    ])
    expect(errors).toHaveLength(1)
    expect(errors[0]!.slot).toBe(REMOTE_CONNECTION_CONTENT_SLOT)
    expect(errors[0]!.error).toBeInstanceOf(Error)
    expect((errors[0]!.error as Error).message).toBe('priority conflict')
  })
})
