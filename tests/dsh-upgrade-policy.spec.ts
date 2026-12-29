import { describe, expect, it } from 'vitest'
import {
  evaluateDshTarget,
  isAlphaPrerelease,
  isDshVersion,
  pickDshTarget,
  satisfiesDshRanges,
  satisfiesNodeRange,
} from '../src/dsh-upgrade-policy.ts'

function packument(input: {
  tags: Record<string, string>
  versions: Record<string, Record<string, unknown>>
  time?: Record<string, string>
}): Record<string, unknown> {
  return {
    'dist-tags': input.tags,
    versions: input.versions,
    ...(input.time === undefined ? {} : { time: input.time }),
  }
}

describe('DSH version validation', () => {
  it('accepts complete semver versions and rejects partial/v-prefixed forms', () => {
    expect(isDshVersion('0.3.0-rc.5')).toBe(true)
    expect(isDshVersion('0.4.0')).toBe(true)
    expect(isDshVersion('0.4.0-rc.1+build.7')).toBe(true)
    for (const value of ['v0.3.0', '0.3', '0.3.0-', '', ' 0.4.0', '01.2.3', 'latest', null, 3]) {
      expect(isDshVersion(value), String(value)).toBe(false)
    }
  })

  it('identifies alpha prereleases only', () => {
    expect(isAlphaPrerelease('0.4.0-alpha.1')).toBe(true)
    expect(isAlphaPrerelease('0.4.0-rc.1')).toBe(false)
    expect(isAlphaPrerelease('0.4.0')).toBe(false)
  })
})

describe('pickDshTarget', () => {
  it('picks the higher of next and latest and prefers next on a tie', () => {
    const tie = packument({
      tags: { next: '0.4.0-rc.1', latest: '0.4.0-rc.1' },
      versions: { '0.4.0-rc.1': {} },
      time: { '0.4.0-rc.1': '2026-12-28T00:00:00.000Z' },
    })
    expect(pickDshTarget(tie)).toEqual({
      version: '0.4.0-rc.1',
      channel: 'next',
      publishedAt: '2026-12-28T00:00:00.000Z',
    })
    const higherLatest = packument({
      tags: { next: '0.3.0-rc.5', latest: '0.4.0-rc.1' },
      versions: { '0.3.0-rc.5': {}, '0.4.0-rc.1': {} },
    })
    expect(pickDshTarget(higherLatest)).toMatchObject({ version: '0.4.0-rc.1', channel: 'latest' })
    const higherNext = packument({
      tags: { next: '0.4.0-rc.1', latest: '0.3.0' },
      versions: { '0.3.0': {}, '0.4.0-rc.1': {} },
    })
    expect(pickDshTarget(higherNext)).toMatchObject({ version: '0.4.0-rc.1', channel: 'next' })
  })

  it('never offers alpha, deprecated, or missing versions', () => {
    expect(pickDshTarget(packument({
      tags: { next: '0.5.0-alpha.2', latest: '0.4.0-rc.1' },
      versions: { '0.5.0-alpha.2': {}, '0.4.0-rc.1': {} },
    }))).toMatchObject({ version: '0.4.0-rc.1' })
    expect(pickDshTarget(packument({
      tags: { next: '0.4.0-rc.1' },
      versions: { '0.4.0-rc.1': { deprecated: 'broken release' } },
    }))).toBeUndefined()
    expect(pickDshTarget(packument({ tags: { next: '0.4.0-rc.1' }, versions: {} }))).toBeUndefined()
    expect(pickDshTarget(packument({ tags: { alpha: '0.4.0-alpha.1' }, versions: { '0.4.0-alpha.1': {} } }))).toBeUndefined()
  })

  it('ignores malformed packuments', () => {
    expect(pickDshTarget(undefined)).toBeUndefined()
    expect(pickDshTarget({})).toBeUndefined()
    expect(pickDshTarget({ 'dist-tags': { next: 'not-semver' }, versions: {} })).toBeUndefined()
  })
})

describe('compatibility gates', () => {
  const base = packument({
    tags: { next: '0.4.0-rc.1' },
    versions: {
      '0.3.0-rc.5': {},
      '0.4.0-rc.1': { engines: { node: '^24.22.3 || >=26.13.1' } },
    },
  })

  it('checks ranges with includePrerelease semantics', () => {
    expect(satisfiesDshRanges('0.3.0-rc.5', ['>=0.1.7-rc.1 <0.4.0-0'])).toBe(true)
    expect(satisfiesDshRanges('0.4.0-rc.1', ['>=0.1.7-rc.1 <0.4.0-0'])).toBe(false)
    expect(satisfiesDshRanges('0.4.0-rc.1', [])).toBe(false)
    expect(satisfiesDshRanges('0.4.0-rc.1', ['not-a-range'])).toBe(false)
    expect(satisfiesNodeRange('v24.22.3', '^24.22.3 || >=26.13.1')).toBe(true)
    expect(satisfiesNodeRange('v24.15.0', '^24.22.3 || >=26.13.1')).toBe(false)
  })

  it('blocks a target outside the plugin range, before checking Node', () => {
    const verdict = evaluateDshTarget(base, '0.4.0-rc.1', '0.3.0-rc.5', {
      dshRanges: ['>=0.1.7-rc.1 <0.4.0-0'],
      pluginVersion: '0.2.2',
      nodeVersion: 'v24.15.0',
    })
    expect(verdict).toMatchObject({ ok: false, reason: 'plugin-incompatible', pluginVersion: '0.2.2' })
  })

  it('softly warns (does not block) when engines.node rejects the running Node', () => {
    const verdict = evaluateDshTarget(base, '0.4.0-rc.1', '0.3.0-rc.5', {
      dshRanges: ['>=0.1.7-rc.1 <0.5.0-0'],
      nodeVersion: 'v24.15.0',
    })
    expect(verdict).toMatchObject({ ok: true, warning: 'node-incompatible', nodeRange: '^24.22.3 || >=26.13.1' })
    expect(verdict).not.toHaveProperty('reason')
    expect(evaluateDshTarget(base, '0.4.0-rc.1', '0.3.0-rc.5', {
      dshRanges: ['>=0.1.7-rc.1 <0.5.0-0'],
      nodeVersion: 'v24.22.3',
    })).toEqual({ ok: true, dshRanges: ['>=0.1.7-rc.1 <0.5.0-0'] })
    // Hard gates still win over the Node soft warning.
    const noRollback = packument({
      tags: { next: '0.4.0-rc.1' },
      versions: { '0.4.0-rc.1': { engines: { node: '^24.22.3 || >=26.13.1' } } },
    })
    expect(evaluateDshTarget(noRollback, '0.4.0-rc.1', '0.3.0-rc.5', {
      dshRanges: ['>=0.1.7-rc.1 <0.5.0-0'],
      nodeVersion: 'v24.15.0',
    })).toMatchObject({ ok: false, reason: 'rollback-unavailable' })
  })

  it('requires the current version to remain published for rollback', () => {
    const noCurrent = packument({
      tags: { next: '0.4.0-rc.1' },
      versions: { '0.4.0-rc.1': {} },
    })
    expect(evaluateDshTarget(noCurrent, '0.4.0-rc.1', '0.3.0-rc.5', {
      dshRanges: ['>=0.1.7-rc.1 <0.5.0-0'],
      nodeVersion: 'v26.20.0',
    })).toMatchObject({ ok: false, reason: 'rollback-unavailable' })
  })

  it('reports a target missing from versions and accepts a fully cleared one', () => {
    expect(evaluateDshTarget(base, '9.9.9', '0.3.0-rc.5', {})).toMatchObject({ ok: false, reason: 'target-unavailable' })
    expect(evaluateDshTarget(base, '0.4.0-rc.1', '0.3.0-rc.5', {
      dshRanges: ['>=0.1.7-rc.1 <0.5.0-0'],
      nodeVersion: 'v26.20.0',
    })).toMatchObject({ ok: true })
  })
})
