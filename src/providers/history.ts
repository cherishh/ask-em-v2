import type { Extract } from '../content/history'
import { validImages } from '../archive/chatgpt-inputs'
import { gunzipSync } from 'fflate'
import { norm } from '../shared/model'

// The adapters return only user-visible text. Never forward full responses, tools,
// hidden reasoning blocks, account metadata or URLs from transport envelopes.
type JsonMap = Record<string, unknown>
const obj = (v: unknown): JsonMap => (v && typeof v === 'object' ? (v as JsonMap) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const at = (v: unknown, ...path: number[]) => path.reduce<unknown>((a, n) => list(a)[n], v)

function gptInputs(m: JsonMap) {
  const attachments = list(obj(m.metadata).attachments).map(obj)
  if (!attachments.length || attachments.length > 100) return
  const pointers = list(obj(m.content).parts)
    .filter((part) => typeof part !== 'string')
    .map(obj)
  const images = attachments.map(({ id, source, name, size, width, height, mime_type }) => {
    if (
      source !== 'local' ||
      typeof id !== 'string' ||
      !/^[\w-]{1,150}$/.test(id) ||
      attachments.filter((a) => a.id === id).length !== 1
    )
      return null
    const matches = pointers.filter(
      (p) => p.content_type === 'image_asset_pointer' && p.asset_pointer === 'sediment://' + id,
    )
    const ptr = matches[0]
    if (
      !ptr ||
      matches.length !== 1 ||
      ptr.size_bytes !== size ||
      ptr.width !== width ||
      ptr.height !== height
    )
      return null
    return { name, size, width, height, mime: mime_type }
  })
  return validImages(images)
}

export function gptHistory(data: unknown, id: string) {
  const root = obj(data)
  if (root.conversation_id !== id || root.is_temporary_chat) return []
  const answer: Extract[] = []
  let prior: Extract | undefined
  for (const value of list(root.messages)) {
    const m = obj(value),
      role = obj(m.author).role,
      c = obj(m.content)
    const text = list(c.parts)
      .filter((p) => typeof p === 'string')
      .join('\n')
    if (role === 'user') {
      prior = { key: str(m.id), question: text, answer: '' }
      const inputs = gptInputs(m)
      if (inputs) prior.inputs = inputs
      if (prior.key) answer.push(prior)
    } else if (
      prior &&
      role === 'assistant' &&
      c.content_type === 'text' &&
      m.recipient !== 'python' &&
      (!m.channel || m.channel === 'final') &&
      (!m.recipient || m.recipient === 'all') &&
      !obj(m.metadata).is_visually_hidden_from_conversation
    ) {
      prior.answer = text
      prior.files = list(obj(m.metadata).content_references)
        .map(obj)
        .filter((f) => f.type === 'file' && str(f.id) && str(f.name))
        .map((f) => ({
          id: str(f.id),
          name: str(f.name),
          offset: typeof f.start_idx === 'number' ? f.start_idx : undefined,
        }))
      if (!prior.files.length) delete prior.files
    }
  }
  return answer.filter((row) => row.answer || row.files?.length || row.inputs?.length)
}
export function geminiHistory(raw: string, id: string) {
  const result: Extract[] = []
  for (const line of raw.split('\n')) {
    if (!line.startsWith('[[') || !line.includes(id)) continue
    try {
      for (const wrapper of list(JSON.parse(line))) {
        const payload = str(at(wrapper, 2))
        if (at(wrapper, 0) !== 'wrb.fr' || !payload.includes(id)) continue
        for (const turn of list(at(JSON.parse(payload), 0))) {
          const question = str(at(turn, 2, 0, 0)),
            answer = str(at(turn, 3, 0, 0, 1, 0))
              .replace(/https?:\/\/googleusercontent\.com\/image_generation_content\/[^\s)]+/g, '')
              .trim()
          const key = str(at(turn, 0, 1)).replace(/^r_/, '')
          if (question && answer) result.push({ question, answer, key: key || undefined })
        }
      }
    } catch {
      continue
    }
  }
  return result
}
// Bounded reader for length-delimited fields in the observed Claude timeline.
function bytesFor(bytes: Uint8Array, wanted: number) {
  let i = 0
  const values: Uint8Array[] = []
  function variable() {
    let n = 0
    for (let shift = 0; shift < 70; shift += 7) {
      const b = bytes[i++]
      if (b === undefined) break
      n += (b & 127) * 2 ** shift
      if (b < 128) return n
    }
    throw Error('invalid varint')
  }
  while (i < bytes.length) {
    const tag = variable(),
      field = Math.floor(tag / 8)
    if (!field) throw Error('invalid field')
    switch (tag % 8) {
      case 0:
        variable()
        break
      case 1:
        i += 8
        break
      case 2: {
        const n = variable()
        if (field === wanted && values.length < 2000) values.push(bytes.subarray(i, i + n))
        i += n
        break
      }
      case 5:
        i += 4
        break
      default:
        throw Error('unknown field')
    }
    if (i > bytes.length) throw Error('invalid length')
  }
  return values
}
export function claudeFrame(frame: Uint8Array, id: string): string[] {
  if (frame.length < 5 || frame[0]! > 1) return []
  try {
    let bytes = frame.subarray(5)
    if (frame[0] === 1) {
      if (
        bytes.length < 8 ||
        new DataView(bytes.buffer, bytes.byteOffset).getUint32(bytes.length - 4, true) > 6_000_000
      )
        return []
      bytes = gunzipSync(bytes)
    }
    const decode = new TextDecoder()
    if (!decode.decode(bytes).includes(id)) return []
    const body = bytesFor(bytesFor(bytes, 1)[0]!, 1)[0]!
    return bytesFor(body, 5).flatMap((v) => bytesFor(v, 9).map((t) => decode.decode(t)))
  } catch {
    return []
  }
}
export function matchClaude(blocks: string[], questions: string[]): Extract[] {
  const result: Extract[] = []
  for (const question of questions) {
    const i = blocks.findIndex((t) => norm(t) === norm(question))
    if (i < 0 || !blocks[i + 1] || blocks.filter((t) => norm(t) === norm(question)).length !== 1) continue
    // Skip uncertain multi-block answers: an adjacent block may be a tool result.
    const answer = blocks[i + 1]
    if (blocks[i + 2] && !questions.some((q) => norm(q) === norm(blocks[i + 2]!))) continue
    if (answer && answer !== question) result.push({ question, answer })
  }
  return result
}
