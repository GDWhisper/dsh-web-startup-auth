/**
 * Bind-host support beyond the stock value domain: the wildcard binds
 * (`0.0.0.0`, `::`) and any concrete IPv4/IPv6 literal as `--host`.
 *
 * Upstream `@deepseek-ai/dsh-host-webserver` moved through two `Config.host`
 * shapes this module widens in place:
 *
 * - 0.2.0 line: `z.union([z.const('127.0.0.1'), z.const('0.0.0.0')])` —
 *   widening adds IPv6 literals and (matching the 0.2.1 CLI value domain)
 *   concrete IPv4 literals.
 * - 0.2.1 line: `z.transform(z.string(), …)` accepting exactly one concrete
 *   IPv4/IPv6 literal while deliberately rejecting wildcards ("binding every
 *   interface would expose remote code execution to the network") — widening
 *   restores the wildcard binds. Pairing a wildcard bind with this bundle's
 *   auth wall is the bundle's whole purpose, so the upstream rejection stays
 *   the stock default while the auth wall covers the exposure here.
 *
 * Why the union rescues a plain-`Error` rejecter: schemastery's `union`
 * catches every error a member throws (`catch (error) { messages.push(error) }`
 * in its `union` extension), so `z.union([stockMember, ourMember])` hands a
 * wildcard to our member even though the 0.2.1 transform throws a plain
 * `Error`, not `z.ValidationError`. Pinned by a test; if a future
 * schemastery copy narrows that catch, wildcard boots fail loudly (E2E).
 *
 * This is the only supported surgery: the schema object is shared by every
 * holder (the Service class static, any cordis runtime snapshot) and its
 * `dict` is a plain writable object, so replacing the single `host` member
 * keeps every other field (port, compression, tls, …) validating exactly as
 * declared. `~standard` cannot be wrapped: it is a getter on
 * `Schema.prototype`, and per-access fresh, so instance-level replacement is
 * impossible.
 *
 * **Which instance matters** (learned the hard way, see
 * `docs/agent/ipv6-bind.md`): the `webserver` row resolves the package from
 * the *profile root*, while this plugin — installed as a `link:` into the
 * profile — imports it from the *plugin repo's* node_modules. Those are two
 * module instances with two `WebServer` classes; widening the imported one
 * changes nothing at boot (validation failed with the stock union while unit
 * tests, which see the imported instance, passed). {@link bootWebServer}
 * therefore resolves the package from the profile root (the boot path's own
 * resolution) and both the widen and the `tls` capability probe
 * ({@link supportsTlsConfig}) target THAT instance, falling back to the
 * imported one only when no base URL is given (unit tests).
 *
 * The widening is opportunistic: if a future harness reshapes the schema or
 * the boot instance cannot be reached, {@link ensureIpv6BindSupport} returns
 * false and the startup plugin rejects every extended `--host` value with a
 * human message instead of letting a confusing schema error reach the user —
 * stock-host users are never affected by a failed detection.
 */

import { isIPv4, isIPv6 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { createRequire } from 'node:module'
import z from '@deepseek-ai/schemastery'
import { WebServer } from '@deepseek-ai/dsh-host-webserver'

/** Package whose webserver schema the boot path validates against. */
const WEBSERVER_PACKAGE = '@deepseek-ai/dsh-host-webserver'

/** Schema library whose instance must match the one that built the schema. */
const SCHEMASTERY_PACKAGE = '@deepseek-ai/schemastery'

/** A webserver instance paired with the schemastery module of its own tree. */
interface BootCandidate {
  webServer: LooseWebServer
  library: LooseLibrary
}

/** Marks a `host` schema member as already widened (idempotency per schema). */
const WIDENED = Symbol('ipv6-widened-host')

/** Install outcome; `true` is sticky (success). Failures retry on the next call. */
let ipv6Supported = false

/**
 * Test-only override of the whole candidate set. Production leaves it
 * `undefined` and {@link bootWebServers} resolves the real instances; tests use
 * it to describe a harness where **no** reachable instance is capable, which
 * the real tree cannot express (the installed line always declares `tls` and
 * accepts the extended hosts).
 */
let candidatesOverride: LooseWebServer[] | undefined

/** Minimal structural view of a schemastery object schema. */
interface LooseObjectSchema {
  dict?: Record<string, unknown>
}

/**
 * The schemastery module surface this file needs. Typed off the imported
 * library (`typeof z`) so upstream signature changes surface at compile time;
 * a split module tree can supply a *different* copy at runtime, which is
 * exactly what the type cannot express — hence the structural re-declaration.
 */
type LooseLibrary = typeof z

/** Minimal structural view of the webserver module's main export. */
interface LooseWebServer {
  Config?: LooseObjectSchema
}

/** A schemastery schema: a callable object carrying `dict`, `meta`, …. */
type LooseSchema = ((value: unknown) => unknown) & Record<string, unknown>

/**
 * Whether a schema member already carries the IPv6 widening.
 * @param value - candidate schema member.
 */
function isWidenedMember(value: unknown): boolean {
  if (typeof value !== 'function') return false
  return Reflect.get(value, WIDENED) === true
}

/**
 * Replace the `host` member of a schemastery object schema with a union that
 * also accepts IPv4/IPv6 literals — including the wildcards the 0.2.1 stock
 * member rejects. All other members — and every other consumer of the schema
 * — are untouched. Idempotent per schema instance.
 *
 * `library` must be the schemastery instance the schema itself was built with.
 * dsh 0.2.3 ships one schemastery line to the installation tree and another to
 * the profile tree (`3.20.0-alpha.3` vs `3.19.0` in the probe), so a union
 * built from the wrong instance produces a schema object the boot validation
 * silently does not treat as its own: the widen "succeeds", the marker lands,
 * and `--host 0.0.0.0` is still rejected at boot. Passing the co-located
 * library is what makes the widening actually take effect.
 * @param schema - the object schema to widen, in place.
 * @param library - schemastery module the schema was built with.
 * @returns whether the schema now accepts the extended host domain.
 */
export function widenHostMember(schema: LooseObjectSchema, library: LooseLibrary = z): boolean {
  const dict = schema.dict
  const host = dict?.host
  if (isWidenedMember(host)) return true
  if (
    dict === undefined ||
    typeof host !== 'function' ||
    // Runtime-required even though the type says otherwise: a split module
    // tree can hand us a copy that lacks members the compiled types promise.
    typeof library.union !== 'function' ||
    typeof library.transform !== 'function' ||
    typeof library.string !== 'function' ||
    typeof library.ValidationError !== 'function'
  ) {
    return false
  }
  try {
    const widened = library.union([
      host as unknown as LooseSchema,
      // Loose on purpose: `isIPv6` also admits zone and mapped spellings.
      // The CLI (`normalizeBindHost`) is the value gate, and boot validation
      // only ever sees CLI-normalized values.
      library.transform(library.string(), (value, options) => {
        if (!isIPv4(value) && !isIPv6(value)) throw new library.ValidationError('expected an IPv4 or IPv6 literal', options)
        return value
      }),
    ]) as unknown as LooseSchema
    // Carry the member's own meta onto the new union — above all `required`:
    // a fresh union's meta is empty, and a default-less non-required member
    // lets a host-less config validate (the object resolver then drops the
    // key, and listen(port, undefined) binds ALL interfaces). The stock host
    // member is `.required()` on both eras, so the widened one must stay
    // required.
    const meta = Reflect.get(host, 'meta')
    Reflect.set(widened, 'meta', meta !== null && typeof meta === 'object' ? { ...meta } : {})
    Reflect.set(widened, WIDENED, true)
    dict.host = widened
    return true
  } catch {
    return false
  }
}

/**
 * The webserver module instances the boot path might validate configs against.
 *
 * There are two candidate module trees, and which one boot actually uses
 * depends on the harness line:
 *
 * - **0.2.0–0.2.2**: the profile root's copy. The `webserver` row resolves from
 *   there, and that copy is itself loadable (a full dependency set).
 * - **0.2.3+**: the *installation* (CLI) copy. `createRuntimeResolution` hands
 *   the loader a two-scope table (installation + profile), and the profile
 *   scope only holds the packages a bundle's own imports name — the profile's
 *   `dsh-host-webserver` copy cannot even be `require`d there (its
 *   `@deepseek-ai/cordis` peer is not installed in the profile), so it raises
 *   ERR_MODULE_NOT_FOUND. Verified live on 0.2.3-alpha.4: the wildcard
 *   rejection stack frame pointed at the CLI copy while the profile copy was
 *   unloadable.
 *
 * Widening only the profile copy therefore does nothing on 0.2.3 (observed:
 * `--host 0.0.0.0` still aborted at boot). The fix is to resolve from **both
 * bases**, keep only copies that actually load, and widen every one of them —
 * the set of loadable copies is exactly the set boot can be validating
 * against.
 * @param baseUrl - the cordis context's base URL (profile root at boot).
 * @returns the loadable instances found.
 */
function bootWebServers(baseUrl: string | undefined, installAnchor?: string): BootCandidate[] {
  if (candidatesOverride !== undefined) return candidatesOverride.map((webServer) => ({ webServer, library: z }))
  const found: BootCandidate[] = []
  const push = (webServer: LooseWebServer | undefined, library: LooseLibrary): void => {
    if (webServer === undefined || found.some((entry) => entry.webServer === webServer)) return
    found.push({ webServer, library })
  }
  /**
   * Resolve the webserver (and its co-located schemastery) from one base.
   *
   * The library must come from the SAME tree as the schema: dsh can ship one
   * schemastery line to the installation tree and another to the profile
   * (observed on 0.2.3-alpha.4: `3.20.0-alpha.3` vs `3.19.0`), and a union
   * built by the wrong copy yields a schema member the boot validation does
   * not treat as its own — the widen reports success while `--host 0.0.0.0`
   * is still rejected.
   * @param require - resolver anchored at the base being probed.
   */
  const pushFrom = (require: NodeRequire): void => {
    const entry = require.resolve(WEBSERVER_PACKAGE)
    const loaded = require(entry) as { WebServer?: LooseWebServer }
    let library: LooseLibrary = z
    try {
      const zLoaded = require(require.resolve(SCHEMASTERY_PACKAGE)) as
        LooseLibrary & { default?: LooseLibrary }
      // An installation copy may be CJS with a `default` wrapper.
      library = (zLoaded.default ?? zLoaded) as LooseLibrary
    } catch {
      // No co-located schemastery: the imported one is the best available.
    }
    push(loaded?.WebServer, library)
  }
  // Which tree the `webserver` row validates against is NOT stable across
  // lines, so probe every reachable one instead of guessing:
  //  - 0.2.0–0.2.2 boot validates the PROFILE copy (live rc.5 failure trace
  //    pointed inside `profiles/web/node_modules/…`),
  //  - 0.2.3+ boot validates the INSTALLATION copy (live alpha.4 trace pointed
  //    inside the CLI's own tree), while the profile's copies are pinned to
  //    the profile's dependency line and can belong to the older harness.
  // Widening all of them is what makes one artifact correct on both eras; each
  // probe is independent so an unloadable copy cannot mask a good one.
  if (installAnchor !== undefined) {
    try {
      pushFrom(createRequire(installAnchor))
    } catch {
      // Anchor unusable: the remaining bases still get their chance.
    }
  }
  if (baseUrl !== undefined) {
    try {
      pushFrom(createRequire(new URL('node_modules/.host-schema.cjs', baseUrl)))
    } catch {
      // Profile-root copy unresolvable or unloadable.
    }
  }
  // The imported instance covers every unit-test path and any era where the
  // plugin's own resolution already lands on the boot instance.
  push(WebServer, z)
  return found
}

/**
 * Replace the candidate set for tests only. Pass an empty array (or an
 * incapable instance) to describe a harness where nothing can widen.
 * @param candidates - replacement set, or `undefined` to restore the real one.
 * @internal
 */
export function __setWebServerCandidatesForTests(candidates: LooseWebServer[] | undefined): void {
  candidatesOverride = candidates
  ipv6Supported = false
}

/**
 * Widen the boot-path webserver's `host` schema to accept wildcards and
 * IPv4/IPv6 literals. Safe to call repeatedly; never throws. Success is
 * remembered; a failure is not latched, so a later call (with a usable base
 * URL) can still widen.
 * @param baseUrl - the cordis context's base URL; omit in unit tests.
 * @param installAnchor - launcher-provided installation `package.json` path.
 * @returns whether an extended `--host` value will validate at boot.
 */
export function ensureIpv6BindSupport(baseUrl?: string, installAnchor?: string): boolean {
  if (ipv6Supported) return true
  // Every candidate is attempted: `.some()` would short-circuit after the
  // first success, and on a split module tree the copy that widens first is
  // often NOT the one boot validates (live rc.5: the installation copy
  // widened, the profile copy — the one the row validates — stayed stock).
  let widened = false
  for (const { webServer, library } of bootWebServers(baseUrl, installAnchor)) {
    if (webServer.Config !== undefined && widenHostMember(webServer.Config, library)) widened = true
  }
  if (widened) ipv6Supported = true
  return widened
}

/**
 * Whether the boot-path webserver supports the 0.2.1-line TLS listener
 * config. TLS and `--public-url` shipped in the same upstream line, so this
 * one probe gates both: on an older harness the flags would otherwise be
 * accepted and silently ignored — a TLS flag under a plain-HTTP listener is
 * a security surprise, not a cosmetic one.
 * @param baseUrl - the cordis context's base URL; omit in unit tests.
 * @param installAnchor - launcher-provided installation `package.json` path.
 * @returns whether the boot-path `Config` declares a `tls` member.
 */
export function supportsTlsConfig(baseUrl?: string, installAnchor?: string): boolean {
  // Any instance declaring `tls` is enough: the flag only needs one listener
  // config that accepts it, and a split instance tree (0.2.3+) makes "the"
  // boot copy ambiguous for the same reason as the host widen above.
  return bootWebServers(baseUrl, installAnchor).some(({ webServer }) => {
    const dict = webServer.Config?.dict
    return dict !== undefined && 'tls' in dict
  })
}

/**
 * Canonical bare IPv6 literal for `value` (WHATWG IPv6 normalization —
 * lowercase, longest-run compression), or `undefined` when the value is not
 * an IPv6 literal the WHATWG parser accepts.
 *
 * Canonicalization is load-bearing, not cosmetic: the trust fence validates
 * every `trustedHosts` entry at load (`assertTrustedAuthority` in
 * `dsh-client-connection` — each entry must survive WHATWG parsing
 * unchanged, case aside) and compares both sides through WHATWG
 * normalization. A verbatim-bracketed non-canonical spelling
 * (`[fd00:0:0:0:0:0:0:1]`, `[::ffff:1.2.3.4]`) makes the `connection` row
 * THROW at activation — the whole tree dies — instead of merely not
 * matching. Zone suffixes (`%eth0`) are rejected here: `isIPv6` accepts
 * them but WHATWG parsing throws on them.
 * @param value - candidate IPv6 literal, bare or bracketed.
 * @returns the canonical bare literal (no brackets), or `undefined`.
 */
export function canonicalIpv6(value: string): string | undefined {
  const literal = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value
  if (!isIPv6(literal)) return undefined
  try {
    return new URL(`http://[${literal}]`).hostname.slice(1, -1)
  } catch {
    return undefined
  }
}

/**
 * Whether a canonical IPv6 literal is IPv4-mapped (`::ffff:a.b.c.d`,
 * `::ffff:c0a8:101`, …). Node binds such a literal as AF_INET on the mapped
 * IPv4 address, so clients arrive with a plain IPv4 `Host` that a bracketed
 * mapped-form fence entry can never match — the CLI refuses these instead.
 * @param canonical - a canonical bare IPv6 literal.
 */
function isIpv4Mapped(canonical: string): boolean {
  return canonical.startsWith('::ffff:')
}

/**
 * Normalize and validate a `--host` value.
 *
 * Accepted: the two stock wildcard/loopback IPv4 literals (`127.0.0.1`,
 * `0.0.0.0`), any concrete IPv4 literal, and any IPv6 literal the WHATWG
 * parser accepts, bracketed or bare — IPv6 returned in canonical spelling
 * (so `fd00:0:0:0:0:0:0:1` becomes `fd00::1` and `0:0:0:0:0:0:0:0` becomes
 * `::`, keeping the wildcard-bind and fence-entry invariants exact).
 * Rejected: DNS names (both stock eras bind IP literals only), zone
 * suffixes, and IPv4-mapped literals (see {@link canonicalIpv6} — a mapped
 * bind serves IPv4 peers under a plain IPv4 `Host`, which no bracketed
 * entry can match).
 * @param value - the raw `--host` argument.
 * @returns the bare canonical host the webserver should bind.
 * @throws when the value is not a supported binding host.
 */
export function normalizeBindHost(value: string): string {
  const host = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value
  if (host === '127.0.0.1' || host === '0.0.0.0') return host
  if (isIPv4(host)) return host
  const canonical = canonicalIpv6(host)
  if (canonical !== undefined && !isIpv4Mapped(canonical)) return canonical
  if (canonical !== undefined) {
    throw new Error(
      `--host 不支持 IPv4-mapped IPv6 地址（如 ::ffff:192.168.1.5）：它按 IPv4 绑定，客户端的 Host 是 IPv4 形式、围栏条目对不上；请改用等价的 IPv4 字面量（如 192.168.1.5），收到 ${JSON.stringify(value)}`,
    )
  }
  throw new Error(
    `--host 必须是 IP 字面量：127.0.0.1、0.0.0.0、具体 IPv4 地址（如 192.168.1.5）或不带 zone 的 IPv6 地址（如 :: 或 ::1），收到 ${JSON.stringify(value)}`,
  )
}

/**
 * Fence authorities the stock trust derivation cannot produce for
 * `bindHost`. `startup.ts` concatenates this into the provided
 * `webStartup.trustedHosts`, which the `connection` row consumes through
 * the official `!!js ctx.webStartup.trustedHosts` expression — the 0.2.1
 * adaptation folded the former `webLanHosts` cordis service into this path.
 *
 * The list mirrors the surface the socket actually serves, so it can never
 * be broader than the bind:
 * - `0.0.0.0`: every non-internal IPv4 interface address, plain — byte-for-
 *   byte what the 0.2.0-line `resolveLanTrust` derived for this bind
 *   (upstream deleted that derivation in 0.2.1, so this module owns it now).
 * - `::` (all-interfaces, dual-stack on Linux): every non-internal interface
 *   address — IPv6 bracketed, IPv4 plain. Both families because the
 *   dual-stack socket answers both (IPv4 clients send an IPv4 `Host`, which
 *   neither era's stock trusts for a `::` bind — verified 403 in E2E before
 *   this rule existed, issue #35).
 * - any other concrete literal: that one authority (IPv4 plain, IPv6
 *   bracketed). Needed on the 0.2.0-line fence, which trusts loopback plus
 *   `trustedHosts` only; the 0.2.1 fence also auto-trusts the listener's own
 *   bind IP (`isBindAddressAuthority`, port-ignoring), where this entry is a
 *   harmless duplicate.
 * - `127.0.0.1`, `undefined`, non-literals: `[]` — loopback needs no entry
 *   on either fence, and a non-literal never binds.
 *
 * Entries are emitted in canonical WHATWG spelling (IPv6 bracketed) — the
 * form the fence's `parseAuthority` produces and its load-time
 * `assertTrustedAuthority` demands (a non-canonical entry kills the
 * `connection` row at activation, see {@link canonicalIpv6}). Entries are
 * port-less so they match any port (`isTrustedAuthority`). Zone suffixes
 * (`%eth0`) are stripped before canonicalizing. The CLI refuses IPv4-mapped
 * binds ({@link normalizeBindHost}), so the mapped literal a direct caller
 * could still pass only yields a mapped-form entry here — canonical, so the
 * fence loads, but matching a plain-IPv4 `Host` is then the caller's
 * problem.
 * @param bindHost - the webserver's configured bind host.
 * @returns fence authorities to append; `[]` when the bind needs none.
 */
export function lanHosts(bindHost: string | undefined): string[] {
  if (bindHost === undefined) return []
  const bare = bindHost.startsWith('[') && bindHost.endsWith(']') ? bindHost.slice(1, -1) : bindHost
  if (bare === '127.0.0.1') return []
  if (isIPv4(bare)) {
    if (bare !== '0.0.0.0') return [bare]
    return interfaceHosts(false)
  }
  const canonical = canonicalIpv6(bare.split('%')[0])
  if (canonical === undefined) return []
  if (canonical !== '::') return [`[${canonical}]`]
  return interfaceHosts(true)
}

/**
 * Non-internal interface addresses of this host, in enumeration order.
 * @param includeIpv6 - collect IPv6 addresses (bracketed canonical) too.
 */
function interfaceHosts(includeIpv6: boolean): string[] {
  try {
    const hosts: string[] = []
    for (const interfaces of Object.values(networkInterfaces())) {
      for (const iface of interfaces ?? []) {
        if (iface.internal) continue
        if (includeIpv6) {
          const address = canonicalIpv6(iface.address.split('%')[0])
          if (address !== undefined) {
            hosts.push(`[${address}]`)
            continue
          }
        }
        if (iface.family === 'IPv4') hosts.push(iface.address)
      }
    }
    return hosts
  } catch {
    // An interface-enumeration failure must not propagate into the
    // connection row's activation (the trustedHosts list is read there):
    // shrinking the trust list is fail-closed, killing the tree is not.
    return []
  }
}
