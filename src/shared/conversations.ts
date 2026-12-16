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
  if (/^(new (?:chat|conversation|task)|新对话|新会话|新聊天|新任务|开启新对话|https?:\/\/.*)$/i.test(text))
    return
  return Array.from(text).slice(0, 100).join('')
}

export function originOf(group: Group): Provider {
  return group.primary ?? Object.values(group.members)[0]?.thread.provider ?? providers[0]!
}

export function groupTitle(group: Group) {
  if (group.title) return group.title
  const name = labels[originOf(group)]
  if (!group.activeAt) return name + ' 对话'
  return (
    name +
    ' · ' +
    new Date(group.activeAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  )
}

export function relativeTime(at: number, now = Date.now()) {
  const minutes = Math.floor((now - at) / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return minutes + ' 分钟前'
  if (minutes < 1440) return Math.floor(minutes / 60) + ' 小时前'
  if (minutes < 7 * 1440) return Math.floor(minutes / 1440) + ' 天前'
  return new Date(at).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })
}
