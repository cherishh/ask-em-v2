// Extract only user-visible outputs from an already loaded conversation.
// Transient download locations stay in the tab, never in a Turn or the outbox.
import type { Extract } from '../content/history'
import { fileLimit } from '../shared/model'

type ObjectMap = Record<string, unknown>
const obj = (v: unknown): ObjectMap => (v && typeof v === 'object' ? (v as ObjectMap) : {})
const rows = (v: unknown) => (Array.isArray(v) ? v.map(obj) : [])
const str = (v: unknown) => (typeof v === 'string' ? v : '')
export type Download = { name: string; url: string; size: number; id?: string; mime?: string }
export type Artifact = { name: string; content: string }

function published(blocks: ObjectMap[]) {
  const files = new Map<string, string>()
  const result: Artifact[] = []
  const success = new Set(
    blocks
      .filter((b) => b.type === 'tool_result' && b.is_error === false)
      .map((b) => str(b.tool_use_id))
      .filter(Boolean),
  )
  for (const b of blocks) {
    if (b.type !== 'tool_use' || !success.has(str(b.id))) continue
    const input = obj(b.input)
    const path = str(input.file_path)
    if (b.name === 'mcp__claude-artifacts__publish_version') {
      const content = str(input.content)
      if (content && content.length < 500000) {
        const html = /^\s*(?:<!doctype html|<html)/i.test(content)
        result.push({ name: html ? 'index.html' : 'artifact.txt', content })
      }
    }
    if (b.name === 'Write' && path) files.set(path, str(input.content))
    if (b.name === 'Edit' && path) {
      const prev = files.get(path),
        old = str(input.old_string)
      if (
        !prev ||
        !old ||
        typeof input.new_string !== 'string' ||
        prev.indexOf(old) === -1 ||
        prev.indexOf(old) !== prev.lastIndexOf(old)
      )
        files.delete(path)
      else
        files.set(
          path,
          prev.replace(old, () => str(input.new_string)),
        )
    }
    if (b.name === 'mcp__claude-artifacts__publish_files') {
      for (const f of rows(input.files)) {
        const name = str(f.path).split('/').pop()
        const content = files.get(str(f.path))
        if (content && content.length < 500000 && name) result.push({ name, content })
      }
    }
  }
  return result
}

export function claudeHistory(raw: unknown, id: string): Extract[] {
  const data = obj(raw)
  if (data.uuid !== id) return []
  const messages = rows(data.chat_messages)
  const text = (m: ObjectMap) =>
    rows(m.content)
      .filter((b) => b.type === 'text')
      .map((b) => str(b.text))
      .join('\n\n') || (m.sender === 'human' ? str(m.text) : '')
  return messages.flatMap((m) => {
    if (m.sender !== 'assistant' || !m.parent_message_uuid) return []
    const user = messages.find((q) => q.sender === 'human' && q.uuid === m.parent_message_uuid)
    if (!user) return []
    return [
      { key: str(user.uuid), question: text(user), answer: text(m), artifacts: published(rows(m.content)) },
    ]
  })
}

export function deepseekHistory(raw: unknown, id: string): Extract[] {
  const data = obj(obj(obj(raw).data).biz_data)
  const session = str(obj(data.chat_session).id) || str(data.chat_session_id)
  if (session && session !== id) return []
  const messages = rows(data.chat_messages)
  return messages.flatMap((m) => {
    if (
      m.role !== 'ASSISTANT' ||
      m.status !== 'FINISHED' ||
      m.incomplete_message ||
      !Number.isSafeInteger(m.message_id)
    )
      return []
    const user = messages.find((q) => q.role === 'USER' && q.message_id === m.parent_id)
    if (!user) return []
    const answer = rows(m.fragments)
      .filter((b) => b.type === 'RESPONSE')
      .map((b) => str(b.content))
      .join('')
    const question =
      rows(user.fragments)
        .filter((b) => b.type === 'REQUEST')
        .map((b) => str(b.content))
        .join('') || str(user.content)
    return answer ? [{ key: String(m.message_id), question, answer }] : []
  })
}

export function downloads(raw: unknown, id: string, chatFile?: string): Download[] {
  const data = obj(raw)
  const candidates = chatFile ? [data] : rows(obj(data.data).files).flatMap((group) => rows(group.raw))
  return candidates.flatMap((f) => {
    const name = str(chatFile ? f.file_name : f.filename)
    const size = Number(chatFile ? f.file_size_bytes : f.contentLength)
    const url = str(chatFile ? f.download_url : f.url)
    if (
      !name ||
      name.length > 255 ||
      /[\\/\u0000-\u001f]/.test(name) ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      size > fileLimit ||
      !url
    )
      return []
    if (!chatFile && !new URL(url).pathname.includes(id)) return []
    return [{ name, size, url, id: chatFile, mime: str(f.contentType) }]
  })
}
