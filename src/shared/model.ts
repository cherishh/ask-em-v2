export const home = {
  chatgpt: 'https://chatgpt.com/',
  claude: 'https://claude.ai/new',
  gemini: 'https://gemini.google.com/app',
}
export const labels = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini' }
export type Provider = keyof typeof home
export const providers = Object.keys(home) as Provider[]
export type Thread = { provider: Provider; id: string; url: string }
export type Page = { provider: Provider; thread?: Thread; url: string }

export function identify(raw: string): Page | undefined {
  const u = new URL(raw)
  const provider = providers.find((p) => new URL(home[p]).origin === u.origin)
  if (!provider || u.searchParams.get('temporary-chat') === 'true' || u.hash) return
  const path = u.pathname.replace(/\/$/, '')
  const blank =
    provider === 'gemini'
      ? /^\/(?:u\/\d+\/)?app$/.test(path)
      : provider === 'claude'
        ? !path || path === '/new'
        : !path
  const url = u.origin + u.pathname
  if (blank) return { provider, url }
  const pattern = {
    chatgpt: /^\/c\/([a-zA-Z0-9_-]+)$/,
    claude: /^\/chat\/([a-zA-Z0-9_-]+)$/,
    gemini: /^\/(?:u\/\d+\/)?app\/([a-zA-Z0-9_-]+)$/,
  }[provider]
  const id = pattern.exec(path)?.[1]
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
    }
  | { type: 'code' | 'table' | 'math'; text: string; language?: string }
export type Turn = { key: string; question: string; answer: string; parts: Part[]; busy: boolean }
export type Member = { group: string; thread: Thread; first: string }
export type Group = { id: string; members: Partial<Record<Provider, Member>>; last: Provider[] }
export type Packet = { id: string; text: string; files: FileRef[] }
export type Intent = {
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
  appearance?: Appearance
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
export function encode(bytes: Uint8Array) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}
export const decode = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
export const message = (e: unknown) => (e instanceof Error ? e.message : '操作失败')
