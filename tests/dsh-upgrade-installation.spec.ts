import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import {
  buildDshInstallInvocation,
  resolveDshInstallation,
  type DshInstallationOptions,
} from '../src/dsh-upgrade-installation.ts'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-upgrade-install-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function writePackage(packageDir: string, version = '0.3.0-rc.5', name = '@deepseek-ai/dsh'): string {
  mkdirSync(packageDir, { recursive: true })
  const manifest = join(packageDir, 'package.json')
  writeFileSync(manifest, JSON.stringify({ name, version }))
  return manifest
}

function execReturning(root: string, calls: Array<{ command: string; args: readonly string[] }> = []): NonNullable<DshInstallationOptions['execFileImpl']> {
  return (command, args, _options, callback) => {
    calls.push({ command, args })
    callback(null, `${root}\n`, '')
  }
}

describe('resolveDshInstallation', () => {
  it('recognizes an npm global install and derives the prefix', async () => {
    const prefix = join(dir, 'node-v24')
    const npmRoot = join(prefix, 'lib', 'node_modules')
    const packageDir = join(npmRoot, '@deepseek-ai', 'dsh')
    const manifest = writePackage(packageDir, '0.3.0-rc.5')
    const npmCli = join(npmRoot, 'npm', 'bin', 'npm-cli.js')
    mkdirSync(dirname(npmCli), { recursive: true })
    writeFileSync(npmCli, '')
    const nodeExecPath = join(prefix, 'bin', 'node')
    const calls: Array<{ command: string; args: readonly string[] }> = []

    const result = await resolveDshInstallation({
      anchorPath: manifest,
      env: { PATH: '' },
      nodeExecPath,
      platform: 'linux',
      execFileImpl: execReturning(npmRoot, calls),
    })

    expect(result).toMatchObject({
      ok: true,
      installation: {
        packageJsonPath: manifest,
        packageRoot: packageDir,
        version: '0.3.0-rc.5',
        manager: 'npm',
        managerCommand: nodeExecPath,
        managerPrefixArgs: [npmCli],
        installPrefix: prefix,
        globalRoot: npmRoot,
      },
    })
    expect(calls[0]).toEqual({ command: nodeExecPath, args: [npmCli, 'root', '-g'] })
    if (!result.ok) throw new Error('expected npm installation')
    const invocation = buildDshInstallInvocation(result.installation, '0.3.0', 'https://registry.npmjs.org')
    expect(invocation.args).toEqual([
      npmCli,
      'install', '-g', '@deepseek-ai/dsh@0.3.0',
      `--prefix=${prefix}`,
      '--no-audit', '--no-fund',
      '--registry=https://registry.npmjs.org',
    ])
    expect(invocation.timeoutMs).toBeGreaterThan(0)
    expect(() => buildDshInstallInvocation(result.installation, '0.3.0', 'https://user:pw@registry.example')).toThrow('invalid registry URL')
    expect(() => buildDshInstallInvocation(result.installation, 'not-a-version')).toThrow('invalid DSH version')
  })

  it('refuses an npm-linked package instead of replacing the link', async () => {
    const prefix = join(dir, 'node-v24')
    const npmRoot = join(prefix, 'lib', 'node_modules')
    const external = join(dir, 'checkout')
    const manifest = writePackage(external, '0.3.0-rc.5')
    const linkDir = join(npmRoot, '@deepseek-ai', 'dsh')
    mkdirSync(dirname(linkDir), { recursive: true })
    symlinkSync(external, linkDir, 'dir')
    const npmCli = join(npmRoot, 'npm', 'bin', 'npm-cli.js')
    mkdirSync(dirname(npmCli), { recursive: true })
    writeFileSync(npmCli, '')

    const result = await resolveDshInstallation({
      anchorPath: manifest,
      env: { PATH: '' },
      nodeExecPath: join(prefix, 'bin', 'node'),
      platform: 'linux',
      execFileImpl: execReturning(npmRoot),
    })

    expect(result).toMatchObject({ ok: false, reason: 'linked_install', current: '0.3.0-rc.5' })
  })

  it('recognizes a pnpm global install', async () => {
    const pnpmRoot = join(dir, 'pnpm-global', '5', 'node_modules')
    const packageDir = join(pnpmRoot, '@deepseek-ai', 'dsh')
    const manifest = writePackage(packageDir, '0.3.0-rc.5')
    const binDir = join(dir, 'bin')
    mkdirSync(binDir)
    const pnpmBin = join(binDir, 'pnpm')
    writeFileSync(pnpmBin, '#!/bin/sh\nexit 0\n')
    chmodSync(pnpmBin, 0o755)
    const calls: Array<{ command: string; args: readonly string[] }> = []

    const result = await resolveDshInstallation({
      anchorPath: manifest,
      env: { PATH: binDir },
      nodeExecPath: join(dir, 'no-node', 'bin', 'node'),
      platform: 'linux',
      execFileImpl: execReturning(pnpmRoot, calls),
    })

    expect(result).toMatchObject({
      ok: true,
      installation: {
        packageJsonPath: manifest,
        manager: 'pnpm',
        managerCommand: pnpmBin,
        managerPrefixArgs: [],
        globalRoot: pnpmRoot,
      },
    })
    expect(calls[0]).toEqual({ command: pnpmBin, args: ['root', '-g'] })
    if (!result.ok) throw new Error('expected pnpm installation')
    expect(buildDshInstallInvocation(result.installation, '0.3.0').args).toEqual([
      'add', '-g', '@deepseek-ai/dsh@0.3.0',
    ])
  })

  it('accepts a pnpm store symlink inside the global pnpm root', async () => {
    const pnpmRoot = join(dir, 'pnpm-global', 'v11', 'node_modules')
    const storeDir = join(pnpmRoot, '.pnpm', '@deepseek-ai+dsh@0.3.0-rc.5', 'node_modules', '@deepseek-ai', 'dsh')
    writePackage(storeDir, '0.3.0-rc.5')
    const linkDir = join(pnpmRoot, '@deepseek-ai', 'dsh')
    mkdirSync(dirname(linkDir), { recursive: true })
    symlinkSync(storeDir, linkDir, 'dir')
    const manifest = join(linkDir, 'package.json')
    const binDir = join(dir, 'bin')
    mkdirSync(binDir)
    writeFileSync(join(binDir, 'pnpm'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(binDir, 'pnpm'), 0o755)

    const result = await resolveDshInstallation({
      anchorPath: manifest,
      env: { PATH: binDir },
      nodeExecPath: join(dir, 'absent', 'bin', 'node'),
      platform: 'linux',
      execFileImpl: execReturning(pnpmRoot),
    })

    expect(result).toMatchObject({
      ok: true,
      installation: { manager: 'pnpm', packageJsonPath: manifest, globalRoot: pnpmRoot },
    })
  })

  it('refuses a pnpm link that points outside the pnpm global store', async () => {
    const pnpmRoot = join(dir, 'pnpm-global', 'v11', 'node_modules')
    mkdirSync(join(pnpmRoot, '.pnpm'), { recursive: true })
    const external = join(dir, 'checkout')
    const manifest = writePackage(external, '0.3.0-rc.5')
    const linkDir = join(pnpmRoot, '@deepseek-ai', 'dsh')
    mkdirSync(dirname(linkDir), { recursive: true })
    symlinkSync(external, linkDir, 'dir')
    const binDir = join(dir, 'bin')
    mkdirSync(binDir)
    writeFileSync(join(binDir, 'pnpm'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(binDir, 'pnpm'), 0o755)

    const result = await resolveDshInstallation({
      anchorPath: manifest,
      env: { PATH: binDir },
      nodeExecPath: join(dir, 'absent', 'bin', 'node'),
      platform: 'linux',
      execFileImpl: execReturning(pnpmRoot),
    })

    expect(result).toMatchObject({ ok: false, reason: 'linked_install', current: '0.3.0-rc.5' })
  })

  it('retries a pnpm root query with the missing global bin directory on PATH', async () => {
    const pnpmRoot = join(dir, 'pnpm-global', 'v11', 'node_modules')
    const manifest = writePackage(join(pnpmRoot, '@deepseek-ai', 'dsh'), '0.3.0-rc.5')
    const binDir = join(dir, 'bin')
    mkdirSync(binDir)
    writeFileSync(join(binDir, 'pnpm'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(binDir, 'pnpm'), 0o755)
    const envs: Array<NodeJS.ProcessEnv | undefined> = []
    let calls = 0

    const result = await resolveDshInstallation({
      anchorPath: manifest,
      env: { PATH: binDir },
      nodeExecPath: join(dir, 'absent', 'bin', 'node'),
      platform: 'linux',
      execFileImpl: (_command, _args, options, callback) => {
        envs.push(options.env)
        calls += 1
        if (calls === 1) {
          callback(
            new Error('command failed'),
            '',
            'Error: ERR_PNPM_GLOBAL_BIN_DIR_NOT_IN_PATH\n\n  × The configured global bin directory "/opt/pnpm/bin" is\n  │ not in PATH\n  help: Run "pnpm setup" to update your shell configuration.',
          )
          return
        }
        callback(null, `${pnpmRoot}\n`, '')
      },
    })

    expect(result).toMatchObject({ ok: true, installation: { manager: 'pnpm', pathPrepend: '/opt/pnpm/bin' } })
    if (!result.ok) throw new Error('expected pnpm installation')
    expect(buildDshInstallInvocation(result.installation, '0.3.0').pathPrepend).toBe('/opt/pnpm/bin')
    expect(envs).toHaveLength(2)
    expect(envs[1]?.PATH).toBe(`/opt/pnpm/bin${delimiter}${binDir}`)
  })

  it('surfaces package-manager root errors in the unmanaged diagnostic', async () => {
    const manifest = writePackage(join(dir, 'elsewhere', '@deepseek-ai', 'dsh'), '0.3.0-rc.5')
    const binDir = join(dir, 'bin')
    mkdirSync(binDir)
    writeFileSync(join(binDir, 'pnpm'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(binDir, 'pnpm'), 0o755)

    const result = await resolveDshInstallation({
      anchorPath: manifest,
      env: { PATH: binDir },
      nodeExecPath: join(dir, 'absent', 'bin', 'node'),
      platform: 'linux',
      execFileImpl: (_command, _args, _options, callback) => {
        callback(new Error('command failed'), '', 'ERR_PNPM_GLOBAL_BIN_DIR_NOT_IN_PATH: not in PATH')
      },
    })

    expect(result).toMatchObject({ ok: false, reason: 'unmanaged_install' })
    if (result.ok) throw new Error('expected unmanaged')
    expect(result.message).toContain('pnpm root -g')
    expect(result.message).toContain('ERR_PNPM_GLOBAL_BIN_DIR_NOT_IN_PATH')
    expect(result.message).toContain('npm executable was not found')
  })

  it('finds the package by walking up from the argv entry when no anchor is provided', async () => {
    const prefix = join(dir, 'node-v24')
    const npmRoot = join(prefix, 'lib', 'node_modules')
    const packageDir = join(npmRoot, '@deepseek-ai', 'dsh')
    const manifest = writePackage(packageDir, '0.3.0-rc.5')
    const npmCli = join(npmRoot, 'npm', 'bin', 'npm-cli.js')
    mkdirSync(dirname(npmCli), { recursive: true })
    writeFileSync(npmCli, '')
    mkdirSync(join(packageDir, 'lib'), { recursive: true })

    const result = await resolveDshInstallation({
      argvEntry: join(packageDir, 'lib', 'bin.js'),
      env: { PATH: '' },
      nodeExecPath: join(prefix, 'bin', 'node'),
      platform: 'linux',
      execFileImpl: execReturning(npmRoot),
    })

    expect(result).toMatchObject({ ok: true, installation: { packageJsonPath: manifest, manager: 'npm' } })
  })

  it('reports unmanaged installs when no global root matches', async () => {
    const prefix = join(dir, 'node-v24')
    const npmRoot = join(prefix, 'lib', 'node_modules')
    const manifest = writePackage(join(npmRoot, '@deepseek-ai', 'dsh'), '0.3.0-rc.5')
    const npmCli = join(npmRoot, 'npm', 'bin', 'npm-cli.js')
    mkdirSync(dirname(npmCli), { recursive: true })
    writeFileSync(npmCli, '')

    const result = await resolveDshInstallation({
      anchorPath: manifest,
      env: { PATH: '' },
      nodeExecPath: join(prefix, 'bin', 'node'),
      platform: 'linux',
      execFileImpl: execReturning(join(dir, 'somewhere-else', 'node_modules')),
    })

    expect(result).toMatchObject({ ok: false, reason: 'unmanaged_install', current: '0.3.0-rc.5' })
  })

  it('reports no anchor and unreadable manifests distinctly', async () => {
    expect(await resolveDshInstallation({ env: { PATH: '' }, platform: 'linux' })).toMatchObject({
      ok: false,
      reason: 'no_install_anchor',
    })
    const wrong = join(dir, 'elsewhere', 'package.json')
    mkdirSync(dirname(wrong), { recursive: true })
    writeFileSync(wrong, JSON.stringify({ name: 'not-dsh', version: '1.0.0' }))
    expect(await resolveDshInstallation({ anchorPath: wrong, env: { PATH: '' }, platform: 'linux' })).toMatchObject({
      ok: false,
      reason: 'unreadable_install',
    })
    const badVersion = join(dir, 'bad', 'package.json')
    mkdirSync(dirname(badVersion), { recursive: true })
    writeFileSync(badVersion, JSON.stringify({ name: '@deepseek-ai/dsh', version: 'latest' }))
    expect(await resolveDshInstallation({ anchorPath: badVersion, env: { PATH: '' }, platform: 'linux' })).toMatchObject({
      ok: false,
      reason: 'unreadable_install',
    })
  })
})
