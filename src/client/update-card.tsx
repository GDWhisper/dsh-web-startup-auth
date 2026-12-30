/**
 * Update card for the settings panel ("远程&认证" tab).
 *
 * Reads the three protected `/api/plugin-update/*` endpoints through
 * `PluginUpdateClient` and never swaps files itself: the server runs
 * `pnpm add` in the profile directory, and a successful upgrade asks the user
 * to restart `dsh web` via the existing "服务控制" card. Release notes are remote text,
 * rendered by a tiny React-element markdown pass — never
 * `dangerouslySetInnerHTML`.
 */

import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { getUiLocale, t as translate, useT, useUiLocale, type UiLocale } from './i18n.ts'
import type { PluginReleaseNotes, PluginUpdateState } from '../update.ts'
import {
  PluginUpdateClient,
  isSafeHttpUrl,
  pickReleaseLanguage,
} from './update-store.ts'

/** Prefetch carrier shape matching `Prefetch<T>` in `src/client/index.tsx`. */
export type UpdateFetchResult = { body?: PluginUpdateState } | { failed: true }

export type UpdatePrefetch = {
  settled?: UpdateFetchResult
  pending?: Promise<UpdateFetchResult>
}

export type UpdateCardProps = {
  /** One-shot prefetch taker created at module load in `src/client/index.tsx`. */
  takePrefetch: () => UpdatePrefetch
  /** Whether another section action is currently busy. */
  disabled: boolean
  /** Reports when this card starts or stops holding the tab-wide busy lock. */
  onBusyChange: (busy: boolean) => void
  /** Tells the sibling service-control card to highlight its restart button. */
  onRestartAttention: (attention: boolean) => void
  /** Reports whether an update is currently available (drives the tab NEW badge). */
  onUpdateAvailable?: (available: boolean) => void
  /** Optional legacy shared card wrapper style from `AuthSection`. */
  cardStyle?: CSSProperties
  /** Optional legacy shared button base style from `AuthSection`. */
  buttonStyle?: CSSProperties
}

const client = new PluginUpdateClient()

/** Which version's release notes the card should show, per state. */
function releaseNoteVersion(update: PluginUpdateState): string | undefined {
  switch (update.status) {
    case 'available':
    case 'applying':
      return update.latest ?? update.installed
    case 'applied':
    case 'restart-required':
      return update.installed ?? update.latest
    case 'current':
      return update.latest ?? update.current
    case 'failed':
    case 'busy':
      return update.latest
    default:
      return undefined
  }
}

/** One inline run: everything the tiny pass understands, else plain text. */
function inlineNodes(text: string, keyPrefix: string): ReactNode[] {
  const pattern = /\[([^\]]*)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g
  const nodes: ReactNode[] = []
  let last = 0
  let index = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index))
    const [, linkText, href, strong, code] = match
    const key = `${keyPrefix}-${String(index)}`
    if (linkText !== undefined && href !== undefined) {
      nodes.push(isSafeHttpUrl(href)
        ? <a key={key} href={href} target="_blank" rel="noreferrer noopener">{linkText}</a>
        : match[0])
    } else if (strong !== undefined) {
      nodes.push(<strong key={key}>{strong}</strong>)
    } else if (code !== undefined) {
      nodes.push(<code key={key}>{code}</code>)
    }
    last = match.index + match[0].length
    index += 1
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

/** Heading at h4–h6: a release body must not outrank the page it sits in. */
function headingNode(hashes: number, text: string, key: string): ReactNode {
  const level = Math.min(6, Math.max(4, hashes + 2))
  const content = inlineNodes(text, key)
  if (level === 4) return <h4 key={key} style={{ margin: '10px 0 4px', fontSize: 14 }}>{content}</h4>
  if (level === 5) return <h5 key={key} style={{ margin: '8px 0 4px', fontSize: 13 }}>{content}</h5>
  return <h6 key={key} style={{ margin: '8px 0 4px', fontSize: 13 }}>{content}</h6>
}

/** The tiny markdown pass: headings, `- ` lists, blank-line paragraphs. */
function markdownNodes(body: string): ReactNode[] {
  const blocks: ReactNode[] = []
  let paragraph: string[] = []
  let list: string[] = []
  let seq = 0
  const flushParagraph = (): void => {
    if (paragraph.length === 0) return
    const key = `p${String(seq++)}`
    blocks.push(<p key={key} style={{ margin: '6px 0' }}>{inlineNodes(paragraph.join(' '), key)}</p>)
    paragraph = []
  }
  const flushList = (): void => {
    if (list.length === 0) return
    const key = `ul${String(seq++)}`
    blocks.push(<ul key={key} style={{ margin: '6px 0', paddingLeft: 20 }}>
      {list.map((item, i) => <li key={`${key}-${String(i)}`} style={{ margin: '2px 0' }}>
        {inlineNodes(item, `${key}-${String(i)}`)}
      </li>)}
    </ul>)
    list = []
  }
  for (const line of body.split(/\r?\n/)) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading !== null) {
      flushParagraph()
      flushList()
      blocks.push(headingNode(heading[1].length, heading[2], `h${String(seq++)}`))
      continue
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line)
    if (bullet !== null) {
      flushParagraph()
      list.push(bullet[1])
      continue
    }
    if (line.trim() === '') {
      flushParagraph()
      flushList()
      continue
    }
    flushList()
    paragraph.push(line.trim())
  }
  flushParagraph()
  flushList()
  return blocks
}

function describeState(state: PluginUpdateState, locale: UiLocale): { text: string; tone: 'primary' | 'success' | 'error' } {
  switch (state.status) {
    case 'current':
      return { text: translate('update.upToDate', { version: state.latest ?? state.current }, locale), tone: 'success' }
    case 'available':
      return { text: translate('update.available', { latest: state.latest ?? '', current: state.current }, locale), tone: 'primary' }
    case 'applying':
      return { text: translate('update.applying', undefined, locale), tone: 'primary' }
    case 'applied':
    case 'restart-required':
      return { text: translate('update.restartRequired', { version: state.installed ?? state.latest ?? '' }, locale), tone: 'success' }
    case 'source-install':
      return { text: translate('update.sourceInstall', undefined, locale), tone: 'primary' }
    case 'not-installed':
      return { text: translate('update.notInstalled', undefined, locale), tone: 'primary' }
    case 'managed':
      return { text: translate('update.managed', undefined, locale), tone: 'primary' }
    case 'unsupported':
      return { text: translate('update.unsupported', undefined, locale), tone: 'primary' }
    case 'busy':
      return { text: translate('update.busy', undefined, locale), tone: 'error' }
    case 'failed':
      return { text: state.message !== undefined ? translate('update.errorWithMessage', { message: state.message }, locale) : translate('update.error', undefined, locale), tone: 'error' }
  }
}

export function UpdateCard({
  takePrefetch,
  disabled,
  onBusyChange,
  onRestartAttention,
  onUpdateAvailable,
}: UpdateCardProps): ReactElement {
  const locale = useUiLocale()
  const t = useT()
  const [prefetch] = useState(takePrefetch)
  const [state, setState] = useState<PluginUpdateState | undefined>(() => {
    const settled = prefetch.settled
    return settled !== undefined && 'body' in settled && settled.body !== undefined
      ? settled.body
      : undefined
  })
  const [loadFailed, setLoadFailed] = useState<boolean>(() => {
    const settled = prefetch.settled
    return settled !== undefined && !('body' in settled && settled.body !== undefined)
  })
  const [loadError, setLoadError] = useState<string | undefined>(() => {
    const settled = prefetch.settled
    return settled !== undefined && !('body' in settled && settled.body !== undefined)
      ? client.lastError()
      : undefined
  })
  const [checking, setChecking] = useState(false)
  const [confirmApply, setConfirmApply] = useState(false)
  const [notesOpen, setNotesOpen] = useState(false)
  const [notes, setNotes] = useState<PluginReleaseNotes | undefined>(undefined)
  const [notesLoading, setNotesLoading] = useState(false)
  const [notice, setNotice] = useState<string | undefined>(undefined)

  useEffect(() => {
    if (prefetch.settled !== undefined) return
    let cancelled = false
    if (prefetch.pending !== undefined) {
      void prefetch.pending.then((result) => {
        if (cancelled) return
        if ('body' in result && result.body !== undefined) {
          setState(result.body)
          setLoadFailed(false)
          setLoadError(undefined)
        } else {
          setLoadFailed(true)
          setLoadError(client.lastError())
        }
      })
    } else {
      void client.check().then((result) => {
        if (cancelled) return
        if (result !== undefined) {
          setState(result)
          setLoadFailed(false)
          setLoadError(undefined)
        } else {
          setLoadFailed(true)
          setLoadError(client.lastError())
        }
      })
    }
    return () => { cancelled = true }
  }, [prefetch.pending, prefetch.settled])

  useEffect(() => {
    onRestartAttention(state?.status === 'applied' || state?.status === 'restart-required')
  }, [onRestartAttention, state?.status])

  useEffect(() => {
    onUpdateAvailable?.(state?.status === 'available')
    return () => { onUpdateAvailable?.(false) }
  }, [onUpdateAvailable, state?.status])

  const refresh = useCallback(async () => {
    setChecking(true)
    setNotice(undefined)
    setConfirmApply(false)
    try {
      const result = await client.check(true)
      if (result !== undefined) {
        setState(result)
        setLoadFailed(false)
        setLoadError(undefined)
      } else if (state === undefined) {
        setLoadFailed(true)
        setLoadError(client.lastError())
      } else {
        const reason = client.lastError()
        const active = getUiLocale()
        setNotice(reason ? translate('update.loadFailedWithReason', { reason }, active) : translate('update.loadFailed', undefined, active))
      }
    } finally {
      setChecking(false)
    }
  }, [state])

  const apply = useCallback(async (version: string) => {
    setConfirmApply(false)
    setNotice(undefined)
    onBusyChange(true)
    try {
      const result = await client.apply(version)
      if (result !== undefined) setState(result)
    } finally {
      onBusyChange(false)
    }
  }, [onBusyChange])

  const toggleNotes = useCallback(async (version: string) => {
    if (notesOpen) {
      setNotesOpen(false)
      return
    }
    setNotesOpen(true)
    if (notes !== undefined && notes.version === version) return
    setNotesLoading(true)
    try {
      setNotes(await client.releaseNotes(version))
    } finally {
      setNotesLoading(false)
    }
  }, [notes, notesOpen])

  const locked = disabled || checking || state?.status === 'applying'
  const description = state === undefined ? undefined : describeState(state, locale)
  const upgradeable = state?.status === 'available' && typeof state.latest === 'string'
  const noteVersion = state === undefined ? undefined : releaseNoteVersion(state)
  const toneClass = description === undefined
    ? (loadFailed ? 'dsh-wsa-status-text--error' : 'dsh-wsa-status-text--muted')
    : description.tone === 'error'
      ? 'dsh-wsa-status-text--error'
      : description.tone === 'success'
        ? 'dsh-wsa-status-text--success'
        : ''

  return (
    <section className="dsh-wsa-group">
      <div className="dsh-wsa-group-head">
        <h2 className="dsh-wsa-group-title">{t('update.title')}</h2>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={locked}
          className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
        >
          {checking ? t('update.checking') : t('update.check')}
        </button>
      </div>

      <div className="dsh-wsa-list">
        <div className="dsh-wsa-row-stack">
          <div className="dsh-wsa-row-main">
            <div className="dsh-wsa-row-body">
              <div className="dsh-wsa-row-label">{t('update.currentStatus')}</div>
              <p className={`dsh-wsa-row-desc dsh-wsa-status-text ${checking ? 'dsh-wsa-status-text--muted' : toneClass}`}>
                {checking
                  ? t('update.checking')
                  : description === undefined
                    ? (loadFailed
                        ? (loadError ? t('update.loadFailedRetryReason', { reason: loadError }) : t('update.loadFailed'))
                        : t('update.reading'))
                    : description.text}
              </p>
            </div>
            {upgradeable && !confirmApply && (
              <div className="dsh-wsa-row-control">
                <button
                  type="button"
                  onClick={() => setConfirmApply(true)}
                  disabled={locked}
                  className="dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm"
                >
                  {t('update.upgradeTo', { version: state.latest ?? '' })}
                </button>
              </div>
            )}
          </div>

          {upgradeable && confirmApply && (
            <div className="dsh-wsa-confirm-bar">
              <span className="dsh-wsa-confirm-text">{t('update.confirmText')}</span>
              <div className="dsh-wsa-btn-group">
                <button
                  type="button"
                  onClick={() => setConfirmApply(false)}
                  className="dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => void apply(state.latest as string)}
                  disabled={locked}
                  className="dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm"
                >
                  {t('update.confirmBtn')}
                </button>
              </div>
            </div>
          )}
        </div>

        {noteVersion !== undefined && (
          <div className="dsh-wsa-row-stack">
            <div className="dsh-wsa-row-main">
              <div className="dsh-wsa-row-body">
                <div className="dsh-wsa-row-label">{t('update.notesTitle')}</div>
                <p className="dsh-wsa-row-desc">{t('update.notesDesc', { version: noteVersion })}</p>
              </div>
              <div className="dsh-wsa-row-control">
                <button
                  type="button"
                  onClick={() => void toggleNotes(noteVersion)}
                  disabled={checking}
                  aria-expanded={notesOpen}
                  className="dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm"
                >
                  {notesOpen ? t('update.notesHide') : t('update.notesShow')}
                  <svg
                    width={13}
                    height={13}
                    viewBox="0 0 14 14"
                    aria-hidden="true"
                    className={`dsh-wsa-chevron${notesOpen ? ' is-open' : ''}`}
                  >
                    <path d="M3 5 L7 9 L11 5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </div>
            </div>

            {notesOpen && (
              <div className="dsh-wsa-notes-box">
                {notesLoading ? (
                  <span>{t('update.notesLoading')}</span>
                ) : notes !== undefined && notes.version === noteVersion && notes.body !== undefined ? (
                  <>
                    {markdownNodes(pickReleaseLanguage(notes.body, locale))}
                    {notes.truncated === true && (
                      <p style={{ margin: '6px 0 0', fontSize: 12 }}>{t('update.notesTruncated')}</p>
                    )}
                  </>
                ) : (
                  <span>
                    {t('update.notesEmpty')}
                    <a
                      href={(notes?.url !== undefined && isSafeHttpUrl(notes.url) ? notes.url : undefined)
                        ?? `https://github.com/GDWhisper/dsh-web-startup-auth/releases/tag/v${noteVersion}`}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="dsh-wsa-link"
                    >
                      {t('update.notesOpenGithub')}
                    </a>
                    {locale === 'en' ? '.' : '。'}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {notice !== undefined && (
        <div className="dsh-wsa-notice dsh-wsa-notice--error" role="alert">
          <svg className="dsh-wsa-notice-icon" width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.4" />
            <path d="M8 4.8 V8.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="8" cy="11.1" r="0.8" fill="currentColor" />
          </svg>
          <span>{notice}</span>
        </div>
      )}
    </section>
  )
}

/** Prefetch at bundle load, mirroring `startPrefetch` in `src/client/index.tsx`. */
export function startUpdatePrefetch(): () => UpdatePrefetch {
  let inflight: Promise<UpdateFetchResult> | undefined = client.check().then(
    (body): UpdateFetchResult => (body !== undefined ? { body } : { failed: true }),
    (): UpdateFetchResult => ({ failed: true }),
  )

  let settled: UpdateFetchResult | undefined
  void inflight.then((value) => { settled = value })
  return () => {
    const taken: UpdatePrefetch = { settled, pending: inflight }
    settled = undefined
    inflight = undefined
    return taken
  }
}
