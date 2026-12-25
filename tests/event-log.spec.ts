import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_EVENT_LOG_LIMIT,
  EVENT_LOG_ENV,
  EVENT_LOG_PATH,
  MAX_EVENT_LOG_LIMIT,
  MAX_EVENT_LOG_OFFSET,
  createEventLogWriter,
  readEventLog,
  resolveEventLogFile,
  type EventLogEntry,
} from '../src/event-log.ts'
import { createEventLogHandler, parseEventLogQuery } from '../src/event-log-routes.ts'

function createMockReq(method: string, url: string): IncomingMessage {
  const req = new EventEmitter() as IncomingMessage
  req.method = method
  req.url = url
  req.headers = {}
  return req
}

function createMockRes(): {
  res: ServerResponse
  getStatus: () => number | undefined
  getHeaders: () => Record<string, unknown>
  getBody: () => string
} {
  let status: number | undefined
  let headers: Record<string, unknown> = {}
  let body = ''
  const res = {
    writeHead(code: number, hdrs?: Record<string, unknown>) {
      status = code
      headers = hdrs ?? {}
      return res
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        body += chunk.toString()
      }
      return res
    },
  } as unknown as ServerResponse
  return {
    res,
    getStatus: () => status,
    getHeaders: () => headers,
    getBody: () => body,
  }
}

describe('event-log', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'dsh-event-log-'))
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  describe('resolveEventLogFile', () => {
    it('uses DSH_HOME/web-auth-events.jsonl by default', () => {
      expect(resolveEventLogFile({ DSH_HOME: tempDir })).toBe(join(tempDir, 'web-auth-events.jsonl'))
    })

    it('honors trimmed DSH_WEB_EVENT_LOG_FILE override', () => {
      const custom = join(tempDir, 'custom', 'events.jsonl')
      expect(resolveEventLogFile({ DSH_HOME: tempDir, [EVENT_LOG_ENV]: `  ${custom}  ` })).toBe(custom)
    })

    it('ignores blank DSH_WEB_EVENT_LOG_FILE', () => {
      expect(resolveEventLogFile({ DSH_HOME: tempDir, [EVENT_LOG_ENV]: '   ' })).toBe(
        join(tempDir, 'web-auth-events.jsonl'),
      )
    })
  })

  describe('createEventLogWriter', () => {
    it('writes JSONL entries with 0o600 permissions on POSIX', () => {
      const filePath = join(tempDir, 'nested', 'web-auth-events.jsonl')
      const writer = createEventLogWriter({ filePath })
      writer.record({
        ts: '2026-12-25T10:00:00.000Z',
        level: 'info',
        source: 'auth',
        event: 'login_success',
        message: '管理员登录成功',
        meta: { ip: '127.0.0.1', attempt: 1, remembered: true },
      })

      expect(writer.filePath).toBe(filePath)
      const lines = readFileSync(filePath, 'utf8').trim().split('\n')
      expect(lines).toHaveLength(1)
      expect(JSON.parse(lines[0]!) as EventLogEntry).toEqual({
        ts: '2026-12-25T10:00:00.000Z',
        level: 'info',
        source: 'auth',
        event: 'login_success',
        message: '管理员登录成功',
        meta: { ip: '127.0.0.1', attempt: 1, remembered: true },
      })
      if (process.platform !== 'win32') {
        expect(statSync(filePath).mode & 0o777).toBe(0o600)
      }
    })

    it('filters sensitive meta keys, non-primitive values, and truncates long text', () => {
      const filePath = join(tempDir, 'sanitize.jsonl')
      const writer = createEventLogWriter({ filePath })
      writer.record({
        ts: '2026-12-25T10:00:00.000Z',
        level: 'warn',
        source: 'auth',
        event: 'login_failed',
        message: 'x'.repeat(1200),
        meta: {
          password: 'secret',
          passwd: 'p1',
          pwd: 'p2',
          api_key: 'k1',
          apiSecret: 's',
          accessToken: 't',
          sessionCookie: 'c',
          Authorization: 'Bearer abc',
          'x-auth': 'xa',
          bearer: 'b1',
          session_id: 'sid',
          pass: 'pw',
          credentials: 'set',
          ok: true,
          count: 3,
          nan: Number.NaN,
          note: 'y'.repeat(700),
          nested: { bad: true } as unknown as string,
          nil: null as unknown as string,
        },
      })

      const entry = JSON.parse(readFileSync(filePath, 'utf8').trim()) as EventLogEntry
      expect(entry.message.length).toBe(1000)
      expect(entry.message.endsWith('…')).toBe(true)
      expect(entry.meta).toEqual({
        credentials: 'set',
        ok: true,
        count: 3,
        note: `${'y'.repeat(499)}…`,
      })
    })

    it('rotates bounded backups .1 and .2 and keeps tail <= maxBytes', () => {
      const filePath = join(tempDir, 'rotate.jsonl')
      const writer = createEventLogWriter({ filePath, maxBytes: 220, maxBackups: 2 })

      for (let i = 1; i <= 8; i++) {
        writer.record({
          ts: `2026-12-25T10:00:0${i}.000Z`,
          level: 'info',
          source: 'service',
          event: `evt_${i}`,
          message: `entry number ${i} ${'a'.repeat(40)}`,
        })
      }

      expect(existsSync(filePath)).toBe(true)
      expect(existsSync(`${filePath}.1`)).toBe(true)
      expect(existsSync(`${filePath}.2`)).toBe(true)
      expect(existsSync(`${filePath}.3`)).toBe(false)
      expect(statSync(`${filePath}.1`).size).toBeGreaterThan(0)
      expect(statSync(`${filePath}.1`).size).toBeLessThanOrEqual(220)
      expect(statSync(`${filePath}.2`).size).toBeGreaterThan(0)
      expect(statSync(`${filePath}.2`).size).toBeLessThanOrEqual(220)
    })

    it('truncates oversized pre-existing file tail and avoids empty .1 when trailing newline is at EOF', () => {
      const filePath = join(tempDir, 'oversized.jsonl')
      const line1 = `${JSON.stringify({ ts: '2026-12-25T10:00:01.000Z', level: 'info', source: 'auth', event: 'e1', message: 'a'.repeat(120) })}\n`
      const line2 = `${JSON.stringify({ ts: '2026-12-25T10:00:02.000Z', level: 'info', source: 'auth', event: 'e2', message: 'b'.repeat(80) })}\n`
      writeFileSync(filePath, line1 + line2)

      const writer = createEventLogWriter({ filePath, maxBytes: 140, maxBackups: 2 })
      writer.record({
        ts: '2026-12-25T10:00:03.000Z',
        level: 'info',
        source: 'auth',
        event: 'e3',
        message: 'trigger rotation',
      })

      expect(existsSync(`${filePath}.1`)).toBe(true)
      const backupSize = statSync(`${filePath}.1`).size
      expect(backupSize).toBeGreaterThan(0)
      expect(backupSize).toBeLessThanOrEqual(140)
    })

    it('unlinks active file instead of creating backups when maxBackups is 0', () => {
      const filePath = join(tempDir, 'nobackup.jsonl')
      const writer = createEventLogWriter({ filePath, maxBytes: 120, maxBackups: 0 })

      writer.record({
        ts: '2026-12-25T10:00:01.000Z',
        level: 'info',
        source: 'service',
        event: 'first',
        message: 'm'.repeat(80),
      })
      writer.record({
        ts: '2026-12-25T10:00:02.000Z',
        level: 'info',
        source: 'service',
        event: 'second',
        message: 'short',
      })

      expect(existsSync(`${filePath}.1`)).toBe(false)
      const entries = writer.query().items
      expect(entries.map((e) => e.event)).toEqual(['second'])
    })

    it('refuses symlink targets for writing and reading and throttles repeated warnings', () => {
      const target = join(tempDir, 'real.jsonl')
      const link = join(tempDir, 'link.jsonl')
      writeFileSync(target, `${JSON.stringify({ ts: '2026-12-25T10:00:01.000Z', level: 'info', source: 'auth', event: 'real', message: 'should not leak' })}\n`)
      symlinkSync(target, link)

      const warn = vi.fn()
      const writer = createEventLogWriter({ filePath: link, logger: { warn } })
      expect(() => {
        writer.record({
          ts: '2026-12-25T10:00:02.000Z',
          level: 'error',
          source: 'auth',
          event: 'blocked',
          message: 'must not write through symlink',
        })
        writer.record({
          ts: '2026-12-25T10:00:03.000Z',
          level: 'error',
          source: 'auth',
          event: 'blocked_again',
          message: 'same error throttled',
        })
      }).not.toThrow()

      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0]?.[2]).toBe('ELOOP')
      expect(readFileSync(target, 'utf8')).not.toContain('blocked')
      expect(readEventLog(link).items).toEqual([])
    })

    it('does not throw on write failure and resets throttle after recovery', () => {
      const blocker = join(tempDir, 'blocker')
      writeFileSync(blocker, 'not a directory')
      const filePath = join(blocker, 'events.jsonl')
      const warn = vi.fn()
      const writer = createEventLogWriter({ filePath, logger: { warn } })

      expect(() => {
        writer.record({ level: 'info', source: 'auth', event: 'a', message: 'm1' })
        writer.record({ level: 'info', source: 'auth', event: 'b', message: 'm2' })
      }).not.toThrow()
      expect(warn).toHaveBeenCalledTimes(1)

      rmSync(blocker, { force: true })
      writer.record({ level: 'info', source: 'auth', event: 'c', message: 'recovered' })
      expect(writer.query().items.map((e) => e.event)).toEqual(['c'])
    })
  })

  describe('readEventLog', () => {
    it('skips corrupt lines and reads across rotated files newest-first with filters and pagination', () => {
      const filePath = join(tempDir, 'query.jsonl')
      writeFileSync(
        `${filePath}.1`,
        [
          'not-json',
          JSON.stringify({ ts: '2026-12-25T10:00:01.000Z', level: 'info', source: 'auth', event: 'e1', message: 'one' }),
          JSON.stringify({ ts: '2026-12-25T10:00:02.000Z', level: 'warn', source: 'policy', event: 'e2', message: 'two' }),
          JSON.stringify({ ts: 'bad-date', level: 'info', source: 'auth', event: 'bad', message: 'skip' }),
        ].join('\n') + '\n',
      )
      writeFileSync(
        filePath,
        [
          JSON.stringify({ ts: '2026-12-25T10:00:03.000Z', level: 'error', source: 'auth', event: 'e3', message: 'three' }),
          JSON.stringify({ ts: '2026-12-25T10:00:04.000Z', level: 'info', source: 'update', event: 'e4', message: 'four' }),
          JSON.stringify({ ts: '2026-12-25T10:00:05.000Z', level: 'warn', source: 'auth', event: 'e5', message: 'five' }),
        ].join('\n') + '\n',
      )

      const all = readEventLog(filePath, { limit: 2, offset: 1 }, { maxFileBytes: 4096, maxBackups: 2 })
      expect(all.items.map((e) => e.event)).toEqual(['e4', 'e3'])
      expect(all.hasMore).toBe(true)

      const filtered = readEventLog(
        filePath,
        {
          levels: ['warn', 'error'],
          sources: ['auth'],
          sinceMs: Date.parse('2026-12-25T10:00:02.000Z'),
          untilMs: Date.parse('2026-12-25T10:00:05.000Z'),
        },
        { maxFileBytes: 4096, maxBackups: 2 },
      )
      expect(filtered.items.map((e) => e.event)).toEqual(['e5', 'e3'])
      expect(filtered.hasMore).toBe(false)
    })

    it('truncates oversized event and message fields when reading raw log lines', () => {
      const filePath = join(tempDir, 'long-read.jsonl')
      writeFileSync(
        filePath,
        `${JSON.stringify({
          ts: '2026-12-25T10:00:01.000Z',
          level: 'info',
          source: 'auth',
          event: 'e'.repeat(700),
          message: 'm'.repeat(1300),
        })}\n`,
      )

      const result = readEventLog(filePath)
      expect(result.items).toHaveLength(1)
      expect(result.items[0]!.event.length).toBe(500)
      expect(result.items[0]!.event.endsWith('…')).toBe(true)
      expect(result.items[0]!.message.length).toBe(1000)
      expect(result.items[0]!.message.endsWith('…')).toBe(true)
    })
  })

  describe('event-log-routes', () => {
    it('exports expected route path constant', () => {
      expect(EVENT_LOG_PATH).toBe('/api/remote/logs')
    })

    it('parses valid query params and rejects invalid ones', () => {
      const defaults = parseEventLogQuery(new URL(`http://localhost${EVENT_LOG_PATH}`))
      expect(defaults).toEqual({
        ok: true,
        value: { limit: DEFAULT_EVENT_LOG_LIMIT, offset: 0 },
      })

      const full = parseEventLogQuery(
        new URL(
          `http://localhost${EVENT_LOG_PATH}?level=warn,error&source=auth,service&since=1700000000000&until=2026-12-25T12:00:00.000Z&limit=25&offset=10`,
        ),
      )
      expect(full).toEqual({
        ok: true,
        value: {
          levels: ['warn', 'error'],
          sources: ['auth', 'service'],
          sinceMs: 1700000000000,
          untilMs: Date.parse('2026-12-25T12:00:00.000Z'),
          limit: 25,
          offset: 10,
        },
      })

      const allFilter = parseEventLogQuery(
        new URL(`http://localhost${EVENT_LOG_PATH}?level=all&source=ALL`),
      )
      expect(allFilter.ok).toBe(true)
      if (allFilter.ok) {
        expect(allFilter.value.levels).toBeUndefined()
        expect(allFilter.value.sources).toBeUndefined()
      }

      expect(parseEventLogQuery(new URL(`http://localhost${EVENT_LOG_PATH}?level=debug`)).ok).toBe(false)
      expect(parseEventLogQuery(new URL(`http://localhost${EVENT_LOG_PATH}?level=bogus,all`)).ok).toBe(false)
      expect(parseEventLogQuery(new URL(`http://localhost${EVENT_LOG_PATH}?source=kernel`)).ok).toBe(false)
      expect(parseEventLogQuery(new URL(`http://localhost${EVENT_LOG_PATH}?since=nope`)).ok).toBe(false)
      expect(parseEventLogQuery(new URL(`http://localhost${EVENT_LOG_PATH}?since=-1`)).ok).toBe(false)
      expect(parseEventLogQuery(new URL(`http://localhost${EVENT_LOG_PATH}?since=-99999`)).ok).toBe(false)
      expect(parseEventLogQuery(new URL(`http://localhost${EVENT_LOG_PATH}?since=1.5`)).ok).toBe(false)
      expect(parseEventLogQuery(new URL(`http://localhost${EVENT_LOG_PATH}?since=2000&until=1000`)).ok).toBe(false)
      expect(parseEventLogQuery(new URL(`http://localhost${EVENT_LOG_PATH}?limit=0`)).ok).toBe(false)
      expect(parseEventLogQuery(new URL(`http://localhost${EVENT_LOG_PATH}?limit=${MAX_EVENT_LOG_LIMIT + 1}`)).ok).toBe(false)
      expect(parseEventLogQuery(new URL(`http://localhost${EVENT_LOG_PATH}?limit=10&limit=99999`)).ok).toBe(false)
      expect(parseEventLogQuery(new URL(`http://localhost${EVENT_LOG_PATH}?offset=${MAX_EVENT_LOG_OFFSET + 1}`)).ok).toBe(false)

      const repeatedLevels = parseEventLogQuery(
        new URL(`http://localhost${EVENT_LOG_PATH}?level=info&level=error&level=info`),
      )
      expect(repeatedLevels).toEqual({
        ok: true,
        value: {
          levels: ['info', 'error'],
          limit: DEFAULT_EVENT_LOG_LIMIT,
          offset: 0,
        },
      })

      const isoFormats = [
        '2026-12-25',
        '2026-12-25T12:00:00.123Z',
        '2026-12-25T12:00:00+08:00',
      ]
      for (const iso of isoFormats) {
        expect(
          parseEventLogQuery(
            new URL(`http://localhost${EVENT_LOG_PATH}?since=${encodeURIComponent(iso)}`),
          ).ok,
        ).toBe(true)
      }
    })

    it('handles GET, HEAD, 405, 400, and 500 responses with no-store header', () => {
      const readLogs = vi.fn(() => ({
        items: [],
        hasMore: false,
        filePath: '/tmp/events.jsonl',
        retention: { maxFileBytes: 1024, maxBackups: 2 },
      }))
      const handler = createEventLogHandler({ readLogs })

      // 405
      const m405 = createMockRes()
      handler(createMockReq('POST', EVENT_LOG_PATH), m405.res)
      expect(m405.getStatus()).toBe(405)
      expect(m405.getHeaders()['cache-control']).toBe('no-store')
      expect(m405.getHeaders()['allow']).toBe('GET, HEAD')

      // 400
      const m400 = createMockRes()
      handler(createMockReq('GET', `${EVENT_LOG_PATH}?level=invalid`), m400.res)
      expect(m400.getStatus()).toBe(400)
      expect(m400.getHeaders()['cache-control']).toBe('no-store')
      expect(readLogs).not.toHaveBeenCalled()

      // 400 for invalid timestamp shapes, bogus+all, and duplicate scalar params
      for (const qs of [
        '?since=-1',
        '?since=-99999',
        '?since=1.5',
        '?level=bogus,all',
        '?limit=10&limit=99999',
      ]) {
        const res = createMockRes()
        handler(createMockReq('GET', `${EVENT_LOG_PATH}${qs}`), res.res)
        expect(res.getStatus(), qs).toBe(400)
      }
      expect(readLogs).not.toHaveBeenCalled()

      // 200 for valid ISO variants
      for (const iso of ['2026-12-25', '2026-12-25T12:00:00.123Z', '2026-12-25T12:00:00+08:00']) {
        const res = createMockRes()
        handler(createMockReq('GET', `${EVENT_LOG_PATH}?since=${encodeURIComponent(iso)}`), res.res)
        expect(res.getStatus(), iso).toBe(200)
      }
      readLogs.mockClear()

      // 200 GET
      const m200 = createMockRes()
      handler(createMockReq('GET', `${EVENT_LOG_PATH}?limit=10`), m200.res)
      expect(m200.getStatus()).toBe(200)
      expect(m200.getHeaders()['content-type']).toBe('application/json')
      expect(m200.getHeaders()['cache-control']).toBe('no-store')
      expect(JSON.parse(m200.getBody()).items).toEqual([])
      expect(readLogs).toHaveBeenCalledWith({ limit: 10, offset: 0 })

      // 200 HEAD
      const mHead = createMockRes()
      handler(createMockReq('HEAD', `${EVENT_LOG_PATH}?limit=10`), mHead.res)
      expect(mHead.getStatus()).toBe(200)
      expect(mHead.getHeaders()['cache-control']).toBe('no-store')
      expect(mHead.getBody()).toBe('')

      // 500
      const failingHandler = createEventLogHandler({
        readLogs: () => {
          throw new Error('disk boom')
        },
      })
      const m500 = createMockRes()
      failingHandler(createMockReq('GET', EVENT_LOG_PATH), m500.res)
      expect(m500.getStatus()).toBe(500)
      expect(m500.getHeaders()['cache-control']).toBe('no-store')
      expect(JSON.parse(m500.getBody())).toEqual({ error: 'disk boom' })
    })
  })
})
