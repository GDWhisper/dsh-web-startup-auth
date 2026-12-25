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
  /** Shared card wrapper style from `AuthSection`. */
  cardStyle: CSSProperties
  /** Shared button base style from `AuthSection`. */
  buttonStyle: CSSProperties
}

const client = new PluginUpdateClient()

const READING_TEXT = '正在读取更新状态…'
const CHECKING_TEXT = '正在检查更新…'
const UPGRADE_BUTTON = '升级'
const CONFIRM_TEXT = '确认升级？将在 profile 目录执行 pnpm add 更新依赖，完成后需重启 dsh web 生效。'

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

function describeState(state: PluginUpdateState): { text: string; tone: 'primary' | 'success' | 'error' } {
  switch (state.status) {
    case 'current':
      return { text: `当前已是最新版本 v${state.latest ?? state.current}`, tone: 'success' }
    case 'available':
      return { text: `发现新版本 v${state.latest ?? ''}（当前 v${state.current}）`, tone: 'primary' }
    case 'applying':
      return { text: '正在升级插件…', tone: 'primary' }
    case 'applied':
    case 'restart-required':
      return { text: `已安装 v${state.installed ?? state.latest ?? ''}，请点击「重启 dsh web」使新版本生效`, tone: 'success' }
    case 'source-install':
      return { text: '当前为本地源码/链接安装，请在终端自行更新并重启', tone: 'primary' }
    case 'not-installed':
      return { text: '未检测到已安装的插件包', tone: 'primary' }
    case 'managed':
      return { text: '当前插件由宿主托管，无法在此升级', tone: 'primary' }
    case 'unsupported':
      return { text: '当前宿主不支持插件内升级，请手动更新', tone: 'primary' }
    case 'busy':
      return { text: '宿主正忙，请稍后重试', tone: 'error' }
    case 'failed':
      return { text: state.message !== undefined ? `更新检查失败：${state.message}` : '更新检查失败', tone: 'error' }
  }
}

export function UpdateCard({
  takePrefetch,
  disabled,
  onBusyChange,
  onRestartAttention,
  cardStyle,
  buttonStyle,
}: UpdateCardProps): ReactElement {
  const [prefetch] = useState(takePrefetch)
  const [state, setState] = useState<PluginUpdateState | undefined>(() => {
    const settled = prefetch.settled
    return settled !== undefined && 'body' in settled && settled.body !== undefined
      ? settled.body
      : undefined
  })
  const [checking, setChecking] = useState(false)
  const [confirmApply, setConfirmApply] = useState(false)
  const [notesOpen, setNotesOpen] = useState(false)
  const [notes, setNotes] = useState<PluginReleaseNotes | undefined>(undefined)
  const [notesLoading, setNotesLoading] = useState(false)
  const [notice, setNotice] = useState<string | undefined>(undefined)

  useEffect(() => {
    let active = true
    if (prefetch.pending !== undefined) {
      void prefetch.pending.then((result) => {
        if (!active) return
        if ('body' in result && result.body !== undefined) {
          setState(result.body)
        }
      })
    }
    return () => { active = false }
  }, [prefetch.pending])

  useEffect(() => {
    onRestartAttention(state?.status === 'applied' || state?.status === 'restart-required')
  }, [onRestartAttention, state?.status])

  const refresh = useCallback(async () => {
    setChecking(true)
    setNotice(undefined)
    setConfirmApply(false)
    try {
      const result = await client.check(true)
      if (result !== undefined) setState(result)
      else setNotice('无法读取更新状态，请稍后重试。')
    } finally {
      setChecking(false)
    }
  }, [])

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
  const description = state === undefined ? undefined : describeState(state)
  const upgradeable = state?.status === 'available' && typeof state.latest === 'string'
  const noteVersion = state === undefined ? undefined : releaseNoteVersion(state)
  const simpleButton: CSSProperties = {
    ...buttonStyle,
    padding: '5px 12px',
    fontSize: 13,
    background: 'none',
    borderColor: 'var(--dsw-alias-border-l2, #d9d9d9)',
    color: 'var(--dsw-alias-label-primary, #333)',
    opacity: locked ? 0.5 : 1,
    cursor: locked ? 'default' : 'pointer',
  }

  return (
    <section style={cardStyle}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, margin: 0, color: 'var(--dsw-alias-label-primary, #333)' }}>
          插件升级
        </h2>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={locked}
          style={simpleButton}
        >
          {checking ? CHECKING_TEXT : '检查更新'}
        </button>
      </div>

      <p style={{
        fontSize: 13,
        margin: '10px 0 0',
        color: description?.tone === 'error'
          ? 'var(--dsw-alias-state-error-primary, #d4380d)'
          : description?.tone === 'success'
            ? 'var(--dsw-alias-state-success-primary, #237804)'
            : 'var(--dsw-alias-label-tertiary, #666)',
      }}>
        {description === undefined ? READING_TEXT : description.text}
      </p>

      {state?.status === 'failed' && state.message !== undefined && (
        <p style={{ fontSize: 12, margin: '4px 0 0', color: 'var(--dsw-alias-label-tertiary, #666)' }}>
          {state.message}
        </p>
      )}

      {upgradeable && (
        <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {!confirmApply ? (
            <button
              type="button"
              onClick={() => setConfirmApply(true)}
              disabled={locked}
              style={{
                ...buttonStyle,
                padding: '5px 12px',
                fontSize: 13,
                background: 'var(--dsw-alias-button-info-fill, #4d6bfe)',
                color: '#ffffff',
                opacity: locked ? 0.5 : 1,
                cursor: locked ? 'default' : 'pointer',
              }}
            >
              升级到 v{state.latest}
            </button>
          ) : (
            <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, color: 'var(--dsw-alias-label-primary, #333)' }}>{CONFIRM_TEXT}</span>
              <button
                type="button"
                onClick={() => void apply(state.latest as string)}
                disabled={locked}
                style={{
                  ...buttonStyle,
                  padding: '4px 12px',
                  fontSize: 13,
                  background: 'var(--dsw-alias-state-error-primary, #d4380d)',
                  color: '#ffffff',
                  cursor: locked ? 'default' : 'pointer',
                }}
              >
                确认升级
              </button>
              <button type="button" onClick={() => setConfirmApply(false)} style={simpleButton}>
                取消
              </button>
            </span>
          )}
        </div>
      )}

      {noteVersion !== undefined && (
        <div style={{ marginTop: 10 }}>
          <button
            type="button"
            onClick={() => void toggleNotes(noteVersion)}
            disabled={checking}
            style={{
              background: 'none',
              border: 'none',
              padding: 0,
              fontSize: 13,
              cursor: 'pointer',
              color: 'var(--dsw-alias-link, #4d6bfe)',
              fontFamily: 'inherit',
            }}
          >
            {notesOpen ? '收起发布说明' : '查看发布说明'}
          </button>
          {notesOpen && (
            <div style={{
              marginTop: 8,
              padding: '10px 12px',
              borderRadius: 6,
              background: 'var(--dsw-alias-bg-layer-2, #f7f7f7)',
              fontSize: 13,
              lineHeight: 1.6,
              color: 'var(--dsw-alias-label-primary, #333)',
              maxHeight: 280,
              overflowY: 'auto',
            }}>
              {notesLoading ? (
                <span>正在读取发布说明…</span>
              ) : notes !== undefined && notes.version === noteVersion && notes.body !== undefined ? (
                <>
                  {markdownNodes(pickReleaseLanguage(notes.body, 'zh'))}
                  {notes.truncated === true && <p style={{ margin: '6px 0 0', fontSize: 12 }}>发布说明已截断，完整内容请打开发布页。</p>}
                </>
              ) : (
                <span>
                  暂无发布说明正文，
                  <a
                    href={(notes?.url !== undefined && isSafeHttpUrl(notes.url) ? notes.url : undefined)
                      ?? `https://github.com/GDWhisper/dsh-web-startup-auth/releases/tag/v${noteVersion}`}
                    target="_blank"
                    rel="noreferrer noopener"
                    style={{ color: 'var(--dsw-alias-link, #4d6bfe)' }}
                  >
                    前往 GitHub 发布页
                  </a>
                  。
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {notice !== undefined && (
        <p style={{ fontSize: 13, margin: '8px 0 0', color: 'var(--dsw-alias-state-error-primary, #d4380d)' }}>
          {notice}
        </p>
      )}
    </section>
  )
}

/** Prefetch at bundle load, mirroring `startPrefetch` in `src/client/index.tsx`. */
export function startUpdatePrefetch(): () => UpdatePrefetch {
  let inflight: Promise<UpdateFetchResult> | undefined = client.check().then(
    (body): UpdateFetchResult => ({ body }),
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
