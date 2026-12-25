import { describe, expect, it } from 'vitest'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The `@deepseek-ai/dsh` peer range is this plugin's version gate: dsh's
 * plugin loader (`plugin-compatibility.ts`) evaluates exactly these fields and
 * SKIPS the bundle (with a loud diagnostic) when the running dsh falls outside
 * the range. The spellings below are load-bearing — see the assertions.
 */
describe('package manifest version gate', () => {
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
    peerDependencies?: Record<string, string>
    peerDependenciesMeta?: Record<string, { optional?: boolean }>
  }

  it('declares the supported dsh range as a peer', () => {
    expect(manifest.peerDependencies?.['@deepseek-ai/dsh']).toBe('>=0.1.7-rc.1 <0.4.0-0')
  })

  it('keeps the -0 upper bound (bare <0.4.0 would admit 0.4.0 rc releases)', () => {
    // The loader evaluates with semver includePrerelease: true, where
    // `<0.4.0` matches 0.4.0-rc.1 — the version line the gate must refuse
    // until that line is reviewed. The `-0` suffix sorts before every
    // prerelease identifier (numeric identifiers have the lowest precedence),
    // so `<0.4.0-0` refuses the whole 0.4 line including its release
    // candidates. Verified against the semver copy shipped inside the dsh CLI
    // at the 0.3.0-rc.1 review. Re-verify against the loader's actual semver
    // with:
    //   node -e "const s=require('semver'); console.log(s.satisfies('0.4.0-rc.1','<0.4.0',{includePrerelease:true}), s.satisfies('0.4.0-rc.1','<0.4.0-0',{includePrerelease:true}))"
    // (expected output: true false)
    expect(manifest.peerDependencies?.['@deepseek-ai/dsh']).toContain('<0.4.0-0')
    expect(manifest.peerDependencies?.['@deepseek-ai/dsh']).not.toMatch(/<0\.4\.0$/)
  })

  it('marks the dsh peer optional (no package manager may auto-install the CLI)', () => {
    // Without `optional: true`, npm 7+/pnpm 8+ auto-install peer dependencies
    // and would drag the whole `@deepseek-ai/dsh` CLI (500+ packages) into
    // every profile that installs this plugin. The loader reads only
    // `peerDependencies`, so the meta flag does not weaken the gate.
    expect(manifest.peerDependenciesMeta?.['@deepseek-ai/dsh']?.optional).toBe(true)
  })
})

/**
 * Provenance signing (trusted publishing) REFUSES the publish when
 * `repository.url` does not match the repository the OIDC claim names:
 * `E422 … Failed to validate repository information: package.json:
 * "repository.url" is "", expected to match "https://github.com/<owner>/<repo>"
 * from provenance`. That check only runs at publish time — `npm pack`,
 * typecheck and every test pass without it, so a missing field costs a full
 * release cycle to discover (v0.1.16 lost one). Pinned here so the metadata
 * cannot silently regress.
 */
/**
 * Canonicalise the GitHub repo a `repository.url` points at.
 *
 * npm derives the hosted repo with `hosted-git-info`, which accepts a family of
 * spellings for the same repository. A check that only understood
 * `git+https://….git` would reject equally valid metadata (and a future
 * contributor "fixing" it would be told they broke the build), so every common
 * form is folded to `https://github.com/<owner>/<repo>` here. Anything that is
 * not a GitHub repo in a recognised form stays unmapped and fails the
 * assertion below.
 */
function canonicalRepo(url: string): string | undefined {
  const value = url.trim().replace(/#.*$/, '')
  // [host?, owner, repo] — the host is absent for scp-like and shorthand forms.
  const patterns: [RegExp, boolean][] = [
    // git+https://host/owner/repo(.git)  |  https://host/owner/repo(.git)
    [/^(?:git\+)?https?:\/\/(?:[^@/]+@)?([^/]+)\/([^/]+)\/(.+?)(?:\.git)?\/?$/i, true],
    // git+ssh://git@host/owner/repo(.git)  |  ssh://git@host/owner/repo(.git)
    [/^(?:git\+)?ssh:\/\/(?:[^@/]+@)?([^/]+)\/([^/]+)\/(.+?)(?:\.git)?\/?$/i, true],
    // git@host:owner/repo(.git)
    [/^[^@/]+@([^:/]+):([^/]+)\/(.+?)(?:\.git)?\/?$/i, true],
    // github:owner/repo
    [/^(?:github:)([^/]+)\/(.+?)(?:\.git)?\/?$/i, false],
  ]
  for (const [pattern, hasHost] of patterns) {
    const match = pattern.exec(value)
    if (!match) continue
    const [host, owner, repo] = hasHost ? [match[1], match[2], match[3]] : ['github.com', match[1], match[2]]
    if (host.toLowerCase() !== 'github.com') return undefined
    return `https://github.com/${owner}/${repo}`
  }
  return undefined
}

describe('package manifest repository metadata', () => {
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
    repository?: { type?: string; url?: string }
  }

  it('understands the spellings npm accepts for the same repository', () => {
    const expected = 'https://github.com/GDWhisper/dsh-web-startup-auth'
    for (const spelling of [
      'git+https://github.com/GDWhisper/dsh-web-startup-auth.git',
      'https://github.com/GDWhisper/dsh-web-startup-auth',
      'https://github.com/GDWhisper/dsh-web-startup-auth.git',
      'git+ssh://git@github.com/GDWhisper/dsh-web-startup-auth.git',
      'git@github.com:GDWhisper/dsh-web-startup-auth.git',
      'github:GDWhisper/dsh-web-startup-auth',
      'https://github.com/GDWhisper/dsh-web-startup-auth.git#main',
      'https://github.com/GDWhisper/dsh-web-startup-auth/',
    ]) {
      expect(canonicalRepo(spelling), spelling).toBe(expected)
    }
  })

  it('points repository.url at the GitHub repo that publishes this package', () => {
    // Provenance signing REFUSES the publish when this does not match the
    // repository named in the OIDC claim (`E422 … Failed to validate
    // repository information`). That check runs only during `npm publish`,
    // so without this assertion the field can regress unnoticed until the
    // next release — v0.1.16 lost a full release cycle to it.
    expect(canonicalRepo(manifest.repository?.url ?? '')).toBe(
      'https://github.com/GDWhisper/dsh-web-startup-auth',
    )
    expect(manifest.repository?.type).toBe('git')
  })

  it('does not accept a repository on some other host or account', () => {
    // The failure this guards is shipping from the wrong repo, so prove the
    // canonicaliser cannot be satisfied by a near-miss.
    expect(canonicalRepo('git+https://github.com/GDWhisper/other.git')).not.toBe(
      'https://github.com/GDWhisper/dsh-web-startup-auth',
    )
    expect(canonicalRepo('git+https://gitlab.com/GDWhisper/dsh-web-startup-auth.git')).not.toBe(
      'https://github.com/GDWhisper/dsh-web-startup-auth',
    )
    expect(canonicalRepo('')).toBeUndefined()
  })
})

/**
 * DSH's plugin card reads `icon`, `locale/*.json` (exported via
 * `./locale/*.json`), and `package.json` (`./package.json`) directly from the
 * installed package. Keep the manifest entries, icon constraints, and bilingual
 * metadata aligned so the card never falls back to a blank icon or stale copy.
 */
describe('package manifest plugin card metadata', () => {
  const rootDir = join(import.meta.dirname, '..')
  const manifest = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')) as {
    description?: string
    icon?: string
    exports?: Record<string, unknown>
    files?: string[]
  }
  const readLocale = (lang: 'en' | 'zh') =>
    JSON.parse(readFileSync(join(rootDir, 'locale', `${lang}.json`), 'utf8')) as {
      meta?: { title?: string; description?: string }
    }

  it('exports package.json and locale dictionaries and declares the icon', () => {
    expect(manifest.exports?.['./package.json']).toBe('./package.json')
    expect(manifest.exports?.['./locale/*.json']).toBe('./locale/*.json')
    expect(manifest.icon).toBe('./icon.svg')
  })

  it('includes icon.svg and locale in published files', () => {
    expect(manifest.files).toContain('icon.svg')
    expect(manifest.files).toContain('locale')
  })

  it('ships a valid standalone icon.svg within the size budget', () => {
    const iconPath = join(rootDir, 'icon.svg')
    const stats = statSync(iconPath)
    expect(stats.isFile()).toBe(true)
    expect(stats.size).toBeLessThanOrEqual(256 * 1024)
    const svg = readFileSync(iconPath, 'utf8')
    expect(svg).toContain('viewBox="0 0 36 36"')
    expect(svg).not.toContain('currentColor')
  })

  it('defines aligned English plugin card copy in locale/en.json', () => {
    const en = readLocale('en')
    expect(en.meta?.title).toBe('Remote & Auth')
    expect(typeof en.meta?.description).toBe('string')
    expect(en.meta?.description?.trim().length).toBeGreaterThan(0)
    expect(en.meta?.description).toBe(manifest.description)
  })

  it('defines distinct Chinese plugin card copy in locale/zh.json', () => {
    const en = readLocale('en')
    const zh = readLocale('zh')
    expect(zh.meta?.title).toBe('远程与认证')
    expect(typeof zh.meta?.description).toBe('string')
    expect(zh.meta?.description?.trim().length).toBeGreaterThan(0)
    expect(zh.meta?.description).not.toBe(en.meta?.description)
  })
})

/**
 * The plugin market (awesome-dsh-plugin / dsh-market) reads `screenshots.json`
 * from the repository root for the card's image preview; without it, relative
 * README images are not picked up. Keep the declared paths pointing at the
 * actual image referenced by both READMEs.
 */
describe('market screenshots metadata', () => {
  const rootDir = join(import.meta.dirname, '..')
  const screenshots = JSON.parse(readFileSync(join(rootDir, 'screenshots.json'), 'utf8')) as string[]

  it('declares the login page preview used by both READMEs', () => {
    expect(screenshots).toEqual(['docs/login-page.png'])
    expect(statSync(join(rootDir, screenshots[0])).isFile()).toBe(true)
    expect(readFileSync(join(rootDir, 'README.md'), 'utf8')).toContain(`](${screenshots[0]})`)
    expect(readFileSync(join(rootDir, 'README.en.md'), 'utf8')).toContain(`](${screenshots[0]})`)
  })

  it('ships a square raster icon.png for the market card (which rejects SVG)', () => {
    // awesome-dsh-plugin's `icon:` field only accepts GitHub-hosted png/jpg/
    // jpeg/webp; icon.svg covers dsh's own plugin card. The PNG is rendered
    // from icon.svg and pinned here so a broken or non-square file is caught.
    const png = readFileSync(join(rootDir, 'icon.png'))
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    expect(png.readUInt32BE(16)).toBe(512)
    expect(png.readUInt32BE(20)).toBe(512)
    expect(png[25]).toBe(6) // IHDR color type 6 = RGBA (transparent background)
    expect(png.byteLength).toBeLessThanOrEqual(256 * 1024)
  })
})
