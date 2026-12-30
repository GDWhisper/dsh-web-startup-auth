/**
 * Auth settings tab, browser half.
 *
 * Registers the "远程&认证" section into the settings panel (`settings.section`
 * slot) with two actions: sign out and change password. Both ride the
 * existing `/api/auth/*` endpoints served by the node half (`src/auth.ts`);
 * the tab itself performs no RPC, so it depends only on the `slots` service.
 */

import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the shell's SlotMap merge (the 'settings.section' entry).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { KeyboardEvent, ReactElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
// Inlined by tsdown (dependency-free constants module shared with the node half).
import { SESSION_MAX_AGE_CHOICES } from '../session-limits.ts'
import { readRestartStatus, RestartCard } from './restart-card.tsx'
import { startUpdatePrefetch, UpdateCard } from './update-card.tsx'
import { DshUpgradeCard, startDshUpgradePrefetch } from './dsh-upgrade-card.tsx'
import { LogsCard } from './logs-card.tsx'
import { RemoteAccessPanel } from './remote-access-panel.tsx'
import { registerRemoteConnectionTakeover, type ClientSlotRegistrar } from './remote-connection-slot.ts'
import { RemoteConnectionTakeover } from './remote-connection-takeover.tsx'
import { attachClientLocale, localeFetchHeaders, SECTION_LABELS, t as translate, useT, useUiLocale } from './i18n.ts'

/**
 * Service required before the section can be registered. The settings
 * section ledger is contributed by the settings shell (`settings.section`
 * slot declaration); the bundle-load order is not a timing guarantee, so the
 * registration waits on the `slots` service instead.
 *
 * Note (0.1.2): the rc.8-0.1.1 `connection.isLoopback` override (both the
 * node-half tapIndex hook and this plugin's defensive re-apply) is GONE.
 * Upstream's real cookie authentication lets a remote browser into the UI,
 * but ui-settings still builds its settings mirror from
 * `connection.isLoopback` (`location.hostname`), so LAN browsers get a
 * `memory` mirror whose Models section reports "settings are unavailable in
 * this browser". The tapIndex hook sets `window.__DSH_TRANSPORT__` with
 * `ownsHost: true` instead — that makes connection report loopback without
 * rewriting the cordis service. No mirror guard is needed here.
 */
export const inject = ['slots']

/** Stable registration id inside the settings section list. */
const SECTION_ID = 'auth'

/** Marks a nav row whose glyph was already swapped, so neither React nor the observer loops. */
const GLYPH_ATTR = 'data-dsh-auth-nav-icon'

/** Shield + check glyph, drawn in the shell's idiom: 16px grid, currentColor, no fill. */
const SHIELD_GLYPH_MARKUP =
  '<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">' +
  '<path d="M8 1.4 L13.6 3.35 V7.9 C13.6 11.1 11.3 13.45 8 14.6 C4.7 13.45 2.4 11.1 2.4 7.9 V3.35 Z" ' +
  'stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" />' +
  '<path d="M5.3 7.9 L7.3 9.9 L10.8 6.2" ' +
  'stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />' +
  '</svg>'

/** How long a status/action message stays visible. */
const MESSAGE_MS = 5000

/** The answer shape of `/api/auth/status` (fields absent on older servers). */
type AuthStatusBody = {
  username?: string
  registered?: boolean
  session?: boolean
  trusted?: boolean
}

/** One status read: the parsed answer, or a failure that leaves it unknown. */
type StatusRead = { body: AuthStatusBody } | { failed: true }

/** Reads `/api/auth/status`; never rejects, so callers need no try/catch. */
async function readStatus(): Promise<StatusRead> {
  try {
    const res = await fetch('/api/auth/status', { headers: localeFetchHeaders() })
    if (!res.ok) return { failed: true }
    return { body: (await res.json()) as AuthStatusBody }
  } catch {
    return { failed: true }
  }
}

/** Reads the loopback-login policy; `undefined` means "could not read". */
async function readPolicy(): Promise<boolean | undefined> {
  try {
    const res = await fetch('/api/auth/policy', { headers: localeFetchHeaders() })
    if (!res.ok) return undefined
    const data = (await res.json()) as { requireLoopbackLogin?: boolean }
    return typeof data.requireLoopbackLogin === 'boolean' ? data.requireLoopbackLogin : undefined
  } catch {
    return undefined
  }
}

/** Reads the configured session lifetime; `undefined` means "could not read". */
async function readSessionMaxAge(): Promise<number | undefined> {
  try {
    const res = await fetch('/api/auth/session-max-age', { headers: localeFetchHeaders() })
    if (!res.ok) return undefined
    const data = (await res.json()) as { days?: number }
    return typeof data.days === 'number' ? data.days : undefined
  } catch {
    return undefined
  }
}

/** Reads the slider-puzzle switch; `undefined` means "could not read". */
async function readSlideVerification(): Promise<boolean | undefined> {
  try {
    const res = await fetch('/api/auth/challenge-policy', { headers: localeFetchHeaders() })
    if (!res.ok) return undefined
    const data = (await res.json()) as { slideVerification?: unknown }
    return typeof data.slideVerification === 'boolean' ? data.slideVerification : undefined
  } catch {
    return undefined
  }
}

/** The answer shape of `/api/auth/about`; a field is absent when the package manifest lacks it. */
type AboutBody = { version?: string; repository?: string }

/**
 * Reads the running plugin's version and repository link; `undefined` means
 * "could not read". The node half answers from its own `package.json`, so the
 * card cannot claim a version this server is not running.
 */
async function readAbout(): Promise<AboutBody | undefined> {
  try {
    const res = await fetch('/api/auth/about', { headers: localeFetchHeaders() })
    if (!res.ok) return undefined
    const data = (await res.json()) as { version?: unknown; repository?: unknown }
    return {
      ...(typeof data.version === 'string' ? { version: data.version } : {}),
      ...(typeof data.repository === 'string' ? { repository: data.repository } : {}),
    }
  } catch {
    return undefined
  }
}

/** A read handed to the first tab that mounts: what settled, plus what is still in flight. */
type Prefetch<T> = { settled?: T; pending?: Promise<T> }

/**
 * Starts a read now — while this bundle initializes — and returns a taker that
 * hands the result out once.
 *
 * Why not at mount: a request born when the tab mounts lands in the middle of
 * the SPA's startup burst, so it queues behind everything else sharing the six
 * same-origin connections. Browser-measured 2026-09-16: the requests
 * themselves are ~5 ms (queue 1 ms + TTFB 2 ms) and the slowest startup call
 * was 74 ms on a clean instance, yet a live instance can hold such a latecomer
 * up for ten-odd seconds. That wait showed up as placeholders at best, and as
 * a *wrong* answer at worst — the policy switch rendered as OFF (its `useState`
 * default) while the backend said ON, for as long as the read was queued.
 */
function startPrefetch<T>(read: () => Promise<T>): () => Prefetch<T> {
  let inflight: Promise<T> | undefined = read()
  let settled: T | undefined
  void inflight.then((value) => { settled = value })
  return () => {
    // Handed out once: later mounts and explicit refreshes read fresh, so a
    // stale answer can never be reused as the current state.
    const taken: Prefetch<T> = { settled, pending: inflight }
    settled = undefined
    inflight = undefined
    return taken
  }
}

const takeStatusPrefetch = startPrefetch(readStatus)
const takePolicyPrefetch = startPrefetch(readPolicy)
const takeSessionMaxAgePrefetch = startPrefetch(readSessionMaxAge)
const takeSlideVerificationPrefetch = startPrefetch(readSlideVerification)
const takeAboutPrefetch = startPrefetch(readAbout)
const takeRestartStatusPrefetch = startPrefetch(readRestartStatus)
const takeUpdatePrefetch = startUpdatePrefetch()
const takeDshUpgradePrefetch = startDshUpgradePrefetch()

/**
 * The account state behind the tab.
 *
 * `registered` carries its own meaning beyond the username: a loopback caller
 * is implicitly trusted before any admin exists, so `/api/auth/status` reports
 * `authenticated: true` with no username. Only `registered === false` tells the
 * tab that creating the first admin is still on the table — that state has no
 * username *and* no remote account yet, and it is exactly the case where the
 * sign-out / change-password forms are meaningless but registration is not.
 */
function useAccountStatus(): {
  username: string | undefined
  registered: boolean | undefined
  /** Whether this browser holds a session cookie (see `/api/auth/status`). */
  session: boolean | undefined
  /** Whether this caller is waved through by loopback trust instead. */
  trusted: boolean | undefined
  /** Whether the last read failed, leaving every other field unknown. */
  failed: boolean
  /** Re-reads the status; the trust verdict changes when the policy flips. */
  refresh: () => void
  setUsername: (username: string) => void
} {
  // Consumed once, on the first render (see `startPrefetch`).
  const [prefetch] = useState(takeStatusPrefetch)
  const initialBody = prefetch.settled !== undefined && 'body' in prefetch.settled
    ? prefetch.settled.body
    : undefined
  const [username, setUsername] = useState<string | undefined>(initialBody?.username)
  const [registered, setRegistered] = useState<boolean | undefined>(initialBody?.registered)
  const [session, setSession] = useState<boolean | undefined>(initialBody?.session)
  const [trusted, setTrusted] = useState<boolean | undefined>(initialBody?.trusted)
  const [failed, setFailed] = useState(prefetch.settled !== undefined && 'failed' in prefetch.settled)
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    // The first render already applied a settled prefetch.
    if (nonce === 0 && prefetch.settled !== undefined) return
    let cancelled = false
    const source = nonce === 0 && prefetch.pending !== undefined ? prefetch.pending : readStatus()
    void source.then((result) => {
      if (cancelled) return
      if ('failed' in result) {
        // A failed read is NOT a signed-out verdict. The fields stay unknown
        // so the card asserts nothing it never read.
        setFailed(true)
        return
      }
      // Every field is written from this one answer, the empty ones included:
      // a name read for an older state must not outlive it.
      setUsername(typeof result.body.username === 'string' ? result.body.username : undefined)
      if (typeof result.body.registered === 'boolean') setRegistered(result.body.registered)
      if (typeof result.body.session === 'boolean') setSession(result.body.session)
      if (typeof result.body.trusted === 'boolean') setTrusted(result.body.trusted)
      setFailed(false)
    })
    return () => { cancelled = true }
  }, [nonce, prefetch])
  const refresh = useCallback(() => setNonce((value) => value + 1), [])
  return { username, registered, session, trusted, failed, refresh, setUsername }
}

/**
 * Tracks the "本机登录校验" switch shown in the tab. This maps 1:1 to the
 * backend flag `requireLoopbackLogin` (no inversion): ON = the loopback
 * address is also required to present a session. OUT OF THE BOX it is OFF
 * (loopback trusted = 本机免登录); it only flips ON on an explicit admin
 * action (e.g. a shared multi-user server).
 *
 * `undefined` means the flag has not been read: the switch then renders as
 * unknown instead of as OFF. Rendering the `useState` default as OFF while the
 * backend answers ON is the bug this guards against (browser-verified
 * 2026-09-16: the switch showed OFF for 117 ms on a warm tab, and for as long
 * as the read stayed queued on a busy one).
 */
function useLoopbackLoginCheck(): [boolean | undefined, (value: boolean) => void] {
  const [prefetch] = useState(takePolicyPrefetch)
  const [loopbackLoginCheck, setLoopbackLoginCheck] = useState<boolean | undefined>(prefetch.settled)
  useEffect(() => {
    if (prefetch.settled !== undefined) return
    let cancelled = false
    void (prefetch.pending ?? readPolicy()).then((value) => {
      if (!cancelled && value !== undefined) setLoopbackLoginCheck(value)
    })
    return () => { cancelled = true }
  }, [prefetch])
  return [loopbackLoginCheck, setLoopbackLoginCheck]
}

/**
 * Tracks the "会话有效期" selection shown in the tab. Maps to the persisted
 * `sessionMaxAgeDays` (see session-limits.ts for the selectable choices);
 * OUT OF THE BOX it is the 14-day default. Changing it only affects freshly
 * issued sessions — existing cookies keep the expiry baked in at sign time.
 *
 * `undefined` means the value has not been read: the field says so rather than
 * showing a default the backend may not hold.
 */
function useSessionMaxAge(): [number | undefined, (days: number) => void] {
  const [prefetch] = useState(takeSessionMaxAgePrefetch)
  const [days, setDays] = useState<number | undefined>(prefetch.settled)
  useEffect(() => {
    if (prefetch.settled !== undefined) return
    let cancelled = false
    void (prefetch.pending ?? readSessionMaxAge()).then((value) => {
      if (!cancelled && value !== undefined) setDays(value)
    })
    return () => { cancelled = true }
  }, [prefetch])
  return [days, setDays]
}

/**
 * Tracks the "拼图验证" switch shown in the tab. Maps 1:1 to the backend flag
 * `slideVerification` (no inversion): ON = the login endpoint also demands a
 * solved slider puzzle. OUT OF THE BOX it is OFF.
 *
 * `undefined` means the flag has not been read: the switch then renders as
 * unknown (disabled, semi-transparent) rather than as OFF, for the same reason
 * as the loopback switch above — a backend that says ON must never be
 * displayed as OFF.
 */
function useSlideVerification(): [boolean | undefined, (value: boolean) => void] {
  const [prefetch] = useState(takeSlideVerificationPrefetch)
  const [enabled, setEnabled] = useState<boolean | undefined>(prefetch.settled)
  useEffect(() => {
    if (prefetch.settled !== undefined) return
    let cancelled = false
    void (prefetch.pending ?? readSlideVerification()).then((value) => {
      if (!cancelled && value !== undefined) setEnabled(value)
    })
    return () => { cancelled = true }
  }, [prefetch])
  return [enabled, setEnabled]
}

/**
 * Tracks the running plugin's version and repository for the about card.
 *
 * Unlike the settings reads above this is static package metadata, not a state
 * verdict, so there is no "unknown" rendering to get wrong: `undefined` means
 * the read has not answered (or failed) and the card renders nothing at all.
 * It still rides the prefetch pattern — a request born while the bundle
 * initializes queues behind the SPA's startup burst like the others.
 */
function useAbout(): AboutBody | undefined {
  const [prefetch] = useState(takeAboutPrefetch)
  const [about, setAbout] = useState<AboutBody | undefined>(prefetch.settled)
  useEffect(() => {
    if (prefetch.settled !== undefined) return
    let cancelled = false
    void (prefetch.pending ?? readAbout()).then((value) => {
      if (!cancelled && value !== undefined) setAbout(value)
    })
    return () => { cancelled = true }
  }, [prefetch])
  return about
}

/**
 * Replace the settings nav's default gear for our row with the shield glyph.
 * Identity comes from the label text because the row button carries no id
 * attribute (React's `key` never reaches the DOM). Geometry and class are
 * copied off the gear so the shell's `.navIcon { flex: none }` sizing and the
 * currentColor nav tint keep working.
 */
function swapNavGlyph(): void {
  if (document.querySelector(`[${GLYPH_ATTR}]`)) return
  for (const label of document.querySelectorAll('nav button span')) {
    const text = label.textContent?.trim()
    if (text === undefined || !SECTION_LABELS.includes(text)) continue
    const button = label.closest('button')
    const gear = button?.querySelector('svg')
    if (!button || !gear || button.hasAttribute(GLYPH_ATTR)) continue
    button.setAttribute(GLYPH_ATTR, '1')
    const holder = document.createElement('template')
    holder.innerHTML = SHIELD_GLYPH_MARKUP
    const glyph = holder.content.firstElementChild
    if (glyph === null) return
    for (const attr of ['width', 'height', 'class']) {
      const value = gear.getAttribute(attr)
      if (value !== null) glyph.setAttribute(attr, value)
    }
    glyph.setAttribute('aria-hidden', 'true')
    gear.replaceWith(glyph)
    return
  }
}

/**
 * The settings shell chooses nav glyphs from a hardcoded if-chain over the
 * section id (`ui-settings-general`'s `navIcon`), and the `settings.section`
 * slot spec carries only `{ id, order, label }` — a registrant cannot ship an
 * icon, so "远程&认证" lands on the fallback gear. Swapping it in the DOM is the
 * only plugin-side route: the panel unmounts on close, so an observer keeps
 * re-applying on every mount, and a row that stops matching simply keeps the
 * gear (cosmetic failure only, never a broken panel).
 */
function installAuthNavIcon(): void {
  if (typeof document === 'undefined') return
  let queued = false
  const schedule = () => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      swapNavGlyph()
    })
  }
  const observer = new MutationObserver(schedule)
  observer.observe(document.body, { childList: true, subtree: true })
  schedule()
}

/** Style element id for the injected settings stylesheet. */
const SETTINGS_STYLE_ID = 'dsh-wsa-settings-styles'

/**
 * Scoped stylesheet for the "远程&认证" settings section (Plan C: segmented tabs).
 * Uses only real host design tokens (`--dsw-alias-*`, `--dsw-specific-*`) with
 * `color-mix()` and `body[data-ds-dark-theme]` derivations so light and dark
 * modes stay cohesive without extra build steps.
 */
const SETTINGS_STYLES_CSS = `
.dsh-wsa-wrap {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 580px;
  width: 100%;
  min-height: 100%;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dsh-wsa-title {
  margin: 0;
  font-size: 19px;
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 1.3;
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-subtitle {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-tabs {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  max-width: 100%;
  box-sizing: border-box;
}

body[data-ds-dark-theme] .dsh-wsa-tabs {
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2, #25272c) 90%, #000 10%);
}

.dsh-wsa-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 14px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #4e5969);
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  line-height: 1.25;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 150ms ease, color 150ms ease, box-shadow 150ms ease;
}

.dsh-wsa-tab + .dsh-wsa-tab::before {
  content: "";
  position: absolute;
  left: -2px;
  top: 22%;
  bottom: 22%;
  width: 1px;
  border-radius: 1px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 18%, transparent);
  pointer-events: none;
  transition: opacity 150ms ease;
}

body[data-ds-dark-theme] .dsh-wsa-tab + .dsh-wsa-tab::before {
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #ffffff) 22%, transparent);
}

.dsh-wsa-tab[aria-selected="true"]::before,
.dsh-wsa-tab[aria-selected="true"] + .dsh-wsa-tab::before,
.dsh-wsa-tab:hover::before,
.dsh-wsa-tab:hover + .dsh-wsa-tab::before {
  opacity: 0;
}

.dsh-wsa-tab:hover:not([aria-selected="true"]) {
  color: var(--dsw-alias-label-primary, #1f2329);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1, #ffffff) 48%, transparent);
}

body[data-ds-dark-theme] .dsh-wsa-tab:hover:not([aria-selected="true"]) {
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #ffffff) 8%, transparent);
}

.dsh-wsa-tab[aria-selected="true"] {
  background: var(--dsw-alias-bg-layer-1, #ffffff);
  color: var(--dsw-alias-label-primary, #1f2329);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08), inset 0 0 0 1px color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 10%, transparent);
}

body[data-ds-dark-theme] .dsh-wsa-tab[aria-selected="true"] {
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.36), inset 0 0 0 1px color-mix(in srgb, var(--dsw-alias-label-primary, #ffffff) 14%, transparent);
}

.dsh-wsa-tab:focus-visible {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: 1px;
}

.dsh-wsa-tab-new {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 1.5px 5.5px;
  border-radius: 999px;
  background: var(--dsw-alias-button-info-fill, #4d6bfe);
  color: #ffffff;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  line-height: 1.2;
}

.dsh-wsa-tab-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-warn-primary, #d48806);
  flex-shrink: 0;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 22%, transparent);
}

.dsh-wsa-panel {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.dsh-wsa-panel[hidden] {
  display: none;
}

.dsh-wsa-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-wsa-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 26px;
  padding: 0 2px;
}

.dsh-wsa-group-title {
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--dsw-alias-label-secondary, #4e5969);
}

.dsh-wsa-list {
  display: flex;
  flex-direction: column;
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1, #ffffff);
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}

.dsh-wsa-list--attention {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 52%, var(--dsw-alias-border-l3, #e5e6eb));
}

.dsh-wsa-row,
.dsh-wsa-row-stack {
  padding: 14px 16px;
  box-sizing: border-box;
}

.dsh-wsa-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.dsh-wsa-row-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dsh-wsa-row-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.dsh-wsa-list > .dsh-wsa-row + .dsh-wsa-row,
.dsh-wsa-list > .dsh-wsa-row + .dsh-wsa-row-stack,
.dsh-wsa-list > .dsh-wsa-row-stack + .dsh-wsa-row,
.dsh-wsa-list > .dsh-wsa-row-stack + .dsh-wsa-row-stack {
  border-top: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
}

.dsh-wsa-row-body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}

.dsh-wsa-row-label {
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-row-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-row-hint {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-row-control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.dsh-wsa-btn-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dsh-wsa-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border-radius: 7px;
  border: 1px solid transparent;
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease, opacity 150ms ease, transform 80ms ease;
}

.dsh-wsa-btn--sm {
  height: 28px;
  padding: 0 11px;
  font-size: 12.5px;
}

.dsh-wsa-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.dsh-wsa-btn:active:not(:disabled) {
  transform: translateY(0.5px);
}

.dsh-wsa-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: 2px;
}

.dsh-wsa-btn--primary {
  background: var(--dsw-alias-button-info-fill, #4d6bfe);
  color: #ffffff;
}

.dsh-wsa-btn--primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 88%, #000000);
}

body[data-ds-dark-theme] .dsh-wsa-btn--primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 88%, #ffffff);
}

.dsh-wsa-btn--outline {
  background: transparent;
  border-color: var(--dsw-alias-border-l2, #d0d3d6);
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-btn--outline:hover:not(:disabled) {
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
  border-color: color-mix(in srgb, var(--dsw-alias-border-l2, #d0d3d6) 72%, var(--dsw-alias-label-primary, #1f2329));
}

.dsh-wsa-btn--subtle {
  background: transparent;
  color: var(--dsw-alias-label-secondary, #4e5969);
  padding: 0 8px;
}

.dsh-wsa-btn--subtle:hover:not(:disabled) {
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-btn--warn-outline {
  background: transparent;
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 55%, var(--dsw-alias-border-l2, #d0d3d6));
  color: var(--dsw-alias-state-warn-primary, #d48806);
}

.dsh-wsa-btn--warn-outline:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 10%, transparent);
  border-color: var(--dsw-alias-state-warn-primary, #d48806);
}

.dsh-wsa-btn--warn-outline.is-attention {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 12%, transparent);
  border-color: var(--dsw-alias-state-warn-primary, #d48806);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 18%, transparent);
}

.dsh-wsa-btn--warn {
  background: var(--dsw-alias-state-warn-primary, #d48806);
  color: #ffffff;
}

.dsh-wsa-btn--warn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 86%, #000000);
}

.dsh-wsa-btn--danger-outline {
  background: transparent;
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 55%, var(--dsw-alias-border-l2, #d0d3d6));
  color: var(--dsw-alias-state-error-primary, #d4380d);
}

.dsh-wsa-btn--danger-outline:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 10%, transparent);
  border-color: var(--dsw-alias-state-error-primary, #d4380d);
}

.dsh-wsa-btn--danger {
  background: var(--dsw-alias-state-error-primary, #d4380d);
  color: #ffffff;
}

.dsh-wsa-btn--danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 86%, #000000);
}

.dsh-wsa-link {
  color: var(--dsw-alias-link, #4d6bfe);
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12.5px;
  transition: opacity 150ms ease;
}

.dsh-wsa-link:hover {
  text-decoration: underline;
  opacity: 0.9;
}

.dsh-wsa-link:focus-visible {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: 2px;
  border-radius: 3px;
}

.dsh-wsa-chevron {
  color: currentColor;
  transition: transform 180ms ease;
  transform-origin: center;
  flex-shrink: 0;
}

.dsh-wsa-chevron.is-open {
  transform: rotate(180deg);
}

.dsh-wsa-switch {
  position: relative;
  display: inline-flex;
  width: 36px;
  height: 20px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-overlay, #c4c7cc);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 180ms ease, opacity 150ms ease;
}

.dsh-wsa-switch.is-on {
  background: var(--dsw-alias-button-info-fill, #4d6bfe);
}

.dsh-wsa-switch.is-disabled {
  opacity: 0.5;
  cursor: default;
}

.dsh-wsa-switch-input {
  position: absolute;
  inset: 0;
  margin: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: inherit;
}

.dsh-wsa-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.22);
  transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}

.dsh-wsa-switch.is-on .dsh-wsa-switch-thumb {
  transform: translateX(16px);
}

.dsh-wsa-switch:has(.dsh-wsa-switch-input:focus-visible) {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: 2px;
}

.dsh-wsa-inline-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  animation: dsh-wsa-fade-slide 160ms ease;
}

@keyframes dsh-wsa-fade-slide {
  from {
    opacity: 0;
    transform: translateY(-3px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.dsh-wsa-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #4e5969);
}

.dsh-wsa-input,
.dsh-wsa-select {
  box-sizing: border-box;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l2, #d0d3d6);
  border-radius: 7px;
  font-size: 13px;
  font-family: inherit;
  background: var(--dsw-specific-input-major, #ffffff);
  color: var(--dsw-alias-label-primary, #1f2329);
  transition: border-color 150ms ease, box-shadow 150ms ease;
}

.dsh-wsa-input {
  width: 100%;
}

.dsh-wsa-input:hover:not(:disabled),
.dsh-wsa-select:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--dsw-alias-border-l2, #d0d3d6) 65%, var(--dsw-alias-label-primary, #1f2329));
}

.dsh-wsa-input:focus-visible,
.dsh-wsa-select:focus-visible {
  outline: none;
  border-color: var(--dsw-alias-button-info-fill, #4d6bfe);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 20%, transparent);
}

.dsh-wsa-select-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.dsh-wsa-select {
  width: auto;
  height: 30px;
  appearance: none;
  -webkit-appearance: none;
  padding: 0 28px 0 10px;
  cursor: pointer;
  font-variant-numeric: tabular-nums;
}

.dsh-wsa-select:disabled {
  opacity: 0.5;
  cursor: default;
}

.dsh-wsa-row-stack--disclosure {
  padding: 0;
  gap: 0;
}

.dsh-wsa-list button.dsh-wsa-disclosure-row {
  appearance: none;
  -webkit-appearance: none;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  margin: 0;
  padding: 14px 16px;
  border: 0;
  box-shadow: none;
  background: transparent;
  background-color: transparent;
  color: inherit;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: opacity 150ms ease;
}

.dsh-wsa-list button.dsh-wsa-disclosure-row .dsh-wsa-row-body {
  align-items: flex-start;
  text-align: left;
}

.dsh-wsa-row-stack--disclosure:last-child > button.dsh-wsa-disclosure-row:last-child {
  border-radius: 0 0 9px 9px;
}

.dsh-wsa-list button.dsh-wsa-disclosure-row:hover:not(:disabled),
.dsh-wsa-list button.dsh-wsa-disclosure-row:active:not(:disabled) {
  background: transparent;
  background-color: transparent;
}

.dsh-wsa-list button.dsh-wsa-disclosure-row:focus-visible {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: -2px;
}

.dsh-wsa-list button.dsh-wsa-disclosure-row:disabled {
  opacity: 0.55;
  cursor: default;
}

.dsh-wsa-disclosure-chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--dsw-alias-label-tertiary, #646a73);
  transition: color 150ms ease;
}

.dsh-wsa-list button.dsh-wsa-disclosure-row:hover:not(:disabled) .dsh-wsa-disclosure-chevron,
.dsh-wsa-list button.dsh-wsa-disclosure-row[aria-expanded="true"] .dsh-wsa-disclosure-chevron {
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-row-stack--disclosure > .dsh-wsa-inline-form,
.dsh-wsa-row-stack--disclosure > .dsh-wsa-notice {
  margin: 0 16px 14px;
}

.dsh-wsa-select-chevron {
  position: absolute;
  right: 8px;
  display: inline-flex;
  pointer-events: none;
  color: var(--dsw-alias-label-secondary, #4e5969);
}

.dsh-wsa-form-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 2px;
}

.dsh-wsa-notice {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 12px;
  border-radius: 8px;
  font-size: 12.5px;
  line-height: 1.45;
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-notice-icon {
  flex-shrink: 0;
  margin-top: 2px;
}

.dsh-wsa-notice--success {
  color: var(--dsw-alias-state-success-primary, #237804);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #237804) 8%, var(--dsw-alias-bg-layer-1, #ffffff));
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #237804) 26%, transparent);
}

.dsh-wsa-notice--error {
  color: var(--dsw-alias-state-error-primary, #d4380d);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 8%, var(--dsw-alias-bg-layer-1, #ffffff));
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 26%, transparent);
}

.dsh-wsa-notice--warning {
  color: var(--dsw-alias-state-warn-primary, #d48806);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 10%, var(--dsw-alias-bg-layer-1, #ffffff));
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 30%, transparent);
}

.dsh-wsa-notice--info {
  color: var(--dsw-alias-link, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 8%, var(--dsw-alias-bg-layer-1, #ffffff));
  border-color: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 24%, transparent);
}

.dsh-wsa-notice--callout {
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
}

.dsh-wsa-notice-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-popover-anchor {
  position: relative;
  display: inline-flex;
}

.dsh-wsa-popover {
  position: absolute;
  top: calc(100% + 10px);
  left: 0;
  z-index: 20;
  min-width: 248px;
  max-width: min(300px, calc(100vw - 48px));
  padding: 12px 14px;
  background: var(--dsw-alias-bg-layer-2, #ffffff);
  border: 1px solid var(--dsw-alias-border-l2, #d0d3d6);
  border-radius: 9px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
}

body[data-ds-dark-theme] .dsh-wsa-popover {
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.48);
}

.dsh-wsa-popover--right {
  left: auto;
  right: 0;
}

.dsh-wsa-popover-arrow {
  position: absolute;
  top: -6px;
  left: 24px;
  width: 10px;
  height: 10px;
  background: var(--dsw-alias-bg-layer-2, #ffffff);
  border-left: 1px solid var(--dsw-alias-border-l2, #d0d3d6);
  border-top: 1px solid var(--dsw-alias-border-l2, #d0d3d6);
  transform: rotate(45deg);
}

.dsh-wsa-popover--right .dsh-wsa-popover-arrow {
  left: auto;
  right: 24px;
}

.dsh-wsa-popover-text {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary, #1f2329);
  margin-bottom: 10px;
}

.dsh-wsa-popover-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.dsh-wsa-status-text--success {
  color: var(--dsw-alias-state-success-primary, #237804);
}

.dsh-wsa-status-text--error {
  color: var(--dsw-alias-state-error-primary, #d4380d);
}

.dsh-wsa-status-text--muted {
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-confirm-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 8%, var(--dsw-alias-bg-layer-2, #f7f8fa));
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 28%, transparent);
}

.dsh-wsa-confirm-text {
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--dsw-alias-label-primary, #1f2329);
  flex: 1 1 220px;
}

.dsh-wsa-notes-box {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--dsw-alias-label-primary, #1f2329);
  max-height: 280px;
  overflow-y: auto;
}

.dsh-wsa-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: auto;
  padding-top: 14px;
  border-top: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  font-size: 12.5px;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-footer-meta {
  font-variant-numeric: tabular-nums;
}

.dsh-wsa-logs-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 26px;
  padding: 0 2px;
}

.dsh-wsa-logs-intro {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
}

.dsh-wsa-logs-retention {
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--dsw-alias-label-tertiary, #646a73);
  font-variant-numeric: tabular-nums;
}

.dsh-wsa-logs-filters {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
}

body[data-ds-dark-theme] .dsh-wsa-logs-filters,
body[data-ds-dark-theme] .dsh-wsa-logs-custom-range,
body[data-ds-dark-theme] .dsh-wsa-logs-footer {
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2, #25272c) 82%, transparent);
}

.dsh-wsa-logs-select {
  width: 100%;
  min-width: 0;
  appearance: auto;
  -webkit-appearance: auto;
  padding: 0 8px;
  font-size: 12.5px;
}

.dsh-wsa-logs-custom-range {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px 10px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
}

.dsh-wsa-logs-range-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1 1 168px;
  min-width: 0;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #4e5969);
}

.dsh-wsa-logs-date-input {
  height: 30px;
  padding: 0 8px;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

body[data-ds-dark-theme] .dsh-wsa-logs-select,
body[data-ds-dark-theme] .dsh-wsa-logs-date-input {
  color-scheme: dark;
}

.dsh-wsa-logs-range-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.dsh-wsa-logs-filters ~ .dsh-wsa-notice {
  margin: 10px 16px 0;
  align-items: center;
}

.dsh-wsa-logs-retry {
  margin-left: auto;
  flex-shrink: 0;
}

.dsh-wsa-logs-list {
  display: flex;
  flex-direction: column;
  max-height: clamp(180px, calc(100vh - 500px), 320px);
  overflow-y: auto;
}

.dsh-wsa-logs-custom-range ~ .dsh-wsa-logs-list {
  max-height: clamp(140px, calc(100vh - 570px), 250px);
}

.dsh-wsa-logs-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 28px 16px;
  text-align: center;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-logs-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 16px 8px 14px;
  border-left: 2px solid transparent;
  transition: background-color 120ms ease;
}

.dsh-wsa-logs-item + .dsh-wsa-logs-item {
  border-top: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
}

.dsh-wsa-logs-item:hover {
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2, #f7f8fa) 62%, transparent);
}

body[data-ds-dark-theme] .dsh-wsa-logs-item:hover {
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #ffffff) 4%, transparent);
}

.dsh-wsa-logs-item[data-level="warn"] {
  border-left-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 72%, transparent);
}

.dsh-wsa-logs-item[data-level="error"] {
  border-left-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 78%, transparent);
}

.dsh-wsa-logs-item-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 12px;
}

.dsh-wsa-logs-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid transparent;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: 0.01em;
  flex-shrink: 0;
}

.dsh-wsa-logs-badge--info {
  color: var(--dsw-alias-button-info-fill, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 11%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 24%, transparent);
}

.dsh-wsa-logs-badge--warn {
  color: var(--dsw-alias-state-warn-primary, #d48806);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 13%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 28%, transparent);
}

.dsh-wsa-logs-badge--error {
  color: var(--dsw-alias-state-error-primary, #d4380d);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 12%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 28%, transparent);
}

body[data-ds-dark-theme] .dsh-wsa-logs-badge--info {
  color: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 78%, #ffffff);
  background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 18%, transparent);
}

body[data-ds-dark-theme] .dsh-wsa-logs-badge--warn {
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 80%, #ffffff);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 18%, transparent);
}

body[data-ds-dark-theme] .dsh-wsa-logs-badge--error {
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 80%, #ffffff);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 18%, transparent);
}

.dsh-wsa-logs-source {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #4e5969);
  flex-shrink: 0;
}

.dsh-wsa-logs-time {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary, #646a73);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
}

.dsh-wsa-logs-message {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary, #1f2329);
  overflow-wrap: anywhere;
  word-break: break-word;
}

.dsh-wsa-logs-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  margin-top: 1px;
}

.dsh-wsa-logs-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
  color: var(--dsw-alias-label-secondary, #4e5969);
  font-size: 11px;
  line-height: 1.4;
  max-width: 100%;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}

body[data-ds-dark-theme] .dsh-wsa-logs-chip {
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2, #25272c) 88%, transparent);
}

.dsh-wsa-logs-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 16px;
  border-top: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
  border-radius: 0 0 9px 9px;
}

.dsh-wsa-logs-count {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary, #646a73);
  font-variant-numeric: tabular-nums;
}

@media (max-width: 520px) {
  .dsh-wsa-row,
  .dsh-wsa-row-main {
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
  }

  .dsh-wsa-row-control {
    align-self: flex-start;
  }

  .dsh-wsa-logs-filters {
    grid-template-columns: 1fr;
  }

  .dsh-wsa-logs-range-field {
    flex: 1 1 100%;
  }

  .dsh-wsa-logs-range-actions {
    width: 100%;
    justify-content: flex-end;
  }

  .dsh-wsa-logs-list {
    max-height: 280px;
  }

  .dsh-wsa-popover--right {
    left: 0;
    right: auto;
    min-width: min(248px, calc(100vw - 48px));
  }

  .dsh-wsa-popover--right .dsh-wsa-popover-arrow {
    left: 24px;
    right: auto;
  }

  .dsh-wsa-btn-group > :last-child .dsh-wsa-popover--right {
    left: auto;
    right: 0;
  }

  .dsh-wsa-btn-group > :last-child .dsh-wsa-popover--right .dsh-wsa-popover-arrow {
    left: auto;
    right: 24px;
  }
}

/* 官方“远程连接”设置页由本插件接管：默认显示接管说明，可临时解锁查看官方界面。 */
.dsh-wsa-rc-takeover {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  box-sizing: border-box;
  width: 100%;
  max-width: 580px;
  min-height: 240px;
  padding: 30px 26px;
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  border-radius: 12px;
  background:
    repeating-linear-gradient(
      -45deg,
      color-mix(in srgb, var(--dsw-alias-border-l3, #e5e6eb) 45%, transparent) 0 1px,
      transparent 1px 12px
    ),
    var(--dsw-alias-bg-layer-1, #ffffff);
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-rc-takeover-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 14%, transparent);
  color: var(--dsw-alias-state-warn-primary, #d48806);
}

.dsh-wsa-rc-takeover-body {
  min-width: 0;
}

.dsh-wsa-rc-takeover-title {
  margin: 0;
  font-size: 16px;
  line-height: 24px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-rc-takeover-copy {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--dsw-alias-label-secondary, #4e5969);
}

.dsh-wsa-rc-takeover-note {
  margin: 14px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-rc-takeover-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 14px;
}

.dsh-wsa-rc-takeover-hint {
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-access {
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-width: 0;
}

.dsh-wsa-code {
  display: inline-block;
  max-width: 100%;
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  color: var(--dsw-alias-label-primary, #1f2329);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.dsh-wsa-pairing-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 2px;
  color: var(--dsw-alias-label-primary, #1f2329);
  user-select: all;
}

.dsh-wsa-access-warning {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-state-warn-primary, #d48806);
}

.dsh-wsa-invite {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  min-width: 0;
}

/* The QR must stay dark-on-light in both themes so phone cameras can read it. */
.dsh-wsa-invite-qr {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 214px;
  height: 214px;
  box-sizing: border-box;
  padding: 8px;
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  border-radius: 10px;
  background: #ffffff;
}

.dsh-wsa-invite-body {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.dsh-wsa-invite-countdown {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary, #4e5969);
}

.dsh-wsa-invite-countdown strong {
  color: var(--dsw-alias-label-primary, #1f2329);
  font-variant-numeric: tabular-nums;
}

.dsh-wsa-invite-linkrow {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.dsh-wsa-invite-link {
  flex: 1 1 160px;
  min-width: 0;
  max-height: 72px;
  overflow: auto;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
  color: var(--dsw-alias-label-secondary, #4e5969);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.45;
  word-break: break-all;
}

.dsh-wsa-device-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.dsh-wsa-tag {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 6px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.dsh-wsa-tag--current {
  color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #1d39c4) 68%, var(--dsw-alias-label-primary, #1f2329));
  background: color-mix(in srgb, var(--dsw-alias-state-business-tertiary, #e8eefc) 76%, transparent);
}

.dsh-wsa-tag--online {
  color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #237804) 68%, var(--dsw-alias-label-primary, #1f2329));
  background: color-mix(in srgb, var(--dsw-alias-state-success-tertiary, #e8f7e8) 76%, transparent);
}

.dsh-wsa-tag--offline {
  color: var(--dsw-alias-label-tertiary, #646a73);
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
}

.dsh-wsa-tag--loopback {
  color: var(--dsw-alias-label-secondary, #4e5969);
  background: color-mix(in srgb, var(--dsw-alias-label-secondary, #4e5969) 10%, transparent);
}

@media (max-width: 520px) {
  .dsh-wsa-invite {
    flex-direction: column;
  }

  .dsh-wsa-invite-qr {
    align-self: center;
  }
}

`

/** Idempotently injects or updates the scoped settings stylesheet in `document.head`. */
function ensureSettingsStyles(): void {
  if (typeof document === 'undefined') return
  let style = document.getElementById(SETTINGS_STYLE_ID) as HTMLStyleElement | null
  if (!style) {
    style = document.createElement('style')
    style.id = SETTINGS_STYLE_ID
    document.head.appendChild(style)
  }
  if (style.textContent !== SETTINGS_STYLES_CSS) {
    style.textContent = SETTINGS_STYLES_CSS
  }
}

/** Transient message state (kind drives the color; owner picks the row that shows it). */
type Notice = { kind: 'ok' | 'error'; text: string; owner: 'username' | 'password' | 'account' | 'policy' | 'sessionMaxAge' | 'challenge' }

/** Small inline semantic icon for notices. */
function NoticeIcon({ kind }: { kind: 'ok' | 'error' }): ReactElement {
  if (kind === 'ok') {
    return (
      <svg className="dsh-wsa-notice-icon" width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.4" />
        <path d="M5.2 8.1 L7.1 10 L10.9 6.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <svg className="dsh-wsa-notice-icon" width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M8 4.8 V8.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="11.1" r="0.8" fill="currentColor" />
    </svg>
  )
}

/** Accordion chevron drawn as a symmetric SVG so it rotates about its true visual center. */
function Chevron({ up }: { up: boolean }): ReactElement {
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 14 14"
      aria-hidden="true"
      className={`dsh-wsa-chevron${up ? ' is-open' : ''}`}
    >
      <path d="M3 5 L7 9 L11 5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

type SettingsTabId = 'account' | 'access' | 'system' | 'logs'
const TAB_ORDER: readonly SettingsTabId[] = ['account', 'access', 'system', 'logs']

/**
 * GitHub mark for the about card's repository row.
 *
 * A mark plus the word "GitHub" identifies the destination without printing the
 * address: the URL is long, wraps badly in the 580px panel, and reads as noise
 * next to a version number. `currentColor` keeps it on the theme's link color;
 * `aria-hidden` leaves the link's own label to describe the target.
 */
function GitHubMark(): ReactElement {
  return (
    <svg width={14} height={14} viewBox="0 0 24 24" aria-hidden="true" focusable="false" style={{ flexShrink: 0 }}>
      <path
        fill="currentColor"
        d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
      />
    </svg>
  )
}

/**
 * The settings tab content. Sign-out navigates back to the login page;
 * change-username / change-password post to the auth endpoints and show the
 * outcome inline.
 */
export function AuthSection(props: PropsRuntime<'settings.section'>): ReactElement {
  const locale = useUiLocale()
  const t = useT()
  const { username, registered, session, trusted, failed, refresh, setUsername } = useAccountStatus()
  /** True only when no admin exists yet (`registered` is undefined while loading). */
  const needsRegistration = registered === false
  /**
   * True only when this browser holds a session cookie. A default loopback
   * deployment is implicitly trusted, so `registered` (and therefore the rest
   * of this tab) is reachable without one: such a caller is authorized but
   * never signed in, and there is nothing for "退出登录" to revoke.
   */
  const signedIn = session === true
  /**
   * The card has no answer to stand on: either the first read has not
   * returned, or the last read failed — a failed read carries no verdict
   * either, and the fields still hold whatever the previous read said, which
   * is not the current state. Reading this as "signed out" is what made a
   * freshly logged-in browser claim "当前未登录，或登录已失效" and offer a
   * pointless "前往登录" button, and it stuck there for as long as the status
   * request went unanswered (browser-verified 2026-09-16: the wrong copy
   * showed ~25 ms on a warm tab, and indefinitely while the request was
   * blocked).
   */
  const statusUnknown = failed || session === undefined || trusted === undefined
  /**
   * Signed out *and* out of luck, as a *read answer* reports it: no session,
   * and this origin is not trusted either (loopback login check on, or a
   * remote caller). Everything else in the SPA is 401-ing in this state, so
   * the card points at the login page rather than claiming the address is
   * exempt.
   */
  const signedOut = !statusUnknown && !signedIn && trusted !== true
  const [loopbackLoginCheck, setLoopbackLoginCheck] = useLoopbackLoginCheck()
  const [sessionMaxAgeDays, setSessionMaxAgeDays] = useSessionMaxAge()
  const [slideVerification, setSlideVerification] = useSlideVerification()
  const about = useAbout()
  const [newUsername, setNewUsername] = useState('')
  const [usernamePassword, setUsernamePassword] = useState('')
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [restartBusy, setRestartBusy] = useState(false)
  const [updateBusy, setUpdateBusy] = useState(false)
  const [dshUpgradeBusy, setDshUpgradeBusy] = useState(false)
  const [restartAttention, setRestartAttention] = useState(false)
  const [hasUpdate, setHasUpdate] = useState(false)
  const [hasDshUpdate, setHasDshUpdate] = useState(false)
  const [activeTab, setActiveTab] = useState<SettingsTabId>('account')
  const accountTabRef = useRef<HTMLButtonElement | null>(null)
  const accessTabRef = useRef<HTMLButtonElement | null>(null)
  const systemTabRef = useRef<HTMLButtonElement | null>(null)
  const logsTabRef = useRef<HTMLButtonElement | null>(null)
  const flashTimerRef = useRef<number | undefined>(undefined)
  const busy = authBusy || restartBusy || updateBusy || dshUpgradeBusy
  const [notice, setNotice] = useState<Notice | undefined>(undefined)
  const [confirmingSignOut, setConfirmingSignOut] = useState(false)
  /** Which edit form (if any) is expanded; both start collapsed. */
  const [expanded, setExpanded] = useState<null | 'username' | 'password'>(null)

  useEffect(() => {
    ensureSettingsStyles()
  }, [])

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== undefined) {
        window.clearTimeout(flashTimerRef.current)
        flashTimerRef.current = undefined
      }
    }
  }, [])

  const flash = useCallback((nextNotice: Notice | undefined) => {
    if (flashTimerRef.current !== undefined) {
      window.clearTimeout(flashTimerRef.current)
      flashTimerRef.current = undefined
    }
    setNotice(nextNotice)
    if (nextNotice !== undefined) {
      flashTimerRef.current = window.setTimeout(() => {
        flashTimerRef.current = undefined
        setNotice(undefined)
      }, MESSAGE_MS)
    }
  }, [])

  const handleTabKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = TAB_ORDER.indexOf(activeTab)
    let nextIndex = -1
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % TAB_ORDER.length
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + TAB_ORDER.length) % TAB_ORDER.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = TAB_ORDER.length - 1
    else return
    event.preventDefault()
    const next = TAB_ORDER[nextIndex]
    setActiveTab(next)
    if (next === 'account') accountTabRef.current?.focus()
    else if (next === 'access') accessTabRef.current?.focus()
    else if (next === 'system') systemTabRef.current?.focus()
    else logsTabRef.current?.focus()
  }, [activeTab])

  const signOut = useCallback(async () => {
    setAuthBusy(true)
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST', headers: localeFetchHeaders() })
      if (!res.ok) throw new Error('logout failed')
      window.location.href = '/login'
    } catch {
      setAuthBusy(false)
      setConfirmingSignOut(false)
      flash({ kind: 'error', text: translate('account.logoutFailed', undefined, locale), owner: 'account' })
    }
  }, [flash, locale])

  const changePassword = useCallback(async () => {
    if (newPassword !== confirm) {
      flash({ kind: 'error', text: translate('password.mismatch', undefined, locale), owner: 'password' })
      return
    }
    setAuthBusy(true)
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: localeFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ oldPassword, newPassword }),
      })
      const data = (await res.json()) as { error?: string }
      if (res.ok) {
        setOldPassword('')
        setNewPassword('')
        setConfirm('')
        flash({ kind: 'ok', text: translate('password.ok', undefined, locale), owner: 'password' })
      } else {
        flash({ kind: 'error', text: data.error ?? translate('common.updateFailed', undefined, locale), owner: 'password' })
      }
    } catch {
      flash({ kind: 'error', text: translate('common.updateFailed', undefined, locale), owner: 'password' })
    } finally {
      setAuthBusy(false)
    }
  }, [oldPassword, newPassword, confirm, flash, locale])

  const toggleLoopbackLoginCheck = useCallback(async (next: boolean) => {
    // Enabling requires an admin account — the backend refuses the flag before
    // one exists (see `setRequireLoopbackLogin`), which would otherwise surface
    // as a bare 400 here. Send the caller to the only page that can create it
    // instead; the switch stays off and can be flipped once they return.
    if (registered === false) {
      flash({ kind: 'error', text: translate('common.needsAdminRedirect', undefined, locale), owner: 'policy' })
      window.setTimeout(() => { window.location.href = '/login' }, 1200)
      return
    }
    setAuthBusy(true)
    try {
      const res = await fetch('/api/auth/policy', {
        method: 'POST',
        headers: localeFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ requireLoopbackLogin: next }),
      })
      const data = (await res.json()) as { error?: string; requireLoopbackLogin?: boolean }
      if (res.ok) {
        setLoopbackLoginCheck(data.requireLoopbackLogin === true)
        if (next && !signedIn) {
          // Enabling withdraws the implicit trust this very page was riding
          // on: from now on every protected route wants a session this browser
          // does not have, so the SPA behind this tab is already 401-ing.
          // Re-reading the status would only reword the card — send the caller
          // to sign in instead, which is what "本机地址将要求登录" means here.
          flash({ kind: 'ok', text: translate('policy.loopbackEnabledRedirect', undefined, locale), owner: 'policy' })
          window.setTimeout(() => { window.location.href = '/login' }, 1200)
          return
        }
        // The trust verdict behind `authenticated` moved even when this caller
        // keeps its session, so the account card has to be re-read.
        refresh()
        flash({ kind: 'ok', text: translate(next ? 'policy.loopbackEnabled' : 'policy.loopbackDisabled', undefined, locale), owner: 'policy' })
      } else {
        flash({ kind: 'error', text: data.error ?? translate('common.updateFailed', undefined, locale), owner: 'policy' })
      }
    } catch {
      flash({ kind: 'error', text: translate('common.updateFailed', undefined, locale), owner: 'policy' })
    } finally {
      setAuthBusy(false)
    }
  }, [flash, refresh, registered, signedIn, setLoopbackLoginCheck, locale])

  /**
   * Flips the slider-puzzle switch. Unlike the loopback switch this can never
   * lock anyone out — the puzzle is solvable — so there is no navigation side
   * effect; the only failure mode is "no admin account yet", which the backend
   * refuses (the flag lives in the credential file, whose existence is what
   * marks the administrator as registered).
   */
  const toggleSlideVerification = useCallback(async (next: boolean) => {
    if (registered === false) {
      flash({ kind: 'error', text: translate('common.needsAdminRedirect', undefined, locale), owner: 'challenge' })
      window.setTimeout(() => { window.location.href = '/login' }, 1200)
      return
    }
    setAuthBusy(true)
    try {
      const res = await fetch('/api/auth/challenge-policy', {
        method: 'POST',
        headers: localeFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ slideVerification: next }),
      })
      const data = (await res.json()) as { error?: string; slideVerification?: unknown }
      if (res.ok) {
        setSlideVerification(data.slideVerification === true)
        flash({
          kind: 'ok',
          text: translate(next ? 'policy.challengeEnabled' : 'policy.challengeDisabled', undefined, locale),
          owner: 'challenge',
        })
      } else {
        flash({ kind: 'error', text: data.error ?? translate('common.updateFailed', undefined, locale), owner: 'challenge' })
      }
    } catch {
      flash({ kind: 'error', text: translate('common.updateFailed', undefined, locale), owner: 'challenge' })
    } finally {
      setAuthBusy(false)
    }
  }, [flash, registered, setSlideVerification, locale])

  /** Persists the selected session lifetime immediately on change (mirrors
   * the policy toggle: load via hook, save on interaction, flash the outcome). */
  const saveSessionMaxAge = useCallback(async (next: number) => {
    setAuthBusy(true)
    try {
      const res = await fetch('/api/auth/session-max-age', {
        method: 'POST',
        headers: localeFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ days: next }),
      })
      const data = (await res.json()) as { error?: string; days?: number }
      if (res.ok) {
        if (typeof data.days === 'number') setSessionMaxAgeDays(data.days)
        flash({ kind: 'ok', text: translate('policy.sessionSaved', { days: next }, locale), owner: 'sessionMaxAge' })
      } else {
        flash({ kind: 'error', text: data.error ?? translate('common.updateFailed', undefined, locale), owner: 'sessionMaxAge' })
      }
    } catch {
      flash({ kind: 'error', text: translate('common.updateFailed', undefined, locale), owner: 'sessionMaxAge' })
    } finally {
      setAuthBusy(false)
    }
  }, [flash, setSessionMaxAgeDays, locale])

  const changeUsername = useCallback(async () => {
    setAuthBusy(true)
    try {
      const res = await fetch('/api/auth/change-username', {
        method: 'POST',
        headers: localeFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ newUsername, currentPassword: usernamePassword }),
      })
      const data = (await res.json()) as { error?: string; username?: string }
      if (res.ok) {
        setNewUsername('')
        setUsernamePassword('')
        if (typeof data.username === 'string') setUsername(data.username)
        flash({ kind: 'ok', text: translate('username.ok', undefined, locale), owner: 'username' })
      } else {
        flash({ kind: 'error', text: data.error ?? translate('common.updateFailed', undefined, locale), owner: 'username' })
      }
    } catch {
      flash({ kind: 'error', text: translate('common.updateFailed', undefined, locale), owner: 'username' })
    } finally {
      setAuthBusy(false)
    }
  }, [newUsername, usernamePassword, flash, setUsername, locale])

  return (
    <div className="dsh-wsa-wrap">
      <header className="dsh-wsa-header">
        <h1 className="dsh-wsa-title">{t('section.title')}</h1>
        <p className="dsh-wsa-subtitle">{t('section.subtitle')}</p>
      </header>

      <div
        className="dsh-wsa-tabs"
        role="tablist"
        aria-label={t('tabs.ariaLabel')}
        onKeyDown={handleTabKeyDown}
      >
        <button
          ref={accountTabRef}
          id="dsh-wsa-tab-account"
          type="button"
          role="tab"
          aria-selected={activeTab === 'account'}
          aria-controls="dsh-wsa-panel-account"
          tabIndex={activeTab === 'account' ? 0 : -1}
          className="dsh-wsa-tab"
          onClick={() => setActiveTab('account')}
        >
          {t('tabs.account')}
        </button>
        <button
          ref={accessTabRef}
          id="dsh-wsa-tab-access"
          type="button"
          role="tab"
          aria-selected={activeTab === 'access'}
          aria-controls="dsh-wsa-panel-access"
          tabIndex={activeTab === 'access' ? 0 : -1}
          className="dsh-wsa-tab"
          onClick={() => setActiveTab('access')}
        >
          {t('tabs.remote')}
        </button>
        <button
          ref={systemTabRef}
          id="dsh-wsa-tab-system"
          type="button"
          role="tab"
          aria-selected={activeTab === 'system'}
          aria-controls="dsh-wsa-panel-system"
          tabIndex={activeTab === 'system' ? 0 : -1}
          className="dsh-wsa-tab"
          onClick={() => setActiveTab('system')}
        >
          <span>{t('tabs.updates')}</span>
          {(hasUpdate || hasDshUpdate) && (
            <span className="dsh-wsa-tab-new" aria-label={t('tabs.newBadgeAria')}>NEW</span>
          )}
          {restartAttention && (
            <span className="dsh-wsa-tab-dot" aria-label={t('tabs.restartDotAria')} title={t('tabs.restartDotAria')} />
          )}
        </button>
        <button
          ref={logsTabRef}
          id="dsh-wsa-tab-logs"
          type="button"
          role="tab"
          aria-selected={activeTab === 'logs'}
          aria-controls="dsh-wsa-panel-logs"
          tabIndex={activeTab === 'logs' ? 0 : -1}
          className="dsh-wsa-tab"
          onClick={() => setActiveTab('logs')}
        >
          {t('tabs.logs')}
        </button>
      </div>

      {/* All panels stay mounted (toggled with `hidden`) so UpdateCard and
          RestartCard consume their prefetches immediately on first open, the
          NEW badge appears on Tab 2 right away, and switching tabs preserves
          expanded release notes, restart-attention, and loaded logs state. */}
      <div
        id="dsh-wsa-panel-account"
        role="tabpanel"
        aria-labelledby="dsh-wsa-tab-account"
        hidden={activeTab !== 'account'}
        className="dsh-wsa-panel"
      >
        {needsRegistration && (
          <div className="dsh-wsa-notice dsh-wsa-notice--error dsh-wsa-notice--callout" role="alert">
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
              <NoticeIcon kind="error" />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span className="dsh-wsa-notice-title">{t('account.needsAdminTitle')}</span>
                <span>{t('account.needsAdminDesc')}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => { window.location.href = '/login' }}
              className="dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm"
            >
              {t('account.goRegister')}
            </button>
          </div>
        )}

        {!needsRegistration && (
          <section className="dsh-wsa-group">
            <h2 className="dsh-wsa-group-title">{t('account.groupTitle')}</h2>
            <div className="dsh-wsa-list">
              <div className="dsh-wsa-row-stack">
                <div className="dsh-wsa-row-main">
                  <div className="dsh-wsa-row-body">
                    {/* The identity line exists only once a read answered: while
                        the state is unknown there is no name to show, and the
                        "管理员" fallback would itself be an unfounded claim. */}
                    <div className="dsh-wsa-row-label">
                      {!statusUnknown
                        ? signedIn
                          ? t('account.statusLoggedIn', { username: username ?? t('account.adminFallback') })
                          : t('account.statusAdmin', { username: username ?? t('account.adminFallback') })
                        : t('account.statusLabel')}
                    </div>
                    <p className="dsh-wsa-row-desc">
                      {failed
                        ? t('account.statusLoadFailed')
                        : statusUnknown
                          ? t('account.statusLoading')
                          : signedIn
                            ? t('account.statusAuthedDesc')
                            : signedOut
                              ? t('account.statusUnauthedDesc')
                              : t('account.statusLoopbackDesc')}
                    </p>
                  </div>
                  {!statusUnknown && signedIn && (
                    <div className="dsh-wsa-row-control">
                      <div className="dsh-wsa-popover-anchor">
                        <button
                          type="button"
                          onClick={() => setConfirmingSignOut(true)}
                          disabled={busy}
                          className="dsh-wsa-btn dsh-wsa-btn--danger-outline dsh-wsa-btn--sm"
                        >
                          {t('account.logout')}
                        </button>
                        {confirmingSignOut && (
                          <div
                            role="alertdialog"
                            aria-label={t('account.logoutConfirmAria')}
                            className="dsh-wsa-popover dsh-wsa-popover--right"
                          >
                            <div aria-hidden="true" className="dsh-wsa-popover-arrow" />
                            <div className="dsh-wsa-popover-text">
                              {t('account.logoutConfirmText')}
                            </div>
                            <div className="dsh-wsa-popover-actions">
                              <button
                                type="button"
                                onClick={() => setConfirmingSignOut(false)}
                                disabled={busy}
                                className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                              >
                                {t('common.cancel')}
                              </button>
                              <button
                                type="button"
                                onClick={() => void signOut()}
                                disabled={busy}
                                className="dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm"
                              >
                                {t('account.logoutConfirmBtn')}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                  {!statusUnknown && signedOut && (
                    <div className="dsh-wsa-row-control">
                      <button
                        type="button"
                        onClick={() => { window.location.href = '/login' }}
                        className="dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm"
                      >
                        {t('account.goLogin')}
                      </button>
                    </div>
                  )}
                </div>
                {notice?.owner === 'account' && (
                  <div
                    className={`dsh-wsa-notice ${notice.kind === 'ok' ? 'dsh-wsa-notice--success' : 'dsh-wsa-notice--error'}`}
                    role={notice.kind === 'ok' ? 'status' : 'alert'}
                  >
                    <NoticeIcon kind={notice.kind} />
                    <span>{notice.text}</span>
                  </div>
                )}
              </div>

              <div className="dsh-wsa-row-stack dsh-wsa-row-stack--disclosure">
                <button
                  type="button"
                  onClick={() => setExpanded(expanded === 'username' ? null : 'username')}
                  disabled={busy}
                  aria-expanded={expanded === 'username'}
                  className="dsh-wsa-disclosure-row"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    width: '100%',
                    margin: 0,
                    padding: '14px 16px',
                    border: 0,
                    boxShadow: 'none',
                    background: 'transparent',
                    textAlign: 'left',
                    appearance: 'none',
                  }}
                >
                  <span
                    className="dsh-wsa-row-body"
                    style={{ flex: 1, minWidth: 0, alignItems: 'flex-start', textAlign: 'left' }}
                  >
                    <span className="dsh-wsa-row-label">{t('username.title')}</span>
                    <span className="dsh-wsa-row-desc">{t('username.desc')}</span>
                  </span>
                  <span
                    className="dsh-wsa-disclosure-chevron"
                    aria-hidden="true"
                    style={{ marginLeft: 'auto', flexShrink: 0 }}
                  >
                    <Chevron up={expanded === 'username'} />
                  </span>
                </button>
                {expanded === 'username' && (
                  <form
                    className="dsh-wsa-inline-form"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void changeUsername()
                    }}
                  >
                    <label className="dsh-wsa-field">
                      {t('username.newLabel')}
                      <input
                        type="text"
                        value={newUsername}
                        onChange={(event) => setNewUsername(event.target.value)}
                        autoComplete="username"
                        className="dsh-wsa-input"
                      />
                    </label>
                    <label className="dsh-wsa-field">
                      {t('username.currentPwdLabel')}
                      <input
                        type="password"
                        value={usernamePassword}
                        onChange={(event) => setUsernamePassword(event.target.value)}
                        autoComplete="current-password"
                        className="dsh-wsa-input"
                      />
                    </label>
                    <div className="dsh-wsa-form-actions">
                      <button
                        type="submit"
                        disabled={busy}
                        className="dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm"
                      >
                        {t('username.submit')}
                      </button>
                    </div>
                  </form>
                )}
                {notice?.owner === 'username' && (
                  <div
                    className={`dsh-wsa-notice ${notice.kind === 'ok' ? 'dsh-wsa-notice--success' : 'dsh-wsa-notice--error'}`}
                    role={notice.kind === 'ok' ? 'status' : 'alert'}
                  >
                    <NoticeIcon kind={notice.kind} />
                    <span>{notice.text}</span>
                  </div>
                )}
              </div>

              <div className="dsh-wsa-row-stack dsh-wsa-row-stack--disclosure">
                <button
                  type="button"
                  onClick={() => setExpanded(expanded === 'password' ? null : 'password')}
                  disabled={busy}
                  aria-expanded={expanded === 'password'}
                  className="dsh-wsa-disclosure-row"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    width: '100%',
                    margin: 0,
                    padding: '14px 16px',
                    border: 0,
                    boxShadow: 'none',
                    background: 'transparent',
                    textAlign: 'left',
                    appearance: 'none',
                  }}
                >
                  <span
                    className="dsh-wsa-row-body"
                    style={{ flex: 1, minWidth: 0, alignItems: 'flex-start', textAlign: 'left' }}
                  >
                    <span className="dsh-wsa-row-label">{t('password.title')}</span>
                    <span className="dsh-wsa-row-desc">{t('password.desc')}</span>
                  </span>
                  <span
                    className="dsh-wsa-disclosure-chevron"
                    aria-hidden="true"
                    style={{ marginLeft: 'auto', flexShrink: 0 }}
                  >
                    <Chevron up={expanded === 'password'} />
                  </span>
                </button>
                {expanded === 'password' && (
                  <form
                    className="dsh-wsa-inline-form"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void changePassword()
                    }}
                  >
                    <label className="dsh-wsa-field">
                      {t('password.currentLabel')}
                      <input
                        type="password"
                        value={oldPassword}
                        onChange={(event) => setOldPassword(event.target.value)}
                        autoComplete="current-password"
                        className="dsh-wsa-input"
                      />
                    </label>
                    <label className="dsh-wsa-field">
                      {t('password.newLabel')}
                      <input
                        type="password"
                        value={newPassword}
                        onChange={(event) => setNewPassword(event.target.value)}
                        autoComplete="new-password"
                        className="dsh-wsa-input"
                      />
                    </label>
                    <label className="dsh-wsa-field">
                      {t('password.confirmLabel')}
                      <input
                        type="password"
                        value={confirm}
                        onChange={(event) => setConfirm(event.target.value)}
                        autoComplete="new-password"
                        className="dsh-wsa-input"
                      />
                    </label>
                    <div className="dsh-wsa-form-actions">
                      <button
                        type="submit"
                        disabled={busy}
                        className="dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm"
                      >
                        {t('password.submit')}
                      </button>
                    </div>
                  </form>
                )}
                {notice?.owner === 'password' && (
                  <div
                    className={`dsh-wsa-notice ${notice.kind === 'ok' ? 'dsh-wsa-notice--success' : 'dsh-wsa-notice--error'}`}
                    role={notice.kind === 'ok' ? 'status' : 'alert'}
                  >
                    <NoticeIcon kind={notice.kind} />
                    <span>{notice.text}</span>
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        <section className="dsh-wsa-group">
          <h2 className="dsh-wsa-group-title">{t('policy.groupTitle')}</h2>
          <div className="dsh-wsa-list">
            <div className="dsh-wsa-row-stack">
              <div className="dsh-wsa-row-main">
                <div className="dsh-wsa-row-body">
                  <div className="dsh-wsa-row-label">{t('policy.loopbackTitle')}</div>
                  <p className="dsh-wsa-row-desc">
                    {needsRegistration
                      ? t('policy.loopbackNeedsAdmin')
                      : loopbackLoginCheck === undefined
                        ? t('policy.loopbackLoading')
                        : t('policy.loopbackDesc')}
                  </p>
                </div>
                <div className="dsh-wsa-row-control">
                  <label
                    className={`dsh-wsa-switch${loopbackLoginCheck === true ? ' is-on' : ''}${busy || loopbackLoginCheck === undefined ? ' is-disabled' : ''}`}
                    aria-label={t('policy.loopbackTitle')}
                  >
                    <input
                      type="checkbox"
                      checked={loopbackLoginCheck === true}
                      disabled={busy || loopbackLoginCheck === undefined}
                      onChange={(event) => void toggleLoopbackLoginCheck(event.target.checked)}
                      className="dsh-wsa-switch-input"
                    />
                    <span className="dsh-wsa-switch-thumb" aria-hidden="true" />
                  </label>
                </div>
              </div>
              {notice?.owner === 'policy' && (
                <div
                  className={`dsh-wsa-notice ${notice.kind === 'ok' ? 'dsh-wsa-notice--success' : 'dsh-wsa-notice--error'}`}
                  role={notice.kind === 'ok' ? 'status' : 'alert'}
                >
                  <NoticeIcon kind={notice.kind} />
                  <span>{notice.text}</span>
                </div>
              )}
            </div>

            <div className="dsh-wsa-row-stack">
              <div className="dsh-wsa-row-main">
                <div className="dsh-wsa-row-body">
                  <div className="dsh-wsa-row-label">{t('policy.challengeTitle')}</div>
                  <p className="dsh-wsa-row-desc">
                    {t('policy.challengeDesc')}
                  </p>
                  {(needsRegistration || slideVerification === undefined) && (
                    <p className="dsh-wsa-row-hint">
                      {needsRegistration ? t('policy.challengeNeedsAdmin') : t('policy.challengeLoading')}
                    </p>
                  )}
                </div>
                <div className="dsh-wsa-row-control">
                  <label
                    className={`dsh-wsa-switch${slideVerification === true ? ' is-on' : ''}${busy || slideVerification === undefined ? ' is-disabled' : ''}`}
                    aria-label={t('policy.challengeTitle')}
                  >
                    <input
                      type="checkbox"
                      checked={slideVerification === true}
                      disabled={busy || slideVerification === undefined}
                      onChange={(event) => void toggleSlideVerification(event.target.checked)}
                      className="dsh-wsa-switch-input"
                    />
                    <span className="dsh-wsa-switch-thumb" aria-hidden="true" />
                  </label>
                </div>
              </div>
              {notice?.owner === 'challenge' && (
                <div
                  className={`dsh-wsa-notice ${notice.kind === 'ok' ? 'dsh-wsa-notice--success' : 'dsh-wsa-notice--error'}`}
                  role={notice.kind === 'ok' ? 'status' : 'alert'}
                >
                  <NoticeIcon kind={notice.kind} />
                  <span>{notice.text}</span>
                </div>
              )}
            </div>

            {!needsRegistration && (
              <div className="dsh-wsa-row-stack">
                <div className="dsh-wsa-row-main">
                  <div className="dsh-wsa-row-body">
                    <div className="dsh-wsa-row-label">{t('policy.sessionTitle')}</div>
                    <p className="dsh-wsa-row-desc">
                      {t('policy.sessionDesc')}
                    </p>
                  </div>
                  <div className="dsh-wsa-row-control">
                    {sessionMaxAgeDays === undefined ? (
                      <span className="dsh-wsa-row-desc">{t('policy.sessionLoading')}</span>
                    ) : (
                      <span className="dsh-wsa-select-wrap">
                        <select
                          aria-label={t('policy.sessionTitle')}
                          value={sessionMaxAgeDays}
                          disabled={busy}
                          onChange={(event) => void saveSessionMaxAge(Number(event.target.value))}
                          className="dsh-wsa-select"
                        >
                          {SESSION_MAX_AGE_CHOICES.map((days) => (
                            <option key={days} value={days}>{t('policy.sessionDays', { days })}</option>
                          ))}
                        </select>
                        <span className="dsh-wsa-select-chevron" aria-hidden="true">
                          <Chevron up={false} />
                        </span>
                      </span>
                    )}
                  </div>
                </div>
                {notice?.owner === 'sessionMaxAge' && (
                  <div
                    className={`dsh-wsa-notice ${notice.kind === 'ok' ? 'dsh-wsa-notice--success' : 'dsh-wsa-notice--error'}`}
                    role={notice.kind === 'ok' ? 'status' : 'alert'}
                  >
                    <NoticeIcon kind={notice.kind} />
                    <span>{notice.text}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      <div
        id="dsh-wsa-panel-access"
        role="tabpanel"
        aria-labelledby="dsh-wsa-tab-access"
        hidden={activeTab !== 'access'}
        className="dsh-wsa-panel"
      >
        <RemoteAccessPanel
          active={activeTab === 'access'}
          registrationPending={needsRegistration}
        />
      </div>

      <div
        id="dsh-wsa-panel-system"
        role="tabpanel"
        aria-labelledby="dsh-wsa-tab-system"
        hidden={activeTab !== 'system'}
        className="dsh-wsa-panel"
      >
        <UpdateCard
          takePrefetch={takeUpdatePrefetch}
          disabled={busy}
          onBusyChange={setUpdateBusy}
          onRestartAttention={setRestartAttention}
          onUpdateAvailable={setHasUpdate}
        />

        <DshUpgradeCard
          takePrefetch={takeDshUpgradePrefetch}
          disabled={busy}
          onBusyChange={setDshUpgradeBusy}
          onUpdateAvailable={setHasDshUpdate}
        />

        <RestartCard
          takePrefetch={takeRestartStatusPrefetch}
          disabled={busy}
          onBusyChange={setRestartBusy}
          attention={restartAttention}
        />
      </div>

      <div
        id="dsh-wsa-panel-logs"
        role="tabpanel"
        aria-labelledby="dsh-wsa-tab-logs"
        hidden={activeTab !== 'logs'}
        className="dsh-wsa-panel"
      >
        <LogsCard active={activeTab === 'logs'} />
      </div>

      {/* Static identity for issue reports: the version is the running server's
          (read from its own package.json), not a build-time copy, and the
          repository link shows a GitHub mark + name instead of the URL.
          Rendered only once the read answered. */}
      {about !== undefined && (about.version !== undefined || about.repository !== undefined) && (
        <footer className="dsh-wsa-footer">
          <span className="dsh-wsa-footer-meta">
            {about.version !== undefined ? t('about.version', { version: about.version }) : 'dsh-web-startup-auth'}
          </span>
          {about.repository !== undefined && (
            <a
              href={about.repository}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t('about.githubAria')}
              className="dsh-wsa-link"
            >
              <GitHubMark />
              GitHub
            </a>
          )}
        </footer>
      )}
    </div>
  )
}

/**
 * Register the auth section once the `settings.section` declaration is on
 * the ledger. The label is a plain string (no locale dependency).
 *
 * Note: 0.1.2 dropped the client-runtime aggregate type and the `slots`
 * Context member is not re-declared by any package we depend on, so the
 * service is read through a narrow structural assertion (cordis proxies the
 * property at runtime; the `inject` set above is what guarantees it).
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const disposeLocale = attachClientLocale(ctx as unknown as {
    get?: (name: string) => unknown
    on?: (event: string, listener: (snapshot: { active?: string }) => void) => (() => void) | void
  })
  if (typeof (ctx as unknown as { effect?: (fn: () => () => void, label?: string) => void }).effect === 'function') {
    (ctx as unknown as { effect: (fn: () => () => void, label?: string) => void }).effect(() => disposeLocale, 'dsh-web-startup-auth: locale')
  }
  const slots = (ctx as unknown as { slots?: ClientSlotRegistrar }).slots
  if (slots !== undefined) {
    slots.inject('settings.section', () => slots.register({
      name: 'settings.section',
      id: SECTION_ID,
      order: 100,
      label: () => translate('section.label'),
    }, AuthSection))
    registerRemoteConnectionTakeover(slots, RemoteConnectionTakeover, (slot, error) => {
      console.warn(`[dsh-web-startup-auth] 官方“远程连接”接管注册失败（${slot}）：`, error)
    })
  }
  installAuthNavIcon()
  // The takeover panel can be the first settings view a browser ever opens,
  // so its stylesheet must not depend on AuthSection having mounted.
  ensureSettingsStyles()
}
