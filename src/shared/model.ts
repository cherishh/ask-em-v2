import type { Language } from '../i18n/locale'
export const home = {
  chatgpt: 'https://chatgpt.com/',
  claude: 'https://claude.ai/new',
  gemini: 'https://gemini.google.com/app',
  deepseek: 'https://chat.deepseek.com/',
  manus: 'https://manus.im/app',
}
export const labels = {
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
  manus: 'Manus',
}
export type Provider = keyof typeof home
export const providers = Object.keys(home) as Provider[]
// Keep saved positions when supported sites are added or removed.
export function orderedProviders(saved?: unknown): Provider[] {
  const known = Array.isArray(saved) ? saved.filter((p): p is Provider => providers.includes(p)) : []
  return [...new Set([...known, ...providers])]
}
export const siteMatches = providers.map((p) => new URL(home[p]).origin + '/*')
export function providerAt(origin: string) {
  return providers.find((p) => new URL(home[p]).origin === origin)
}

const routes: Record<Provider, { blank: RegExp; thread: RegExp }> = {
  chatgpt: { blank: /^$/, thread: /^\/c\/([a-zA-Z0-9_-]+)$/ },
  claude: { blank: /^(?:\/new)?$/, thread: /^\/chat\/([a-zA-Z0-9_-]+)$/ },
  gemini: { blank: /^\/(?:u\/\d+\/)?app$/, thread: /^\/(?:u\/\d+\/)?app\/([a-zA-Z0-9_-]+)$/ },
  deepseek: { blank: /^$/, thread: /^\/a\/chat\/s\/([a-zA-Z0-9_-]+)$/ },
  manus: { blank: /^\/app$/, thread: /^\/app\/([a-zA-Z0-9_-]{16,64})$/ },
}
export type Thread = { provider: Provider; id: string; url: string }
export type Page = { provider: Provider; thread?: Thread; url: string }

// ChatGPT briefly uses a percent-encoded placeholder before the first real
// conversation ID. Never treat it as a thread, a destination or an archive key.
export function isChatGPTTransition(raw: string) {
  const u = new URL(raw)
  return (
    u.origin === 'https://chatgpt.com' &&
    !u.hash &&
    !u.searchParams.has('temporary-chat') &&
    !u.searchParams.has('incognito') &&
    /^\/c\/local-chatgpt(?:%3a|:)[\w-]+\/?$/i.test(u.pathname)
  )
}

export function identify(raw: string): Page | undefined {
  const u = new URL(raw)
  const provider = providerAt(u.origin)
  if (!provider || u.searchParams.get('temporary-chat') === 'true' || u.hash) return
  const path = u.pathname.replace(/\/$/, '')
  const { blank, thread } = routes[provider]
  const url = u.origin + (path || '/')
  if (blank.test(path)) return { provider, url }
  const id = thread.exec(path)?.[1]
  if (id) return { provider, url, thread: { provider, id, url } }
}
export type FileRef = { sha: string; name: string; mime: string; size: number }
export type Part =
  | { type: 'text'; text: string }
  | { type: 'file'; file: FileRef }
  | {
      type: 'image' | 'audio' | 'video' | 'link' | 'unknown'
      label: string
      href?: string
      availability?: 'reference'
      offset?: number
      slot?: string
    }
  | { type: 'code' | 'table' | 'math'; text: string; language?: string }
export type Turn = {
  key: string
  question: string
  answer: string
  parts: Part[]
  busy: boolean
  hasUploads?: boolean
}
export type Member = { group: string; thread: Thread; first: string }
export type Group = {
  id: string
  members: Partial<Record<Provider, Member>>
  last: Provider[]
  // Local navigation metadata. Existing groups and cloud restores may lack it.
  activeAt?: number
  primary?: Provider
  title?: string
  titleFrom?: Provider
}
// Only a blank composer can start a new destination. A missing or stale
// membership on an existing thread must never fall back to a provider home.
export function availableTargets(provider: Provider, thread?: Thread, group?: Group) {
  if (thread && !sameThread(thread, group?.members[provider]?.thread)) return []
  return providers.filter((p) => p !== provider && (!thread || !!group?.members[p]?.thread))
}

export const attemptLifetime = 60 * 60 * 1000
export type Packet = { id: string; text: string; files: FileRef[] }
export type Intent = {
  destination?: string
  newChat: boolean
  thread: Thread
  turn: string
  targets: Provider[]
  payload: Packet
  issue?: string
}
export type Outcome = 'confirmed' | 'unsent' | 'uncertain'
export type Result = { outcome: Outcome; reason?: string; thread?: Thread; turn?: string }
export type Appearance = 'auto' | 'light' | 'dark'
export type Settings = {
  enabled: boolean
  defaults: Provider[]
  providerOrder?: Provider[]
  appearance?: Appearance
  language?: Language
}
export const initial: Settings = { enabled: true, defaults: [] }
export const fileLimit = 25 * 1024 * 1024
export const totalLimit = 50 * 1024 * 1024
export const chunkSize = 384 * 1024
export const norm = (s: string) =>
  s
    .normalize()
    .replace(/[\s\u200B]+/g, ' ')
    .trim()
export function sameThread(a?: Thread, b?: Thread) {
  return (
    !!a &&
    !!b &&
    a.provider === b.provider &&
    a.id === b.id &&
    new URL(a.url).origin === new URL(b.url).origin &&
    new URL(a.url).pathname.replace(/\/$/, '') === new URL(b.url).pathname.replace(/\/$/, '')
  )
}
export const sha256 = async (data: string | ArrayBuffer) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', typeof data === 'string' ? new TextEncoder().encode(data) : data),
    ),
  )
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')
export const threadKey = (thread: Thread) =>
  sha256(thread.provider + '|' + new URL(thread.url).pathname.replace(/\/$/, ''))

export function encode(bytes: Uint8Array) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}
export const decode = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
export const message = (e: unknown) => (e instanceof Error ? e.message : '操作失败')
