/**
 * Takeover panel for the official “Remote connection” settings section.
 *
 * Replacing the official content slot keeps the official navigation entry
 * visible while this package owns the remote-access flow. The official
 * Device management extension is shadowed in its list slot by
 * `EmptyRemoteConnectionExtension`; this component stays purely presentational.
 * Its unlock button temporarily exposes the official panel for the current
 * page view; re-locking is handled by the slot registrar when the section
 * unmounts.
 */

import { useEffect } from 'react'
import type { ReactElement } from 'react'
import { t as translate, useUiLocale, type UiLocale } from './i18n.ts'

/** Props supplied by the slot registration to the takeover panel. */
export interface RemoteConnectionTakeoverProps {
  /** Dispose the takeover registrations and show the official panel. */
  onUnlock?: () => void
}

/** Props supplied by the slot registration to the lifecycle sentinel. */
export interface TakeoverSectionSentinelProps {
  /** Re-arm the takeover once the official settings section unmounts. */
  onLeave?: () => void
}

/**
 * Pure presentational view for the takeover notice (hook-free for direct tests).
 */
export function RemoteConnectionTakeoverView({
  onUnlock,
  locale,
}: RemoteConnectionTakeoverProps & { locale?: UiLocale } = {}): ReactElement {
  const t = (key: Parameters<typeof translate>[0]) => translate(key, undefined, locale)
  return (
    <section
      className="dsh-wsa-rc-takeover"
      aria-labelledby="dsh-wsa-rc-takeover-title"
    >
      <span className="dsh-wsa-rc-takeover-icon" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <rect x="5" y="10" width="14" height="10" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="12" cy="15" r="1.2" fill="currentColor" />
        </svg>
      </span>
      <div className="dsh-wsa-rc-takeover-body">
        <h2 id="dsh-wsa-rc-takeover-title" className="dsh-wsa-rc-takeover-title">
          {t('takeover.title')}
        </h2>
        <p className="dsh-wsa-rc-takeover-copy">
          {t('takeover.copy')}
        </p>
        <p className="dsh-wsa-rc-takeover-note">
          {t('takeover.note')}
        </p>
        <div className="dsh-wsa-rc-takeover-actions">
          <button
            type="button"
            className="dsh-wsa-btn dsh-wsa-btn--sm dsh-wsa-btn--warn-outline"
            onClick={() => onUnlock?.()}
            disabled={onUnlock === undefined}
          >
            {t('takeover.unlock')}
          </button>
          <span className="dsh-wsa-rc-takeover-hint">{t('takeover.hint')}</span>
        </div>
      </div>
    </section>
  )
}

/**
 * Render the takeover notice in place of the official Remote connection panel.
 * @param props - invoked when the owner chooses the temporary unlock action.
 * @returns The visible substitution for the official settings content.
 */
export function RemoteConnectionTakeover({ onUnlock }: RemoteConnectionTakeoverProps = {}): ReactElement {
  const locale = useUiLocale()
  return <RemoteConnectionTakeoverView onUnlock={onUnlock} locale={locale} />
}

/**
 * Invisible extension that stays mounted while the official Remote connection
 * section is visible, including after unlocking. Leaving the section (switching
 * settings tabs or closing settings) runs the effect cleanup, which re-arms the
 * takeover for the next visit.
 * @param props - re-arm callback supplied by the slot registration.
 * @returns nothing; this entry only observes the section lifecycle.
 */
export function TakeoverSectionSentinel({ onLeave }: TakeoverSectionSentinelProps = {}): null {
  useEffect(() => () => { onLeave?.() }, [onLeave])
  return null
}
