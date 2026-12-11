import { describe, expect, it, vi } from 'vitest'

/**
 * Fail-soft half of `readPluginManifest`: a partial install (no readable
 * `package.json` next to the module) must leave the about card with nothing to
 * show rather than throw during plugin activation and take the auth layer down.
 *
 * The mock is module-level because the reader binds `readFileSync` at import
 * time; keeping it in its own file stops it from affecting the positive tests
 * in `plugin-manifest.spec.ts`.
 */
vi.mock('node:fs', () => ({
  readFileSync: () => { throw new Error('ENOENT: no such file or directory, open ../package.json') },
}))

// Imported after the hoisted mock, so it binds the throwing reader.
import { readPluginManifest } from '../src/plugin-manifest.ts'

describe('readPluginManifest without a readable manifest', () => {
  it('degrades to an empty manifest instead of throwing', () => {
    expect(readPluginManifest()).toEqual({})
  })
})
