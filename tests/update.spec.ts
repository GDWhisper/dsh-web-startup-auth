import { describe, expect, it } from 'vitest'
import {
  NPM_PUBLIC_REGISTRY,
  STABLE_SEMVER,
  UPDATE_PACKAGE,
  UpdateService,
  bundleEligibility,
  compareVersions,
  isRegistrySpec,
  pickUpdateTarget,
  pluginReleaseUrl,
  registryPlan,
  type UpdateBundleInfo,
  type UpdateInstallResult,
  type UpdateManagerLike,
} from '../src/update.ts'

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

function textResponse(body: string, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => body,
  } as unknown as Response
}

function fetchFrom(handler: (url: string, init?: RequestInit) => Response | Promise<Response>, calls: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push(url)
    return handler(url, init)
  }) as typeof fetch
}

function bundle(overrides: Partial<UpdateBundleInfo> = {}): UpdateBundleInfo {
  return {
    name: UPDATE_PACKAGE,
    installed: true,
    source: `${UPDATE_PACKAGE}@^0.1.19`,
    version: '0.1.19',
    ...overrides,
  }
}

function managerWith(overrides: Partial<UpdateManagerLike> = {}): UpdateManagerLike {
  return {
    listBundles: async () => [bundle()],
    registries: async () => ({ registry: null, resolved: NPM_PUBLIC_REGISTRY }),
    ...overrides,
  }
}

function service(options: {
  manager?: UpdateManagerLike
  current?: string
  installExactVersion?: (version: string, registry?: string) => Promise<UpdateInstallResult>
  fetchImpl?: typeof fetch
  now?: () => number
} = {}): UpdateService {
  return new UpdateService({
    resolveManager: () => ('manager' in options ? options.manager : managerWith()),
    currentVersion: options.current ?? '0.1.19',
    installExactVersion: options.installExactVersion ?? (async (version) => ({ version })),
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.now === undefined ? {} : { now: options.now }),
  })
}

describe('pure helpers', () => {
  it('compares semver with prerelease precedence and ignores build metadata', () => {
    expect(compareVersions('0.1.19', '0.1.18')).toBe(1)
    expect(compareVersions('0.1.19', '0.1.19')).toBe(0)
    expect(compareVersions('v0.1.19+build.1', '0.1.19')).toBe(0)
    expect(compareVersions('0.1.20-rc.1', '0.1.20')).toBe(-1)
    expect(compareVersions('0.1.20-alpha.1', '0.1.20-alpha.2')).toBe(-1)
    expect(compareVersions('0.2.0', '0.1.99')).toBe(1)
  })

  it('accepts only stable x.y.z for apply/notes', () => {
    expect(STABLE_SEMVER.test('0.1.19')).toBe(true)
    expect(STABLE_SEMVER.test('0.1.19-rc.1')).toBe(false)
    expect(STABLE_SEMVER.test('v0.1.19')).toBe(false)
    expect(pluginReleaseUrl('0.1.20')).toBe(
      `https://github.com/${'GDWhisper/dsh-web-startup-auth'}/releases/tag/v0.1.20`,
    )
  })

  it('recognizes registry specs positively and rejects local/git/url sources', () => {
    expect(isRegistrySpec(`${UPDATE_PACKAGE}@^0.1.19`)).toBe(true)
    expect(isRegistrySpec(`${UPDATE_PACKAGE}@0.1.20`)).toBe(true)
    expect(isRegistrySpec('^0.1.19')).toBe(true)
    expect(isRegistrySpec('latest')).toBe(true)
    for (const source of [
      `link:../dsh-web-startup-auth`,
      `file:/tmp/dsh-web-startup-auth`,
      `git+https://github.com/GDWhisper/dsh-web-startup-auth.git`,
      `github:GDWhisper/dsh-web-startup-auth`,
      `../dsh-web-startup-auth`,
      `https://example.com/dsh-web-startup-auth.tgz`,
      '',
    ]) {
      expect(isRegistrySpec(source)).toBe(false)
    }
  })

  it('builds the registry chain without widening a private resolved', () => {
    expect(registryPlan({
      registry: null,
      resolved: NPM_PUBLIC_REGISTRY,
      fallbackRegistries: ['https://registry.npmmirror.com'],
    })).toEqual([NPM_PUBLIC_REGISTRY, 'https://registry.npmmirror.com'])
    expect(registryPlan({
      registry: 'https://registry.corp.example/',
      resolved: 'https://private.corp.example/',
      fallbackRegistries: ['https://registry.npmmirror.com'],
    })).toEqual(['https://registry.corp.example', 'https://registry.npmmirror.com'])
    expect(registryPlan({
      registry: 'https://user:secret@registry.corp.example',
      resolved: NPM_PUBLIC_REGISTRY,
    })).toEqual([NPM_PUBLIC_REGISTRY])
  })

  it('picks only stable, non-deprecated versions newer than current', () => {
    const packument = {
      'dist-tags': { latest: '0.1.19', next: '0.2.0-rc.1' },
      time: { '0.1.19': '2026-12-01T00:00:00.000Z', '0.1.20': '2026-12-20T00:00:00.000Z' },
      versions: {
        '0.1.19': {},
        '0.1.20': {},
        '0.1.21': { deprecated: 'use 0.2.0' },
        '0.2.0-rc.1': {},
      },
    }
    expect(pickUpdateTarget(packument, '0.1.19')).toEqual({
      version: '0.1.20',
      publishedAt: '2026-12-20T00:00:00.000Z',
    })
    const currentPackument = {
      'dist-tags': { latest: '0.1.19' },
      versions: { '0.1.19': {}, '0.1.18': {} },
    }
    expect(pickUpdateTarget(currentPackument, '0.1.19')).toEqual({ version: '0.1.19' })
  })

  it('maps the eligibility matrix to full states', () => {
    expect(bundleEligibility(undefined, '0.1.19').ok).toBe(false)
    expect(bundleEligibility([], '0.1.19')).toEqual({
      ok: false,
      state: { status: 'not-installed', current: '0.1.19' },
    })
    expect(bundleEligibility([bundle({ source: 'link:../dsh-web-startup-auth' })], '0.1.19')).toEqual({
      ok: false,
      state: { status: 'source-install', current: '0.1.19' },
    })
    expect(bundleEligibility([bundle({ removable: false })], '0.1.19').ok).toBe(false)
    expect(bundleEligibility([bundle({ version: '0.1.20' })], '0.1.19')).toEqual({
      ok: false,
      state: { status: 'restart-required', current: '0.1.19', installed: '0.1.20' },
    })
    expect(bundleEligibility([bundle()], '0.1.19')).toEqual({ ok: true, installed: '0.1.19' })
  })
})

describe('UpdateService.check', () => {
  it('reports unsupported when no plugin manager is available', async () => {
    const state = await service({ manager: undefined }).check()
    expect(state.status).toBe('unsupported')
    expect(state.current).toBe('0.1.19')
  })

  it('reports available with the newest stable version and caches the packument', async () => {
    const calls: string[] = []
    let clock = 1000
    const fetchImpl = fetchFrom(() => jsonResponse({
      'dist-tags': { latest: '0.1.20' },
      time: { '0.1.20': '2026-12-20T00:00:00.000Z' },
      versions: { '0.1.19': {}, '0.1.20': {} },
    }), calls)
    const svc = service({ manager: managerWith(), fetchImpl, now: () => clock })
    const first = await svc.check()
    expect(first).toMatchObject({
      status: 'available',
      current: '0.1.19',
      latest: '0.1.20',
      installed: '0.1.19',
      publishedAt: '2026-12-20T00:00:00.000Z',
    })
    clock += 5 * 60 * 1000
    expect((await svc.check()).status).toBe('available')
    expect(calls).toHaveLength(1)
    clock += 6 * 60 * 1000
    expect((await svc.check()).status).toBe('available')
    expect(calls).toHaveLength(2)
  })

  it('walks past a lagging mirror to the next registry', async () => {
    const calls: string[] = []
    const fetchImpl = fetchFrom((url) => {
      if (url.includes('mirror')) {
        return jsonResponse({ 'dist-tags': { latest: '0.1.19' }, versions: { '0.1.19': {} } })
      }
      return jsonResponse({ 'dist-tags': { latest: '0.1.21' }, versions: { '0.1.21': {} } })
    }, calls)
    const svc = service({
      fetchImpl,
      manager: managerWith({
        registries: async () => ({
          registry: 'https://registry.npmmirror.com',
          resolved: NPM_PUBLIC_REGISTRY,
        }),
      }),
    })
    expect(await svc.check()).toMatchObject({ status: 'available', latest: '0.1.21' })
    expect(calls).toEqual(['https://registry.npmmirror.com/dsh-web-startup-auth', `${NPM_PUBLIC_REGISTRY}/dsh-web-startup-auth`])
  })

  it('reports current when no newer stable version exists', async () => {
    const svc = service({
      manager: managerWith(),
      fetchImpl: fetchFrom(() => jsonResponse({
        'dist-tags': { latest: '0.1.19', next: '0.1.20-rc.1' },
        versions: { '0.1.19': {}, '0.1.20-rc.1': {} },
      })),
    })
    expect(await svc.check()).toMatchObject({ status: 'current', latest: '0.1.19' })
  })
})

describe('UpdateService.apply', () => {
  it('installs the exact stable version and always asks for a restart', async () => {
    const calls: Array<{ version: string; registry?: string }> = []
    const svc = service({
      fetchImpl: fetchFrom(() => jsonResponse({
        'dist-tags': { latest: '0.1.20' },
        versions: { '0.1.20': {} },
      })),
      installExactVersion: async (version, registry) => {
        calls.push({ version, registry })
        return { version }
      },
    })
    expect(await svc.check()).toMatchObject({ status: 'available', latest: '0.1.20' })
    expect(await svc.apply('0.1.20')).toEqual({
      status: 'restart-required',
      current: '0.1.19',
      installed: '0.1.20',
    })
    expect(calls).toEqual([{ version: '0.1.20', registry: NPM_PUBLIC_REGISTRY }])
  })

  it('refuses downgrades and prereleases without invoking the installer', async () => {
    let called = false
    const svc = service({
      installExactVersion: async () => { called = true; return {} },
    })
    expect((await svc.apply('0.1.18')).status).toBe('failed')
    expect((await svc.apply('0.1.20-rc.1')).status).toBe('failed')
    expect(called).toBe(false)
  })

  it('maps installer errors and thrown exceptions to failed', async () => {
    const svc = service({ installExactVersion: async () => ({ error: 'ERR_PNPM_FETCH_404: not found' }) })
    expect(await svc.apply('0.1.20')).toMatchObject({ status: 'failed', message: 'ERR_PNPM_FETCH_404: not found' })
    const thrown = service({ installExactVersion: async () => { throw new Error('spawn pnpm ENOENT') } })
    expect(await thrown.apply('0.1.20')).toMatchObject({ status: 'failed', message: 'spawn pnpm ENOENT' })
  })

  it('reports unsupported when the host lacks the plugin manager', async () => {
    const svc = service({ manager: undefined })
    expect((await svc.apply('0.1.20')).status).toBe('unsupported')
  })

  it('serializes concurrent apply calls', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let calls = 0
    const svc = service({
      installExactVersion: async (version) => {
        calls += 1
        await gate
        return { version }
      },
    })
    const first = svc.apply('0.1.20')
    expect(svc.isApplying()).toBe(true)
    const second = await svc.apply('0.1.20')
    expect(second.status).toBe('applying')
    release()
    expect((await first).status).toBe('restart-required')
    expect(svc.isApplying()).toBe(false)
    expect(calls).toBe(1)
  })

  it('answers busy without installing while an external operation lock is held', async () => {
    let installed = false
    const svc = new UpdateService({
      resolveManager: () => managerWith(),
      currentVersion: '0.1.19',
      installExactVersion: async (version) => { installed = true; return { version } },
      isBlocked: () => true,
    })
    expect(await svc.apply('0.1.20')).toEqual({ status: 'busy', current: '0.1.19' })
    expect(installed).toBe(false)
  })
})

describe('UpdateService.releaseNotes', () => {
  it('reads GitHub release body through cache and honors refresh', async () => {
    let clock = 1000
    const calls: string[] = []
    const fetchImpl = fetchFrom((url) => {
      calls.push(url)
      return jsonResponse({ body: '中文更新\n---\nEnglish update', html_url: 'https://github.com/GDWhisper/dsh-web-startup-auth/releases/tag/v0.1.20' })
    })
    const svc = service({ fetchImpl, now: () => clock })
    const first = await svc.releaseNotes('0.1.20')
    expect(first.source).toBe('github')
    expect(first.body).toBe('中文更新\n---\nEnglish update')
    clock += 5 * 60 * 1000
    await svc.releaseNotes('0.1.20')
    expect(calls).toHaveLength(1)
    await svc.releaseNotes('0.1.20', true)
    expect(calls).toHaveLength(2)
  })

  it('falls back to the derived release page when GitHub answers nothing', async () => {
    const svc = service({ fetchImpl: fetchFrom(() => textResponse('', 404)) })
    const notes = await svc.releaseNotes('0.1.20')
    expect(notes).toMatchObject({ version: '0.1.20', source: 'none', url: pluginReleaseUrl('0.1.20') })
    expect(notes.body).toBeUndefined()
    expect(notes.message).toContain('github:')
  })

  it('bounds the body without cutting a surrogate pair in half', async () => {
    const body = 'a'.repeat(19_999) + '\uD83D\uDE00'
    const svc = service({ fetchImpl: fetchFrom(() => jsonResponse({ body })) })
    const notes = await svc.releaseNotes('0.1.20')
    expect(notes.truncated).toBe(true)
    expect(notes.body?.length).toBe(19_999)
    expect(notes.body?.endsWith('\uD83D')).toBe(false)
  })
})

describe('UpdateService.onlineIneligibilityStatus', () => {
  it('returns source-install for link:/file: bundles and undefined for registry installs', async () => {
    expect(await service({ manager: managerWith({ listBundles: async () => [bundle({ source: 'link:../dsh-web-startup-auth' })] }) }).onlineIneligibilityStatus()).toBe('source-install')
    expect(await service({ manager: managerWith({ listBundles: async () => [bundle({ source: 'dsh-web-startup-auth@0.2.2' })] }) }).onlineIneligibilityStatus()).toBeUndefined()
  })
})
