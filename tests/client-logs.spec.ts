import { describe, expect, it } from 'vitest'
import {
  EVENT_LOG_API_PATH,
  EVENT_LOG_PAGE_SIZE,
  LEVEL_LABELS,
  LEVEL_OPTIONS,
  LogsClient,
  LogsRequestError,
  MAX_EVENT_LOG_OFFSET,
  META_KEY_LABELS,
  SOURCE_LABELS,
  SOURCE_OPTIONS,
  TIME_RANGE_OPTIONS,
  buildLogsQueryUrl,
  formatLogTime,
  formatMetaEntries,
  formatRetentionHint,
  getEventLogEntrySignature,
  resolveTimeRange,
} from '../src/client/logs-store.ts'

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

function fetchFrom(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
  calls: Array<{ url: string; init?: RequestInit }> = [],
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    return handler(url, init)
  }) as typeof fetch
}

describe('logs-store constants', () => {
  it('exposes the expected filter options and labels', () => {
    expect(EVENT_LOG_API_PATH).toBe('/api/remote/logs')
    expect(EVENT_LOG_PAGE_SIZE).toBe(100)
    expect(MAX_EVENT_LOG_OFFSET).toBe(5000)
    expect(META_KEY_LABELS.logFile).toBe('日志')
    expect(LEVEL_OPTIONS.map((o) => o.value)).toEqual(['all', 'info', 'warn', 'error'])
    expect(SOURCE_OPTIONS.map((o) => o.value)).toEqual(['all', 'auth', 'policy', 'service', 'update', 'rotation'])
    expect(TIME_RANGE_OPTIONS.map((o) => o.value)).toEqual(['all', '1h', '24h', '7d', '30d', 'custom'])
    expect(LEVEL_LABELS.warn).toBe('警告')
    expect(SOURCE_LABELS.rotation).toBe('轮转')
  })
})

describe('resolveTimeRange', () => {
  const fixedNow = Date.UTC(2026, 11, 25, 12, 0, 0)

  it('returns empty bounds for all preset', () => {
    expect(resolveTimeRange('all', '', '', fixedNow)).toEqual({ ok: true })
  })

  it('computes relative sinceMs for preset windows', () => {
    expect(resolveTimeRange('1h', '', '', fixedNow)).toEqual({
      ok: true,
      sinceMs: fixedNow - 60 * 60 * 1000,
    })
    expect(resolveTimeRange('24h', '', '', fixedNow)).toEqual({
      ok: true,
      sinceMs: fixedNow - 24 * 60 * 60 * 1000,
    })
    expect(resolveTimeRange('7d', '', '', fixedNow)).toEqual({
      ok: true,
      sinceMs: fixedNow - 7 * 24 * 60 * 60 * 1000,
    })
    expect(resolveTimeRange('30d', '', '', fixedNow)).toEqual({
      ok: true,
      sinceMs: fixedNow - 30 * 24 * 60 * 60 * 1000,
    })
  })

  it('parses custom datetime-local strings as local time', () => {
    const start = '2026-12-25T08:30'
    const end = '2026-12-25T10:45'
    expect(resolveTimeRange('custom', start, end)).toEqual({
      ok: true,
      sinceMs: new Date(start).getTime(),
      untilMs: new Date(end).getTime(),
    })
  })

  it('rejects custom range when start is after end', () => {
    const result = resolveTimeRange('custom', '2026-12-26T00:00', '2026-12-25T00:00')
    expect(result).toEqual({ ok: false, error: '开始时间不能晚于结束时间' })
  })

  it('rejects invalid custom datetime strings', () => {
    expect(resolveTimeRange('custom', 'not-a-date', '')).toEqual({ ok: false, error: '开始时间格式无效' })
    expect(resolveTimeRange('custom', '', 'bad-end')).toEqual({ ok: false, error: '结束时间格式无效' })
  })
})

describe('buildLogsQueryUrl', () => {
  it('omits all and empty parameters', () => {
    expect(buildLogsQueryUrl({})).toBe('/api/remote/logs')
    expect(buildLogsQueryUrl({ level: 'all', source: 'all', since: '', until: '  ' })).toBe('/api/remote/logs')
  })

  it('encodes single filters, array filters, bounds, limit, and offset', () => {
    const url = buildLogsQueryUrl({
      level: ['warn', 'error'],
      source: 'auth',
      since: 1700000000000,
      until: '2026-12-25T12:00:00Z',
      limit: 50,
      offset: 100,
    })
    const parsed = new URL(url, 'http://localhost')
    expect(parsed.pathname).toBe('/api/remote/logs')
    expect(parsed.searchParams.get('level')).toBe('warn,error')
    expect(parsed.searchParams.get('source')).toBe('auth')
    expect(parsed.searchParams.get('since')).toBe('1700000000000')
    expect(parsed.searchParams.get('until')).toBe('2026-12-25T12:00:00Z')
    expect(parsed.searchParams.get('limit')).toBe('50')
    expect(parsed.searchParams.get('offset')).toBe('100')
  })
})

describe('formatLogTime', () => {
  it('formats valid ISO timestamps as local MM-DD HH:mm:ss', () => {
    const iso = '2026-12-25T09:05:07.000Z'
    const d = new Date(iso)
    const expected = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} `
      + `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
    expect(formatLogTime(iso)).toBe(expected)
  })

  it('returns invalid timestamp strings unchanged', () => {
    expect(formatLogTime('invalid-timestamp')).toBe('invalid-timestamp')
  })
})

describe('formatMetaEntries', () => {
  it('maps known keys, formats booleans and previousSize, and keeps unknown keys', () => {
    const entries = formatMetaEntries({
      ip: '127.0.0.1',
      enabled: true,
      tls: false,
      previousSize: 2048,
      customFlag: 'ok',
    })
    expect(entries).toEqual([
      { key: 'ip', label: 'IP', value: '127.0.0.1' },
      { key: 'enabled', label: '状态', value: '是' },
      { key: 'tls', label: 'TLS', value: '否' },
      { key: 'previousSize', label: '原大小', value: '2 KB' },
      { key: 'customFlag', label: 'customFlag', value: 'ok' },
    ])
  })

  it('formats small and megabyte previousSize values cleanly', () => {
    expect(formatMetaEntries({ previousSize: 512 })).toEqual([
      { key: 'previousSize', label: '原大小', value: '512 bytes' },
    ])
    expect(formatMetaEntries({ previousSize: 2 * 1024 * 1024 })).toEqual([
      { key: 'previousSize', label: '原大小', value: '2 MB' },
    ])
  })

  it('returns an empty list when meta is absent', () => {
    expect(formatMetaEntries(undefined)).toEqual([])
  })

  it('localizes known meta keys in English without touching prototype keys', () => {
    const entries = formatMetaEntries({
      ip: '127.0.0.1',
      tls: true,
      reason: 'expired',
      constructor: 'raw',
    }, 'en')
    expect(entries).toEqual([
      { key: 'ip', label: 'IP', value: '127.0.0.1' },
      { key: 'tls', label: 'TLS', value: 'Yes' },
      { key: 'reason', label: 'Reason', value: 'expired' },
      { key: 'constructor', label: 'constructor', value: 'raw' },
    ])
  })
})

describe('getEventLogEntrySignature', () => {
  it('distinguishes same-millisecond entries with different meta', () => {
    const base = {
      ts: '2026-12-25T10:00:00.000Z',
      level: 'info' as const,
      source: 'auth' as const,
      event: 'login_success',
      message: '管理员登录成功',
    }
    const sigA = getEventLogEntrySignature({ ...base, meta: { ip: '127.0.0.1' } })
    const sigB = getEventLogEntrySignature({ ...base, meta: { ip: '192.168.1.2' } })
    expect(sigA).not.toBe(sigB)
  })

  it('produces identical signatures regardless of meta key order', () => {
    const base = {
      ts: '2026-12-25T10:00:00.000Z',
      level: 'info' as const,
      source: 'auth' as const,
      event: 'login_success',
      message: '管理员登录成功',
    }
    const sigA = getEventLogEntrySignature({ ...base, meta: { ip: '127.0.0.1', username: 'admin' } })
    const sigB = getEventLogEntrySignature({ ...base, meta: { username: 'admin', ip: '127.0.0.1' } })
    expect(sigA).toBe(sigB)
  })
})

describe('formatRetentionHint', () => {
  it('formats retention limits in MiB/KiB/B', () => {
    expect(formatRetentionHint({ maxFileBytes: 2 * 1024 * 1024, maxBackups: 2 })).toBe('单文件 2 MiB，保留 2 份备份')
    expect(formatRetentionHint({ maxFileBytes: 512 * 1024, maxBackups: 3 })).toBe('单文件 512 KiB，保留 3 份备份')
    expect(formatRetentionHint(undefined)).toBe('')
    expect(formatRetentionHint({ maxFileBytes: 0, maxBackups: 2 })).toBe('')
  })
})

describe('LogsClient', () => {
  it('fetches logs, appends query params, and forwards AbortSignal', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const controller = new AbortController()
    const payload = {
      items: [
        {
          ts: '2026-12-25T10:00:00.000Z',
          level: 'info',
          source: 'auth',
          event: 'login_success',
          message: '管理员登录成功',
          meta: { ip: '127.0.0.1', username: 'admin' },
        },
        {
          ts: 'bad-entry-missing-fields',
        },
      ],
      hasMore: true,
      filePath: '/home/user/.dsh/web-events.log',
      retention: { maxFileBytes: 2 * 1024 * 1024, maxBackups: 2 },
    }
    const client = new LogsClient({ fetchImpl: fetchFrom(() => jsonResponse(payload), calls) })

    const result = await client.fetchLogs({ level: 'info', source: 'auth', limit: 20, offset: 40 }, controller.signal)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('/api/remote/logs?level=info&source=auth&limit=20&offset=40')
    expect(calls[0].init?.credentials).toBe('same-origin')
    expect(calls[0].init?.cache).toBe('no-store')
    expect(calls[0].init?.signal).toBe(controller.signal)
    expect(result.items).toHaveLength(1)
    expect(result.items[0].message).toBe('管理员登录成功')
    expect(result.hasMore).toBe(true)
    expect(result.retention.maxBackups).toBe(2)
  })

  it('extracts JSON error messages and preserves HTTP status on non-2xx responses', async () => {
    const client = new LogsClient({
      fetchImpl: fetchFrom(() => jsonResponse({ error: 'unauthorized' }, 401)),
    })
    await expect(client.fetchLogs()).rejects.toSatisfy((error: unknown) => {
      return error instanceof LogsRequestError && error.status === 401 && error.message === 'unauthorized'
    })
  })

  it('falls back to HTTP status when non-2xx body is not JSON', async () => {
    const client = new LogsClient({
      fetchImpl: fetchFrom(() => ({
        ok: false,
        status: 502,
        json: async () => { throw new SyntaxError('bad json') },
      } as unknown as Response)),
    })
    await expect(client.fetchLogs()).rejects.toSatisfy((error: unknown) => {
      return error instanceof LogsRequestError && error.status === 502 && error.message === 'HTTP 502'
    })
  })

  it('throws on invalid response shape', async () => {
    const client = new LogsClient({
      fetchImpl: fetchFrom(() => jsonResponse({ nope: true }, 200)),
    })
    await expect(client.fetchLogs()).rejects.toSatisfy((error: unknown) => {
      return error instanceof LogsRequestError && error.status === 200 && error.message === '响应格式无效'
    })
  })
})
