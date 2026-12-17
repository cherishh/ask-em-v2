import { locale, t } from '../i18n'
import { labels, norm, providers, type Group, type Provider } from './model'

// A default tab caption isn't a conversation title. Keep native titles as plain text.
export function nativeTitle(raw: string | undefined) {
  const name =
    '(?:ChatGPT|OpenAI|Claude(?:\\.ai)?|(?:Google )?Gemini(?: (?:Advanced|Pro))?|DeepSeek(?: Chat)?|Manus(?: AI)?)'
  const divider = '\\s+[-–—|·]\\s+'
  const text = norm(raw ?? '')
    .replace(new RegExp('^' + name + divider, 'i'), '')
    .replace(new RegExp(divider + name + '$', 'i'), '')
    .trim()
  if (!text || new RegExp('^' + name + '$', 'i').test(text)) return
  if (
    /^(new (?:chat|conversation|task)|新对话|新会话|新聊天|新任务|开启新对话|新對話|新交談|新任務|新しい(?:チャット|会話|タスク)|새 (?:채팅|대화|작업)|nuevo chat|nueva (?:conversación|tarea)|https?:\/\/.*)$/i.test(
      text,
    )
  )
    return
  return Array.from(text).slice(0, 100).join('')
}

export function originOf(group: Group): Provider {
  return group.primary ?? Object.values(group.members)[0]?.thread.provider ?? providers[0]!
}

export function groupTitle(group: Group) {
  if (group.title) return group.title
  return fallbackTitle(originOf(group), group.activeAt)
}

export function fallbackTitle(provider: Provider, at?: number) {
  const name = labels[provider]
  if (!at) return t('chatTitle', name)
  return name + ' · ' + new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
}

export function relativeTime(at: number, now = Date.now()) {
  const minutes = Math.floor((now - at) / 60000)
  if (minutes < 1) return t('now')
  if (minutes >= 7 * 1440) return new Date(at).toLocaleDateString(locale, { month: 'short', day: 'numeric' })
  const rtf = new Intl.RelativeTimeFormat(locale, {
    style: locale === 'en' || locale === 'es' ? 'short' : 'long',
  })
  if (minutes < 60) return rtf.format(-minutes, 'minute')
  if (minutes < 1440) return rtf.format(-Math.floor(minutes / 60), 'hour')
  return rtf.format(-Math.floor(minutes / 1440), 'day')
}
