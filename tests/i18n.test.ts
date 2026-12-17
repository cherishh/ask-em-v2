import { resolveFiles } from '../src/content/files'
import { readFileSync } from 'node:fs'
import { afterEach, expect, it } from 'vitest'
import { catalogs, issueText, setLanguage, t } from '../src/i18n'
import { resolveLocale } from '../src/i18n/locale'
import { nativeTitle } from '../src/shared/conversations'

afterEach(() => setLanguage('auto'))
it('uses browser language variants, respects manual selection, and falls back to English', () => {
  for (const browser of ['zh_HK', 'zh-MO', 'zh-Hant', 'zh-TW'])
    expect(resolveLocale('auto', browser)).toBe('zh-TW')
  for (const browser of ['zh', 'zh-SG', 'zh-Hans-HK']) expect(resolveLocale(undefined, browser)).toBe('zh-CN')
  expect(resolveLocale('auto', 'es-419')).toBe('es')
  expect(resolveLocale('auto', 'ja-JP')).toBe('ja')
  expect(resolveLocale('auto', 'ko-KR')).toBe('ko')
  expect(resolveLocale('es', 'zh-CN')).toBe('es')
  expect(resolveLocale('invalid', 'fr')).toBe('en')
})
it('covers popup labels, extension metadata and all interpolation parameters in every language', () => {
  const html = ['popup', 'archive']
    .map((name) => readFileSync('src/entrypoints/' + name + '/index.html', 'utf8'))
    .join('')
  for (const [, key] of html.matchAll(/data-(?:text|tip|label)="([^"]+)"/g))
    expect(catalogs.en).toHaveProperty(key!)
  for (const [locale, messages] of Object.entries(catalogs)) {
    const metadata = JSON.parse(
      readFileSync(`public/_locales/${locale.replace('-', '_')}/messages.json`, 'utf8'),
    )
    expect(metadata.description.message).toBeTruthy()
    expect(Object.keys(messages).sort()).toEqual(Object.keys(catalogs.en).sort())
    for (const [key, text] of Object.entries(messages)) {
      expect(text.trim()).toBeTruthy()
      expect(text.match(/{[^}]+}/g), locale + ' ' + key).toEqual(
        catalogs.en[key as keyof typeof catalogs.en].match(/{[^}]+}/g),
      )
    }
  }
})
it('keeps native titles literal and localizes stored failure messages at display time', () => {
  setLanguage('es')
  expect(t('removeRecent', '$& <title>')).toContain('$& <title>')
  expect(issueText('目标已有草稿，已保留')).toBe(catalogs.es.draft)
  expect(issueText('HTTP 503')).toBe('HTTP 503')
  for (const title of ['新對話', '新しいチャット', '새 채팅', 'Nuevo chat'])
    expect(nativeTitle(title)).toBeUndefined()
})

it('verifies translated attachment labels against the files instead of relying on their order', () => {
  const pdf = { name: 'paper.pdf' },
    image = { name: 'image.png' }
  for (const label of [
    'Remove paper.pdf',
    '移除 paper.pdf',
    '刪除 paper.pdf',
    'paper.pdf 삭제',
    'paper.pdf を削除',
    'Quitar paper.pdf',
  ]) {
    expect(resolveFiles([image, pdf], [label])).toEqual([pdf])
  }
  expect(() => resolveFiles([pdf], ['otro.pdf を削除'])).toThrow()
})
