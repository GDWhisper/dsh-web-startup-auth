import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  clearDshUpgradeRecord,
  dshUpgradeStorageBackupDir,
  isDshUpgradeTerminal,
  parseDshUpgradeRecord,
  readDshUpgradeRecord,
  resolveDshUpgradeFile,
  resolveDshUpgradeLogFile,
  writeDshUpgradeRecord,
  type DshUpgradeRecord,
} from '../src/dsh-upgrade-journal.ts'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-upgrade-journal-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function record(overrides: Partial<DshUpgradeRecord> = {}): DshUpgradeRecord {
  const now = '2026-12-29T00:00:00.000Z'
  return {
    id: 'upgrade-1',
    phase: 'prepared',
    from: '0.3.0-rc.5',
    to: '0.4.0-rc.1',
    startedAt: now,
    updatedAt: now,
    ...overrides,
  }
}

describe('DSH upgrade path resolution', () => {
  it('defaults under $DSH_HOME and honors trimmed overrides', () => {
    expect(resolveDshUpgradeFile({ DSH_HOME: dir })).toBe(join(dir, 'web-dsh-upgrade.json'))
    expect(resolveDshUpgradeLogFile({ DSH_HOME: dir })).toBe(join(dir, 'web-dsh-upgrade.log'))
    const custom = join(dir, 'custom.json')
    expect(resolveDshUpgradeFile({ DSH_HOME: dir, DSH_WEB_UPGRADE_FILE: `  ${custom}  ` })).toBe(custom)
    expect(resolveDshUpgradeLogFile({ DSH_HOME: dir, DSH_WEB_UPGRADE_LOG_FILE: '   ' })).toBe(join(dir, 'web-dsh-upgrade.log'))
  })
})

describe('DSH upgrade journal', () => {
  it('writes atomically with owner-only permissions and reads back', () => {
    const file = join(dir, 'nested', 'journal.json')
    const value = record({
      phase: 'installing',
      workerPid: 4321,
      message: 'working',
      logFile: '/tmp/upgrade.log',
      notified: true,
    })
    writeDshUpgradeRecord(file, value)
    expect(readDshUpgradeRecord(file)).toEqual(value)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readFileSync(file, 'utf8')).toContain('"phase": "installing"')
  })

  it('replaces the existing file without leaving temp files behind', () => {
    const file = join(dir, 'journal.json')
    writeDshUpgradeRecord(file, record())
    writeDshUpgradeRecord(file, record({ phase: 'verifying' }))
    expect(readDshUpgradeRecord(file)?.phase).toBe('verifying')
    expect(readdirSync(dir).filter(name => name.includes('.tmp'))).toEqual([])
  })

  it('clears an existing journal and ignores an absent one', () => {
    const file = join(dir, 'journal.json')
    writeDshUpgradeRecord(file, record())
    clearDshUpgradeRecord(file)
    expect(existsSync(file)).toBe(false)
    clearDshUpgradeRecord(file)
  })

  it('rejects malformed or inconsistent records instead of inventing an outcome', () => {
    expect(parseDshUpgradeRecord(null)).toBeUndefined()
    expect(parseDshUpgradeRecord([])).toBeUndefined()
    expect(parseDshUpgradeRecord({ ...record(), phase: 'unknown' })).toBeUndefined()
    expect(parseDshUpgradeRecord({ ...record(), from: 'v0.3.0' })).toBeUndefined()
    expect(parseDshUpgradeRecord({ ...record(), startedAt: 'not-a-date' })).toBeUndefined()
    expect(parseDshUpgradeRecord({ ...record(), workerPid: -1 })).toMatchObject({ id: 'upgrade-1' })
    expect(parseDshUpgradeRecord({ ...record(), message: `${'x'.repeat(2000)}` })?.message?.length).toBeLessThanOrEqual(1000)
    expect(readDshUpgradeRecord(join(dir, 'missing.json'))).toBeUndefined()
    writeFileSync(join(dir, 'bad.json'), '{not json')
    expect(readDshUpgradeRecord(join(dir, 'bad.json'))).toBeUndefined()
  })

  it('keeps bounded optional fields', () => {
    const parsed = parseDshUpgradeRecord({
      ...record(),
      workerPid: 123,
      message: '  failed  ',
      logFile: '  /tmp/x.log  ',
      finishedAt: '2026-12-29T00:01:00.000Z',
      notified: true,
    })
    expect(parsed).toEqual(record({
      workerPid: 123,
      message: 'failed',
      logFile: '/tmp/x.log',
      finishedAt: '2026-12-29T00:01:00.000Z',
      notified: true,
    }))
  })

  it('classifies terminal phases', () => {
    for (const phase of ['succeeded', 'rolled-back', 'failed'] as const) expect(isDshUpgradeTerminal(phase)).toBe(true)
    for (const phase of ['prepared', 'installing', 'verifying', 'restarting', 'rolling-back'] as const) {
      expect(isDshUpgradeTerminal(phase)).toBe(false)
    }
  })
})

describe('DSH upgrade journal storage fields', () => {
  it('round-trips backing-up phase and storage fields and drops malformed values', () => {
    const file = join(dir, 'journal.json')
    const value = record({ phase: 'backing-up', storageBackupFiles: 3, storageRestored: true })
    writeDshUpgradeRecord(file, value)
    expect(readDshUpgradeRecord(file)).toEqual(value)
    expect(parseDshUpgradeRecord({ ...value, storageBackupFiles: -1 })).not.toHaveProperty('storageBackupFiles')
    expect(parseDshUpgradeRecord({ ...value, storageRestored: 'yes' })).not.toHaveProperty('storageRestored')
    expect(dshUpgradeStorageBackupDir(file)).toBe(file + '.storage-backup')
  })
})
