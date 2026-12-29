import { describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  parsePluginDshCompatibility,
  parsePluginDshRanges,
  parsePluginManifest,
  readPluginDshRanges,
  readHostVersion,
  readPluginDshCompatibility,
  readPluginManifest,
  repositoryHref,
} from '../src/plugin-manifest.ts'

/**
 * The settings tab's about card links `repository.url`, so these folds are
 * user-visible. npm accepts every spelling below for the same repository;
 * anything that cannot be folded to an http(s) URL must stay undefined rather
 * than render a link that goes nowhere.
 */
describe('repositoryHref', () => {
  const expected = 'https://github.com/GDWhisper/dsh-web-startup-auth'

  it('folds the spellings npm accepts for this repository', () => {
    for (const spelling of [
      'git+https://github.com/GDWhisper/dsh-web-startup-auth.git',
      'https://github.com/GDWhisper/dsh-web-startup-auth',
      'https://github.com/GDWhisper/dsh-web-startup-auth.git',
      'git+ssh://git@github.com/GDWhisper/dsh-web-startup-auth.git',
      'ssh://git@github.com/GDWhisper/dsh-web-startup-auth.git',
      'git@github.com:GDWhisper/dsh-web-startup-auth.git',
      'github:GDWhisper/dsh-web-startup-auth',
      'https://github.com/GDWhisper/dsh-web-startup-auth.git#main',
      'https://github.com/GDWhisper/dsh-web-startup-auth/',
      'https://github.com/GDWhisper/dsh-web-startup-auth.git/',
      '  https://github.com/GDWhisper/dsh-web-startup-auth  ',
    ]) {
      expect(repositoryHref(spelling), spelling).toBe(expected)
    }
  })

  it('accepts the manifest object form and the string shorthand', () => {
    expect(repositoryHref({ type: 'git', url: 'git+https://github.com/GDWhisper/dsh-web-startup-auth.git' }))
      .toBe(expected)
    expect(repositoryHref('github:GDWhisper/dsh-web-startup-auth')).toBe(expected)
  })

  it('keeps a plain HTTP repository as declared (only the spelling changes)', () => {
    // Rewriting http to https would point at a server that may not speak TLS;
    // the fold removes git decorations, it does not upgrade transport.
    expect(repositoryHref('git+http://git.example.com/o/r.git')).toBe('http://git.example.com/o/r')
  })

  it('refuses a repository it cannot turn into a browsable link', () => {
    for (const value of [
      undefined,
      null,
      42,
      {},
      { url: 42 },
      { type: 'git' },
      '',
      '   ',
      'file:///tmp/repo',
      'git+file:///tmp/repo',
      'https://',
      'git+https://',
      'https:///',
      // An ssh port is a transport detail, not a browsable address.
      'ssh://git@git.example.com:22/o/r.git',
      'git+ssh://git@git.example.com:2222/o/r.git',
      'not-a-url',
    ]) {
      expect(repositoryHref(value), String(value)).toBeUndefined()
    }
  })
})

describe('parsePluginManifest', () => {
  it('keeps the version and folds the repository', () => {
    expect(parsePluginManifest(JSON.stringify({
      name: 'dsh-web-startup-auth',
      version: '1.2.3',
      repository: { type: 'git', url: 'git+https://github.com/o/r.git' },
    }))).toEqual({ version: '1.2.3', repository: 'https://github.com/o/r' })
    expect(parsePluginManifest(JSON.stringify({
      name: 'dsh-web-startup-auth',
      version: '1.2.3',
      repository: 'github:o/r',
    }))).toEqual({ version: '1.2.3', repository: 'https://github.com/o/r' })
  })

  it('omits what the manifest lacks instead of inventing it', () => {
    // Each field stands alone: a partial manifest still yields the other row,
    // and an unusable one yields nothing for the card to render.
    expect(parsePluginManifest(JSON.stringify({ name: 'dsh-web-startup-auth', version: '1.2.3' })))
      .toEqual({ version: '1.2.3' })
    expect(parsePluginManifest(JSON.stringify({ name: 'dsh-web-startup-auth', version: '', repository: 'file:///tmp/r' })))
      .toEqual({})
    expect(parsePluginManifest(JSON.stringify({ name: 'dsh-web-startup-auth', version: 42, repository: {} })))
      .toEqual({})
  })

  it('ignores a manifest that names another package', () => {
    // A sibling package.json is not evidence about this plugin: reporting its
    // version would be exactly the false claim the card exists to prevent.
    expect(parsePluginManifest(JSON.stringify({ name: 'someone-else', version: '9.9.9' }))).toEqual({})
    expect(parsePluginManifest(JSON.stringify({ version: '9.9.9' }))).toEqual({})
  })

  it('cannot throw on a malformed payload', () => {
    for (const text of ['', 'not json', 'null', '[]', '"1.2.3"', '{"version":']) {
      expect(parsePluginManifest(text), text).toEqual({})
    }
  })
})

describe('readPluginManifest', () => {
  it('reports the version and repository this package ships', () => {
    // The endpoint serves exactly this: the manifest next to the running module.
    const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
      version?: string
    }
    expect(readPluginManifest()).toEqual({
      version: manifest.version,
      repository: 'https://github.com/GDWhisper/dsh-web-startup-auth',
    })
  })
})

describe('DSH compatibility ranges', () => {
  it('uses engines.dsh alone when present, even when unusable', () => {
    expect(parsePluginDshRanges(JSON.stringify({
      name: 'dsh-web-startup-auth',
      engines: { dsh: '^0.3.0-rc.1' },
      peerDependencies: { '@deepseek-ai/dsh': '>=0.1.0' },
    }))).toEqual(['^0.3.0-rc.1'])
    expect(parsePluginDshRanges(JSON.stringify({
      name: 'dsh-web-startup-auth', engines: { dsh: '' },
    }))).toEqual(['<0.0.0-0'])
    expect(parsePluginDshRanges(JSON.stringify({
      name: 'dsh-web-startup-auth', engines: { dsh: 7 },
    }))).toEqual(['<0.0.0-0'])
  })

  it('otherwise collects every @deepseek-ai/dsh peer range', () => {
    expect(parsePluginDshRanges(JSON.stringify({
      name: 'dsh-web-startup-auth',
      peerDependencies: {
        '@deepseek-ai/dsh': '>=0.1.7-rc.1 <0.4.0-0',
        '@deepseek-ai/dsh-extra': '^0.3.0',
        '@deepseek-ai/cordis': '^4.0.1',
        react: '^18.2.0',
      },
    }))).toEqual(['>=0.1.7-rc.1 <0.4.0-0', '^0.3.0'])
    expect(parsePluginDshRanges(JSON.stringify({
      name: 'dsh-web-startup-auth', peerDependencies: { react: '^18.2.0' },
    }))).toBeUndefined()
    expect(parsePluginDshRanges(JSON.stringify({ name: 'someone-else', engines: { dsh: '^0.3.0' } }))).toBeUndefined()
  })

  it('reads the running package peer range', () => {
    expect(readPluginDshRanges()).toEqual(['>=0.1.7-rc.1 <0.5.0-0'])
    expect(readPluginDshCompatibility()).toEqual({ ranges: ['>=0.1.7-rc.1 <0.5.0-0'] })
  })

  it('reports manifest failures so the upgrade gate can fail closed', () => {
    expect(parsePluginDshCompatibility('{not json')).toMatchObject({
      error: expect.stringContaining('not valid JSON'),
    })
    expect(parsePluginDshCompatibility(JSON.stringify({ name: 'dsh-web-startup-auth' }))).toMatchObject({
      error: expect.stringContaining('no DSH compatibility constraint'),
    })
    expect(parsePluginDshCompatibility(JSON.stringify({ name: 'someone-else', peerDependencies: { '@deepseek-ai/dsh': '^0.3.0' } }))).toMatchObject({
      error: expect.stringContaining('does not name'),
    })
    expect(parsePluginDshCompatibility(JSON.stringify({
      name: 'dsh-web-startup-auth',
      peerDependencies: { '@deepseek-ai/dsh': '>=0.1.7-rc.1 <0.4.0-0' },
    }))).toEqual({ ranges: ['>=0.1.7-rc.1 <0.4.0-0'] })
  })
})

describe('readHostVersion', () => {
  it('prefers profileContext.runtimeVersion and falls back to the installAnchor package.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-host-version-'))
    try {
      const anchor = join(dir, 'package.json')
      writeFileSync(anchor, JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.3.0-rc.5' }))
      expect(readHostVersion({ runtimeVersion: '0.4.0-rc.1', installAnchorPath: anchor })).toBe('0.4.0-rc.1')
      expect(readHostVersion({ installAnchorPath: anchor })).toBe('0.3.0-rc.5')
      expect(readHostVersion({ runtimeVersion: 'not-semver', installAnchorPath: anchor })).toBe('0.3.0-rc.5')
      writeFileSync(anchor, JSON.stringify({ name: 'other', version: '9.9.9' }))
      expect(readHostVersion({ installAnchorPath: anchor })).toBeUndefined()
      expect(readHostVersion({ installAnchorPath: join(dir, 'missing.json') })).toBeUndefined()
      expect(readHostVersion({})).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
