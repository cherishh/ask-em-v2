import en from './en'
import zhCN from './zh-CN'
import zhTW from './zh-TW'
import ja from './ja'
import ko from './ko'
import es from './es'
import { resolveLocale, type Locale, type Language } from './locale'

export type Key = keyof typeof en
export const catalogs = { en, 'zh-CN': zhCN, 'zh-TW': zhTW, ja, ko, es } satisfies Record<
  Locale,
  Record<Key, string>
>

// Each popup and isolated content script has its own UI language. The provider page can use another one.
const browser = globalThis.chrome?.i18n?.getUILanguage() ?? 'en'
export let locale = resolveLocale('auto', browser)
const changes = new EventTarget()
export function onLanguageChange(fn: () => void) {
  changes.addEventListener('change', fn)
}
export function setLanguage(preference?: Language) {
  const next = resolveLocale(preference, browser)
  if (locale === next) return
  locale = next
  changes.dispatchEvent(new Event('change'))
}
export function t(key: Key, value?: string | number): string {
  const text = catalogs[locale][key]
  return value === undefined ? text : text.replace('{value}', () => String(value))
}

// Keep persisted failure messages and log classification stable. Translate only when rendering.
const issues = new Map<string, Key>(Object.entries(zhCN).map(([key, text]) => [text, key as Key]))
for (const message of ['会话已变更', '会话已切换', '来源会话已变更']) issues.set(message, 'changed')
for (const message of ['文件超限', '单个文件不能超过 25 MB', '附件总量超过 50 MB'])
  issues.set(message, 'fileLimit')
issues.set('附件无法逐一确认', 'filesUnknown')
issues.set('未确认提交', 'sourceUnconfirmed')
export function issueText(reason: string) {
  if (/^HTTP \d{3}$/.test(reason)) return reason
  return t(issues.get(reason) ?? 'unknown')
}
