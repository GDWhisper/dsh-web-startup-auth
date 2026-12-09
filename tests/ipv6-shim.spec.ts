import { describe, expect, it, vi, beforeAll } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { isIPv4, isIPv6 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import z from '@deepseek-ai/schemastery'
import { WebServer } from '@deepseek-ai/dsh-host-webserver'
import {
  canonicalIpv6,
  ensureIpv6BindSupport,
  lanHosts,
  normalizeBindHost,
  supportsTlsConfig,
  widenHostMember,
} from '../src/ipv6-shim.ts'
import * as shim from '../src/ipv6-shim.ts'

vi.mock('node:os', () => ({
  networkInterfaces: vi.fn(() => ({
    eth0: [
      { address: 'fd00::1', family: 'IPv6', internal: false },
      { address: 'fe80::1234%eth0', family: 'IPv6', internal: false },
      { address: '10.0.0.5', family: 'IPv4', internal: false },
    ],
    lo: [{ address: '::1', family: 'IPv6', internal: true }],
  })),
}))

/** A webserver-config-shaped schema independent of the imported package. */
function stockLikeSchema() {
  return z.object({
    host: z.union([z.const('127.0.0.1'), z.const('0.0.0.0')]).required(),
    port: z.natural().max(65535).required(),
    compression: z.union([z.const('none'), z.const('gzip')]).default('none'),
  })
}

/**
 * A schemastery object schema whose `host` member rejects the wildcards with a
 * plain `Error` (the 0.2.1 stock shape) yet is widenable — `widenHostMember`
 * wraps it in a union whose second arm accepts the literals.
 */
function widenableRejectingSchema() {
  return z.object({
    host: z.transform(z.string(), (value) => {
      if (value === '0.0.0.0' || value === '::') throw new Error('wildcard refused')
      if (!isIPv4(value) && !isIPv6(value)) throw new Error('not a literal')
      return value
    }).required(),
  })
}

/** Validate a config the way cordis does at fiber start. */
function validate(schema: unknown, config: Record<string, unknown>) {
  return (schema as { '~standard': { validate: (value: unknown) => { issues?: unknown[]; value: Record<string, unknown> } } })['~standard'].validate(config)
}

beforeAll(() => {
  expect(ensureIpv6BindSupport()).toBe(true)
})

describe('widenHostMember', () => {
  it('accepts IPv4/IPv6 literals while keeping the stock members and other fields', () => {
    const schema = stockLikeSchema()
    expect(widenHostMember(schema)).toBe(true)
    for (const host of ['127.0.0.1', '0.0.0.0', '192.168.1.5', '::', '::1', 'fd00::1']) {
      const result = validate(schema, { host, port: 3000 })
      expect(result.issues, `${host} should validate`).toBeUndefined()
      expect(result.value.host).toBe(host)
    }
    expect(validate(schema, { host: 'example.com', port: 3000 }).issues).toBeDefined()
    expect(validate(schema, { host: '::', port: 'abc' }).issues).toBeDefined()
    // the untouched member keeps its default
    expect(validate(schema, { host: '::', port: 3000 }).value.compression).toBe('none')
  })

  it('rescues a member that rejects wildcards with a plain Error (the 0.2.1 shape)', () => {
    // mirrors the 0.2.1 stock member: concrete literals pass, everything
    // else — wildcards included — throws a plain Error, NOT ValidationError.
    // schemastery's union catches every member error, so the wildcards must
    // fall through to our member.
    const schema = z.object({
      host: z.transform(z.string(), (value) => {
        if (!isIPv4(value) && !isIPv6(value)) {
          throw new Error(`webserver: host ${JSON.stringify(value)} is not a concrete IPv4 or IPv6 address literal`)
        }
        if (value === '0.0.0.0' || value === '::') {
          throw new Error(`webserver: host ${JSON.stringify(value)} is an unspecified (wildcard) address, which is not supported`)
        }
        return value
      }).required(),
      port: z.natural().max(65535).required(),
    })
    expect(widenHostMember(schema)).toBe(true)
    for (const host of ['0.0.0.0', '::', 'fd00::1', '192.168.1.5']) {
      const result = validate(schema, { host, port: 3000 })
      expect(result.issues, `${host} should validate`).toBeUndefined()
      expect(result.value.host).toBe(host)
    }
    expect(validate(schema, { host: 'example.com', port: 3000 }).issues).toBeDefined()
  })

  it('keeps the host member required after widening', () => {
    const schema = stockLikeSchema()
    expect(widenHostMember(schema)).toBe(true)
    // a default-less non-required member would let a host-less config
    // validate and bind all interfaces — the stock member is `.required()`
    const result = validate(schema, { port: 3000 })
    expect(result.issues).toBeDefined()
  })

  it('is idempotent per schema instance', () => {
    const schema = stockLikeSchema()
    expect(widenHostMember(schema)).toBe(true)
    expect(widenHostMember(schema)).toBe(true)
    expect(validate(schema, { host: 'fd00::1', port: 3000 }).issues).toBeUndefined()
  })

  it('leaves unrelated schemas alone and reports failure on a foreign shape', () => {
    expect(widenHostMember({})).toBe(false)
    expect(widenHostMember({ dict: { port: z.natural() } })).toBe(false)
  })
})

describe('ensureIpv6BindSupport', () => {
  // dynamic import after `vi.resetModules()`: exercising the module-state
  // boundary (the install flag is process-wide, tests need a fresh one)
  it('falls back to the imported instance when the profile root is unresolvable', async () => {
    vi.resetModules()
    const fresh = await import('../src/ipv6-shim.ts')
    // dsh 0.2.3 splits the module tree (installation vs profile) and the
    // plugin loads through the profile, so an unusable profile root must fall
    // back to the imported instance rather than reporting failure. Reporting
    // false here is what made `--host 0.0.0.0` abort at boot on 0.2.3-alpha.4.
    expect(fresh.ensureIpv6BindSupport('file:///nonexistent-profile-root/')).toBe(true)
  })

  // dynamic import for the same reason: a fresh install flag so the
  // first-attempt semantics are observable
  it('widens the imported instance when no boot base is given', async () => {
    vi.resetModules()
    const fresh = await import('../src/ipv6-shim.ts')
    expect(fresh.ensureIpv6BindSupport()).toBe(true)
    expect(validate(WebServer.Config, { host: '::', port: 3000 }).issues).toBeUndefined()
    expect(validate(WebServer.Config, { host: 'example.com', port: 3000 }).issues).toBeDefined()
    // widening must not drop the stock member's `required`
    expect(validate(WebServer.Config, { port: 3000 }).issues).toBeDefined()
  })

  it('is process-idempotent after the first success', () => {
    expect(ensureIpv6BindSupport()).toBe(true)
    expect(ensureIpv6BindSupport('file:///nonexistent-profile-root/')).toBe(true)
  })

  /**
   * dsh can split the module tree so the copy that widens first is NOT the one
   * the `webserver` row validates against. Stopping at the first success (the
   * natural `.some()`) left the profile copy stock and `--host 0.0.0.0` was
   * still rejected at boot — observed live on 0.2.2-rc.5 after the installation
   * copy had already widened successfully.
   */
  it('widens EVERY candidate, not just the first one that succeeds', async () => {
    vi.resetModules()
    const fresh = await import('../src/ipv6-shim.ts')
    // Two candidates whose host members still REJECT the wildcard, so the
    // fixture cannot pass merely because the stock shape was already lenient.
    // `stockLikeSchema` is unusable here for exactly that reason.
    const first = widenableRejectingSchema()
    const second = widenableRejectingSchema()
    fresh.__setWebServerCandidatesForTests([{ Config: first }, { Config: second }])
    try {
      expect(fresh.ensureIpv6BindSupport()).toBe(true)
      // Both must have been widened: the copy the `webserver` row validates is
      // not necessarily the first one, so an early break leaves it stock and
      // `--host 0.0.0.0` still aborts at boot (live 0.2.2-rc.5 failure).
      expect(validate(first, { host: '0.0.0.0' }).issues, 'first widened').toBeUndefined()
      expect(validate(second, { host: '0.0.0.0' }).issues, 'second widened too').toBeUndefined()
    } finally {
      fresh.__setWebServerCandidatesForTests(undefined)
    }
  })
})

describe('supportsTlsConfig', () => {
  // The imported package IS the 0.2.1 line once the dependencies are bumped,
  // so the no-baseUrl arm reports true. The pre-0.2.1 shape is pinned through
  // an explicit incapable fixture instead of through the installed version —
  // the baseline must not silently decide what this test asserts.
  it('reports true for the installed webserver, which is the 0.2.1 line', () => {
    expect(supportsTlsConfig()).toBe(true)
  })

  it('reports false only when NO reachable instance declares a tls member', async () => {
    // A genuinely incapable harness: every candidate lacks `tls`. With the
    // real tree this arm is unreachable (the installed line always declares
    // it), so the candidate set is injected away rather than weakening the
    // assertion.
    vi.resetModules()
    const fresh = await import('../src/ipv6-shim.ts')
    fresh.__setWebServerCandidatesForTests([{ Config: { dict: { host: {} } } }])
    expect(fresh.supportsTlsConfig()).toBe(false)
    fresh.__setWebServerCandidatesForTests(undefined)
  })

  it('reports true when the boot-path webserver declares a tls member', () => {
    const root = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'dsh-boot-webserver-'))
    try {
      const pkg = join(root, 'node_modules', '@deepseek-ai', 'dsh-host-webserver')
      mkdirSync(pkg, { recursive: true })
      writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-host-webserver', version: '0.0.0', main: 'index.js' }))
      writeFileSync(join(pkg, 'index.js'), 'module.exports = { WebServer: { Config: { dict: { host: {}, tls: {} } } } }\n')
      expect(supportsTlsConfig(pathToFileURL(`${root}/`).href)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('canonicalIpv6', () => {
  it('returns the WHATWG-canonical bare literal', () => {
    expect(canonicalIpv6('fd00:0:0:0:0:0:0:1')).toBe('fd00::1')
    expect(canonicalIpv6('FD00::1')).toBe('fd00::1')
    expect(canonicalIpv6('[::1]')).toBe('::1')
    expect(canonicalIpv6('0:0:0:0:0:0:0:0')).toBe('::')
  })

  it('refuses what the WHATWG parser refuses (zones, DNS names, garbage)', () => {
    expect(canonicalIpv6('fe80::1%eth0')).toBeUndefined()
    expect(canonicalIpv6('example.com')).toBeUndefined()
    expect(canonicalIpv6('::g')).toBeUndefined()
    expect(canonicalIpv6('')).toBeUndefined()
  })
})

describe('normalizeBindHost', () => {
  it('passes the stock literals through', () => {
    expect(normalizeBindHost('127.0.0.1')).toBe('127.0.0.1')
    expect(normalizeBindHost('0.0.0.0')).toBe('0.0.0.0')
  })

  it('accepts concrete IPv4 literals', () => {
    expect(normalizeBindHost('192.168.1.5')).toBe('192.168.1.5')
    expect(normalizeBindHost('10.0.0.1')).toBe('10.0.0.1')
  })

  it('accepts IPv6 literals, strips the URL bracket form, and canonicalizes', () => {
    expect(normalizeBindHost('::')).toBe('::')
    expect(normalizeBindHost('::1')).toBe('::1')
    expect(normalizeBindHost('[::1]')).toBe('::1')
    expect(normalizeBindHost('fd00::1')).toBe('fd00::1')
    // canonical spelling is load-bearing: the fence's load-time entry assert
    // and wildcard-bind detection (`::`) both compare canonical forms
    expect(normalizeBindHost('FD00::1')).toBe('fd00::1')
    expect(normalizeBindHost('fd00:0:0:0:0:0:0:1')).toBe('fd00::1')
    expect(normalizeBindHost('0:0:0:0:0:0:0:0')).toBe('::')
  })

  it('rejects DNS names, malformed literals, and zone suffixes', () => {
    for (const value of ['example.com', 'localhost', '::g', '12345::', 'fd00::1::2', '0.0.0.256', '999.1.1.1', '', 'fe80::1%eth0']) {
      expect(() => normalizeBindHost(value), value).toThrow('IPv6')
    }
  })

  it('rejects IPv4-mapped literals (their clients arrive under a plain IPv4 Host)', () => {
    for (const value of ['::ffff:1.2.3.4', '::ffff:c0a8:101', '[::ffff:192.168.1.5]']) {
      expect(() => normalizeBindHost(value), value).toThrow('IPv4-mapped')
    }
  })
})

/** The fence's load-time entry rule: survive WHATWG parsing unchanged (case aside). */
function expectFenceCanonical(entries: string[]) {
  for (const entry of entries) {
    expect(new URL(`http://${entry}`).hostname, entry).toBe(entry.toLowerCase())
  }
}

describe('lanHosts', () => {
  it('returns nothing for loopback, undefined, and non-literals, whatever the interfaces', () => {
    expect(lanHosts(undefined)).toEqual([])
    expect(lanHosts('127.0.0.1')).toEqual([])
    expect(lanHosts('example.com')).toEqual([])
    expect(lanHosts('::g')).toEqual([])
  })

  it('derives the IPv4 interface list for the IPv4 wildcard bind', () => {
    // mirrors the deleted 0.2.0-line resolveLanTrust: IPv4 non-internal only
    expect(lanHosts('0.0.0.0')).toEqual(['10.0.0.5'])
    expectFenceCanonical(lanHosts('0.0.0.0'))
  })

  it('trusts exactly the bound address for a concrete IPv4 bind', () => {
    expect(lanHosts('192.168.1.5')).toEqual(['192.168.1.5'])
    expectFenceCanonical([...lanHosts('192.168.1.5'), ...lanHosts('10.0.0.5')])
  })

  it('trusts both interface families on the dual-stack wildcard bind', () => {
    const hosts = lanHosts('::')
    expect(hosts).toEqual(['[fd00::1]', '[fe80::1234]', '10.0.0.5'])
    expectFenceCanonical(hosts)
  })

  it('treats the expanded spelling of the wildcard as the wildcard', () => {
    expect(lanHosts('0:0:0:0:0:0:0:0')).toEqual(lanHosts('::'))
    expect(lanHosts('[0:0:0:0:0:0:0:0]')).toEqual(lanHosts('::'))
  })

  it('trusts exactly the bound address for a specific IPv6 bind, canonically', () => {
    expect(lanHosts('fd00::5')).toEqual(['[fd00::5]'])
    expect(lanHosts('::1')).toEqual(['[::1]'])
    // non-canonical spellings must come out canonical: a verbatim-bracketed
    // entry makes the connection row throw at activation
    expect(lanHosts('fd00:0:0:0:0:0:0:1')).toEqual(['[fd00::1]'])
    expect(lanHosts('FD00::5')).toEqual(['[fd00::5]'])
    // zone suffixes are stripped like on interface addresses
    expect(lanHosts('fe80::1%eth0')).toEqual(['[fe80::1]'])
    expectFenceCanonical([...lanHosts('fd00:0:0:0:0:0:0:1'), ...lanHosts('fe80::1%eth0')])
  })

  it('never propagates an interface-enumeration failure into the fence config', () => {
    vi.mocked(networkInterfaces).mockImplementationOnce(() => {
      throw new Error('enumeration boom')
    })
    expect(lanHosts('::')).toEqual([])
    vi.mocked(networkInterfaces).mockImplementationOnce(() => {
      throw new Error('enumeration boom')
    })
    expect(lanHosts('0.0.0.0')).toEqual([])
  })
})
