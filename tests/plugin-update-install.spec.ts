import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { createProfileInstaller, type ProfileInstallerOptions } from '../src/plugin-update-install.ts'

function fakeContext(profileDir?: string, packageManager?: unknown): Context {
  return {
    get: (key: string) => key === 'profileContext' && profileDir !== undefined
      ? { dir: profileDir, ...(packageManager === undefined ? {} : { packageManager }) }
      : undefined,
  } as unknown as Context
}

function captureExec(options: {
  error?: Error
  stdout?: string
  stderr?: string
} = {}) {
  const calls: Array<{
    command: string
    args: readonly string[]
    options: { cwd: string; timeout: number; maxBuffer: number }
  }> = []
  const execFileImpl: NonNullable<ProfileInstallerOptions['execFileImpl']> = (command, args, opts, callback) => {
    calls.push({ command, args, options: opts })
    callback(options.error ?? null, options.stdout ?? '', options.stderr ?? '')
  }
  return { calls, execFileImpl }
}

describe('createProfileInstaller', () => {
  it('runs pnpm add with the exact version and answering registry in the profile dir', async () => {
    const { calls, execFileImpl } = captureExec()
    const install = createProfileInstaller(fakeContext('/tmp/my-profile'), { execFileImpl })
    expect(await install('0.1.20', 'https://registry.npmjs.org')).toEqual({ version: '0.1.20' })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.command).toBe('pnpm')
    expect(calls[0]?.args).toEqual([
      'add', 'dsh-web-startup-auth@0.1.20', '--registry=https://registry.npmjs.org',
    ])
    expect(calls[0]?.options.cwd).toBe('/tmp/my-profile')
    expect(calls[0]?.options.timeout).toBeGreaterThan(0)
  })

  it('omits the registry flag when no registry was answered', async () => {
    const { calls, execFileImpl } = captureExec()
    const install = createProfileInstaller(fakeContext('/tmp/my-profile'), { execFileImpl, pnpmCommand: 'corepack pnpm' })
    await install('0.1.20')
    expect(calls[0]?.command).toBe('corepack pnpm')
    expect(calls[0]?.args).toEqual(['add', 'dsh-web-startup-auth@0.1.20'])
  })

  it('returns the last stderr lines as a bounded diagnostic on failure', async () => {
    const { execFileImpl } = captureExec({
      error: new Error('Command failed'),
      stderr: 'Progress: resolved 0\n  × ERR_PNPM_FETCH_404: package not found\n',
    })
    const install = createProfileInstaller(fakeContext('/tmp/my-profile'), { execFileImpl })
    const result = await install('0.1.20')
    expect(result.error).toContain('ERR_PNPM_FETCH_404: package not found')
    expect(result.error?.length).toBeLessThanOrEqual(501)
  })

  it('honours the host profileContext.packageManager invocation', async () => {
    const { calls, execFileImpl } = captureExec()
    const install = createProfileInstaller(fakeContext('/tmp/my-profile', {
      command: '/opt/dsh/bin/pnpm',
      args: ['--config.confirmModulesPurge=false'],
      env: { PNPM_HOME: '/opt/dsh/pnpm' },
    }), { execFileImpl })
    expect(await install('0.1.20')).toEqual({ version: '0.1.20' })
    expect(calls[0]?.command).toBe('/opt/dsh/bin/pnpm')
    expect(calls[0]?.args).toEqual([
      '--config.confirmModulesPurge=false', 'add', 'dsh-web-startup-auth@0.1.20',
    ])
    expect(calls[0]?.options.env?.PNPM_HOME).toBe('/opt/dsh/pnpm')
  })

  it('refuses an unsafe registry without invoking pnpm', async () => {
    const { calls, execFileImpl } = captureExec()
    const install = createProfileInstaller(fakeContext('/tmp/my-profile'), { execFileImpl })
    expect(await install('0.1.20', 'https://user:secret@registry.example')).toEqual({ error: 'invalid registry URL' })
    expect(await install('0.1.20', 'file:///tmp/evil')).toEqual({ error: 'invalid registry URL' })
    expect(calls).toHaveLength(0)
  })

  it('refuses cleanly when the host exposes no profile directory', async () => {
    const { calls, execFileImpl } = captureExec()
    const install = createProfileInstaller(fakeContext(), { execFileImpl })
    expect(await install('0.1.20')).toEqual({ error: 'host does not expose the profile directory' })
    expect(calls).toHaveLength(0)
  })
})
