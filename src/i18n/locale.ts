export const languages = {
  en: 'English',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  ko: '한국어',
  ja: '日本語',
  es: 'Español',
} as const

export type Locale = keyof typeof languages
export type Language = Locale | 'auto'

export function resolveLocale(preference: unknown, browser: string): Locale {
  if (typeof preference === 'string' && Object.hasOwn(languages, preference)) return preference as Locale
  const [base, ...parts] = browser.toLowerCase().split(/[-_]/)
  if (base === 'zh') {
    if (parts.includes('hans')) return 'zh-CN'
    return parts.some((part) => ['hant', 'hk', 'mo', 'tw'].includes(part)) ? 'zh-TW' : 'zh-CN'
  }
  if (base === 'es' || base === 'ja' || base === 'ko') return base
  return 'en'
}
