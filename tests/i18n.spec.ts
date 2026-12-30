import { describe, expect, it } from 'vitest'
import {
  formatTemplate,
  intlLocaleFor,
  LOCALE_HEADER,
  normalizeLocaleTag,
  parseAcceptLanguage,
  pickText,
  resolveRequestLocale,
} from '../src/i18n.ts'
import {
  attachClientLocale,
  CLIENT_LOCALE_NS,
  EN_MESSAGES,
  getUiLocale,
  localeFetchHeaders,
  SECTION_LABELS,
  setUiLocale,
  t,
  ZH_MESSAGES,
} from '../src/client/i18n.ts'

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map(match => match[1]!).sort()
}

describe('shared i18n helpers', () => {
  it('normalizes zh/en tags and ignores unsupported tags', () => {
    expect(normalizeLocaleTag('zh-CN')).toBe('zh')
    expect(normalizeLocaleTag('zh_HK')).toBe('zh')
    expect(normalizeLocaleTag('en-US')).toBe('en')
    expect(normalizeLocaleTag('fr-FR')).toBeUndefined()
    expect(normalizeLocaleTag('')).toBeUndefined()
    expect(normalizeLocaleTag(undefined)).toBeUndefined()
  })

  it('picks the highest-weight supported language from Accept-Language', () => {
    expect(parseAcceptLanguage('zh-CN,zh;q=0.9,en;q=0.8')).toBe('zh')
    expect(parseAcceptLanguage('en-US;q=0.5,zh-TW;q=0.9')).toBe('zh')
    expect(parseAcceptLanguage('fr-FR,de;q=0.9,en;q=0.7')).toBe('en')
    expect(parseAcceptLanguage('zh-CN;q=0,en;q=0.5')).toBe('en')
    expect(parseAcceptLanguage('ja-JP')).toBeUndefined()
  })

  it('prefers explicit x-dsh-locale over Accept-Language and defaults to zh when absent', () => {
    expect(resolveRequestLocale({
      [LOCALE_HEADER]: 'en',
      'accept-language': 'zh-CN,zh;q=0.9',
    })).toBe('en')
    expect(resolveRequestLocale({
      [LOCALE_HEADER]: 'zh',
      'accept-language': 'en-US',
    })).toBe('zh')
    expect(resolveRequestLocale({ 'accept-language': 'en-GB,en;q=0.9' })).toBe('en')
    expect(resolveRequestLocale({ 'accept-language': 'fr-FR' })).toBe('en')
    expect(resolveRequestLocale({})).toBe('zh')
    // Mixed-case keys, leading empty array entry, and invalid explicit header fallback.
    expect(resolveRequestLocale({ 'X-DSH-Locale': ['', 'en'], 'Accept-Language': 'zh-CN' })).toBe('en')
    expect(resolveRequestLocale({ 'x-dsh-locale': 'fr', 'Accept-Language': 'en-US' })).toBe('en')
    expect(parseAcceptLanguage('en;q=2.0,zh;q=0.9')).toBe('en')
  })

  it('formats templates and picks localized strings', () => {
    expect(formatTemplate('Hello {name}, {count} left', { name: 'Ada', count: 3 })).toBe('Hello Ada, 3 left')
    expect(formatTemplate('Keep {unknown}', {})).toBe('Keep {unknown}')
    expect(pickText('zh', '中文', 'English')).toBe('中文')
    expect(pickText('en', '中文', 'English')).toBe('English')
    expect(intlLocaleFor('zh')).toBe('zh-CN')
    expect(intlLocaleFor('en')).toBe('en-US')
  })
})

describe('client i18n dictionaries', () => {
  it('keeps identical key sets and placeholder sets between en and zh', () => {
    const enKeys = Object.keys(EN_MESSAGES).sort()
    const zhKeys = Object.keys(ZH_MESSAGES).sort()
    expect(zhKeys).toEqual(enKeys)
    for (const key of enKeys as Array<keyof typeof EN_MESSAGES>) {
      expect(ZH_MESSAGES[key].length, `empty zh value for ${key}`).toBeGreaterThan(0)
      expect(EN_MESSAGES[key].length, `empty en value for ${key}`).toBeGreaterThan(0)
      expect(placeholders(ZH_MESSAGES[key]), `placeholder mismatch for ${key}`)
        .toEqual(placeholders(EN_MESSAGES[key]))
    }
  })

  it('keeps the slider puzzle description honest in both languages', () => {
    expect(ZH_MESSAGES['policy.challengeDesc']).toContain('没什么用')
    expect(EN_MESSAGES['policy.challengeDesc'].toLowerCase()).toContain('useless')
  })

  it('recognizes both section labels for nav icon matching', () => {
    expect(SECTION_LABELS).toContain('远程&认证')
    expect(SECTION_LABELS).toContain('Remote & Auth')
  })

  it('binds to an optional host locale service and reacts to locale/change', () => {
    const previous = getUiLocale()
    let registeredNs: string | undefined
    let registeredDicts: Record<string, Record<string, string>> | undefined
    let onChange: ((snapshot: { active?: string }) => void) | undefined
    let disposed = false
    const stop = attachClientLocale({
      get: (name) => name === 'locale'
        ? {
            getLocale: () => ({ active: 'en-US' }),
            register: (ns: string, dicts: Record<string, Record<string, string>>) => {
              registeredNs = ns
              registeredDicts = dicts
              return () => { disposed = true }
            },
          }
        : undefined,
      on: (event, listener) => {
        if (event === 'locale/change') onChange = listener
        return () => { onChange = undefined }
      },
    })
    try {
      expect(registeredNs).toBe(CLIENT_LOCALE_NS)
      expect(Object.keys(registeredDicts ?? {}).sort()).toEqual(['en', 'zh'])
      expect(getUiLocale()).toBe('en')
      expect(t('tabs.remote')).toBe('Remote Access')
      expect(localeFetchHeaders({ 'content-type': 'application/json' })).toEqual({
        'content-type': 'application/json',
        [LOCALE_HEADER]: 'en',
      })

      onChange?.({ active: 'zh-CN' })
      expect(getUiLocale()).toBe('zh')
      expect(t('tabs.remote')).toBe('远程访问')
    } finally {
      stop()
      setUiLocale(previous)
    }
    expect(disposed).toBe(true)
  })
})
