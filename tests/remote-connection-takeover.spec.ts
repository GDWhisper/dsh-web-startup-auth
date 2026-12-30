import { describe, expect, it } from 'vitest'
import {
  EmptyRemoteConnectionExtension,
  REMOTE_CONNECTION_CONTENT_SLOT,
  REMOTE_CONNECTION_DEVICE_EXTENSION_ID,
  REMOTE_CONNECTION_EXTENSIONS_SLOT,
  REMOTE_CONNECTION_SENTINEL_ID,
  REMOTE_CONNECTION_SENTINEL_ORDER,
  REMOTE_CONNECTION_TAKEOVER_PRIORITY,
  registerRemoteConnectionTakeover,
  type ClientSlotRegistrar,
  type ClientSlotSpec,
} from '../src/client/remote-connection-slot.ts'
import {
  RemoteConnectionTakeoverView,
  TakeoverSectionSentinel,
} from '../src/client/remote-connection-takeover.tsx'

interface ActiveRegistration {
  spec: ClientSlotSpec
  component: unknown
  dispose: () => void
}

/** In-memory slot registry with real disposal semantics for lifecycle tests. */
function fakeSlots(fail?: (spec: ClientSlotSpec) => boolean) {
  const injected: Array<{ name: string; supplier: () => unknown }> = []
  const declarationCleanups: Array<(() => void) | undefined> = []
  const active: ActiveRegistration[] = []
  const slots: ClientSlotRegistrar = {
    inject(name, supplier) {
      injected.push({ name, supplier })
      return () => {}
    },
    register(spec, component) {
      if (fail?.(spec) === true) throw new Error('priority conflict')
      const registration: ActiveRegistration = {
        spec,
        component,
        dispose: () => {
          const index = active.indexOf(registration)
          if (index >= 0) active.splice(index, 1)
        },
      }
      active.push(registration)
      return registration.dispose
    },
  }
  return {
    slots,
    injected,
    active,
    /** Simulate a slot declaration becoming live. */
    declare(index: number) {
      const cleanup = injected[index]!.supplier()
      declarationCleanups[index] = typeof cleanup === 'function' ? cleanup as () => void : undefined
    },
    /** Simulate the slot declaration collapsing (the watched lifecycle is disposed). */
    collapse(index: number) {
      const cleanup = declarationCleanups[index]
      declarationCleanups[index] = undefined
      cleanup?.()
    },
    content: () => active.find(entry => entry.spec.name === REMOTE_CONNECTION_CONTENT_SLOT),
    devices: () => active.find(entry =>
      entry.spec.name === REMOTE_CONNECTION_EXTENSIONS_SLOT
      && entry.spec.id === REMOTE_CONNECTION_DEVICE_EXTENSION_ID),
    sentinel: () => active.find(entry =>
      entry.spec.name === REMOTE_CONNECTION_EXTENSIONS_SLOT
      && entry.spec.id === REMOTE_CONNECTION_SENTINEL_ID),
  }
}

function injectFace(registration: ActiveRegistration | undefined): Record<string, unknown> {
  expect(registration?.spec.inject).toBeTypeOf('function')
  return registration!.spec.inject!()
}

function collectText(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(collectText).join('')
  if (typeof node !== 'object' || node === null || !('props' in node)) return ''
  return collectText((node as { props?: { children?: unknown } }).props?.children)
}

function findButton(node: unknown): { props: Record<string, unknown> } | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButton(child)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (typeof node !== 'object' || node === null || !('type' in node)) return undefined
  const element = node as { type?: unknown; props?: Record<string, unknown> }
  if (element.type === 'button') return { props: element.props ?? {} }
  return findButton((element.props as { children?: unknown } | undefined)?.children)
}

describe('registerRemoteConnectionTakeover', () => {
  it('names the 「远程&认证」 plugin and offers an unlock button', () => {
    let unlocks = 0
    const tree = RemoteConnectionTakeoverView({ onUnlock: () => { unlocks += 1 }, locale: 'zh' })
    const text = collectText(tree)
    expect(text).toContain('远程功能已被「远程&认证」插件接管')
    expect(text).toContain('已由「远程&认证」插件提供')
    expect(text).toContain('设备配对')
    expect(text).not.toContain('本插件')
    expect(text).toContain('刷新页面或重新进入设置后恢复接管')

    const button = findButton(tree)
    expect(button).toBeDefined()
    expect(collectText(button?.props.children)).toBe('解锁')
    expect(button?.props.disabled).toBe(false)
    ;(button?.props.onClick as (() => void) | undefined)?.()
    expect(unlocks).toBe(1)

    const enText = collectText(RemoteConnectionTakeoverView({ locale: 'en' }))
    expect(enText).toContain('Remote features are managed by "Remote & Auth"')
    expect(enText).toContain('Unlock')
  })

  it('waits for both official slots, replaces the panel and shadows only the devices extension', () => {
    const panel = () => null
    const harness = fakeSlots()
    registerRemoteConnectionTakeover(harness.slots, panel)

    expect(harness.injected.map(entry => entry.name)).toEqual([
      REMOTE_CONNECTION_CONTENT_SLOT,
      REMOTE_CONNECTION_EXTENSIONS_SLOT,
    ])
    expect(harness.active).toHaveLength(0)

    harness.declare(0)
    expect(harness.active).toHaveLength(1)
    expect(harness.content()).toMatchObject({
      spec: {
        name: REMOTE_CONNECTION_CONTENT_SLOT,
        priority: REMOTE_CONNECTION_TAKEOVER_PRIORITY,
      },
      component: panel,
    })
    expect(Object.keys(injectFace(harness.content()))).toEqual(['onUnlock'])

    harness.declare(1)
    expect(harness.active).toHaveLength(3)
    expect(harness.devices()).toMatchObject({
      spec: {
        name: REMOTE_CONNECTION_EXTENSIONS_SLOT,
        id: REMOTE_CONNECTION_DEVICE_EXTENSION_ID,
        priority: REMOTE_CONNECTION_TAKEOVER_PRIORITY,
      },
      component: EmptyRemoteConnectionExtension,
    })
    expect(harness.sentinel()).toMatchObject({
      spec: {
        name: REMOTE_CONNECTION_EXTENSIONS_SLOT,
        id: REMOTE_CONNECTION_SENTINEL_ID,
        order: REMOTE_CONNECTION_SENTINEL_ORDER,
      },
      component: TakeoverSectionSentinel,
    })
    expect(Object.keys(injectFace(harness.sentinel()))).toEqual(['onLeave'])

    expect(REMOTE_CONNECTION_CONTENT_SLOT).toBe('settings.remoteConnection.content')
    expect(REMOTE_CONNECTION_EXTENSIONS_SLOT).toBe('settings.remoteConnection.extensions')
    expect(REMOTE_CONNECTION_DEVICE_EXTENSION_ID).toBe('devices')
    expect(REMOTE_CONNECTION_TAKEOVER_PRIORITY).toBeLessThan(0)
    expect(EmptyRemoteConnectionExtension()).toBeNull()
  })

  it('unlocks temporarily, keeps the sentinel, and re-arms the takeover on leave', () => {
    const panel = () => null
    const harness = fakeSlots()
    registerRemoteConnectionTakeover(harness.slots, panel)
    harness.declare(0)
    harness.declare(1)

    const onUnlock = injectFace(harness.content()).onUnlock as () => void
    expect(harness.active).toHaveLength(3)

    onUnlock()
    // Official panel and device card are exposed; only the invisible sentinel stays.
    expect(harness.active.map(entry => entry.spec.id ?? entry.spec.name)).toEqual([
      REMOTE_CONNECTION_SENTINEL_ID,
    ])
    expect(harness.content()).toBeUndefined()
    expect(harness.devices()).toBeUndefined()

    // Calling unlock twice is harmless.
    onUnlock()
    expect(harness.active).toHaveLength(1)

    // Leaving the official settings section runs the sentinel clean-up.
    const onLeave = injectFace(harness.sentinel()).onLeave as () => void
    onLeave()
    expect(harness.active).toHaveLength(3)
    expect(harness.content()).toBeDefined()
    expect(harness.content()?.component).toBe(panel)
    expect(harness.devices()).toBeDefined()
    expect(harness.sentinel()).toBeDefined()
    expect(harness.active.filter(entry => entry.spec.id === REMOTE_CONNECTION_SENTINEL_ID)).toHaveLength(1)

    // The re-armed entries can be unlocked and re-locked again.
    const nextUnlock = injectFace(harness.content()).onUnlock as () => void
    nextUnlock()
    expect(harness.active.map(entry => entry.spec.id ?? entry.spec.name)).toEqual([
      REMOTE_CONNECTION_SENTINEL_ID,
    ])
    onLeave()
    expect(harness.active).toHaveLength(3)
    expect(harness.content()).toBeDefined()
    expect(harness.devices()).toBeDefined()
  })

  it('clears registrations when declarations collapse and re-registers without duplicates', () => {
    const panel = () => null
    const harness = fakeSlots()
    registerRemoteConnectionTakeover(harness.slots, panel)
    harness.declare(0)
    harness.declare(1)
    expect(harness.active).toHaveLength(3)

    harness.collapse(0)
    expect(harness.content()).toBeUndefined()
    expect(harness.devices()).toBeDefined()
    expect(harness.sentinel()).toBeDefined()

    harness.collapse(1)
    expect(harness.active).toHaveLength(0)

    harness.declare(0)
    harness.declare(1)
    expect(harness.active).toHaveLength(3)
    expect(harness.content()?.component).toBe(panel)
    expect(harness.devices()).toBeDefined()
    expect(harness.sentinel()).toBeDefined()

    // Re-established declarations keep the unlock/relock cycle working.
    const onUnlock = injectFace(harness.content()).onUnlock as () => void
    onUnlock()
    expect(harness.active.map(entry => entry.spec.id ?? entry.spec.name)).toEqual([
      REMOTE_CONNECTION_SENTINEL_ID,
    ])
    ;(injectFace(harness.sentinel()).onLeave as () => void)()
    expect(harness.active).toHaveLength(3)
    expect(harness.content()?.component).toBe(panel)
    expect(harness.devices()).toBeDefined()
  })

  it('keeps the takeover when the sentinel is unavailable', () => {
    const errors: Array<{ slot: string; error: unknown }> = []
    const harness = fakeSlots(spec => spec.id === REMOTE_CONNECTION_SENTINEL_ID)
    const miniSlots: ClientSlotRegistrar = {
      inject(_name, supplier) {
        supplier()
      },
      register(spec, component) {
        return harness.slots.register(spec, component)
      },
    }
    registerRemoteConnectionTakeover(miniSlots, () => null, (slot, error) => {
      errors.push({ slot, error })
    })
    expect(harness.content()).toBeDefined()
    expect(harness.devices()).toBeDefined()
    expect(harness.sentinel()).toBeUndefined()

    const onUnlock = injectFace(harness.content()).onUnlock as () => void
    onUnlock()
    // The takeover stays mounted instead of unlocking without a way back.
    expect(harness.content()).toBeDefined()
    expect(harness.devices()).toBeDefined()
    expect(errors).toHaveLength(2)
    expect(errors.every(entry => entry.slot === REMOTE_CONNECTION_EXTENSIONS_SLOT)).toBe(true)
  })

  it('isolates a refused registration and still registers the remaining entries', () => {
    const attempts: ClientSlotSpec[] = []
    const errors: Array<{ slot: string; error: unknown }> = []
    const harness = fakeSlots((spec) => {
      attempts.push(spec)
      return spec.name === REMOTE_CONNECTION_CONTENT_SLOT
    })
    const miniSlots: ClientSlotRegistrar = {
      inject(_name, supplier) {
        // A slot already declared invokes the supplier synchronously.
        supplier()
      },
      register(spec, component) {
        return harness.slots.register(spec, component)
      },
    }

    expect(() => registerRemoteConnectionTakeover(miniSlots, () => null, (slot, error) => {
      errors.push({ slot, error })
    })).not.toThrow()

    expect(attempts.map(spec => spec.name)).toEqual([
      REMOTE_CONNECTION_CONTENT_SLOT,
      REMOTE_CONNECTION_EXTENSIONS_SLOT,
      REMOTE_CONNECTION_EXTENSIONS_SLOT,
    ])
    expect(harness.devices()).toBeDefined()
    expect(harness.sentinel()).toBeDefined()
    expect(errors).toHaveLength(1)
    expect(errors[0]!.slot).toBe(REMOTE_CONNECTION_CONTENT_SLOT)
    expect(errors[0]!.error).toBeInstanceOf(Error)
    expect((errors[0]!.error as Error).message).toBe('priority conflict')
  })
})
