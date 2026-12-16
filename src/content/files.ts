import { ask, sendChunk } from '../shared/protocol'
import {
  chunkSize,
  decode,
  encode,
  fileLimit,
  totalLimit,
  sha256,
  type FileRef,
  type Packet,
} from '../shared/model'

export function resolveFiles<T extends { name: string; type?: string; mime?: string }>(
  files: T[],
  items: string[],
  replay = false,
): T[] {
  if (!items.length) return []
  const used = new Set<T>()
  const matches = items.map((label) => {
    const raw = label
      .toLowerCase()
      .trim()
      .replace(/^(?:remove\s+|移除\s*|删除\s*)/i, '')
    // Only a replay into a verified empty composer can accept collision suffixes.
    const name = replay ? raw.replace(/\s*\(\d+\)(?=\.[a-z0-9]+(?:\s|$))/g, '') : raw
    const candidates = files.filter((f) => {
      const base = f.name.toLowerCase()
      const stem = base.replace(/\.[a-z0-9]+$/i, '')
      const exact = (value: string, filename: string) =>
        value === filename || value.startsWith(filename + ' ') || value.startsWith(filename + '\n')
      if (exact(raw, base) || exact(name, base)) return true
      if (!stem) return false
      if (name === stem || name.endsWith('\n' + stem)) return true
      return (f.type || f.mime)?.startsWith('image/') && exact(name, stem + '.webp')
    })
    if (candidates.length === 1 && !used.has(candidates[0]!)) {
      used.add(candidates[0]!)
      return candidates[0]!
    }
    return undefined
  })
  for (let i = 0; i < items.length; i++)
    if (!matches[i]) {
      const images = files.filter((f) => !used.has(f) && (f.type || f.mime)?.startsWith('image/'))
      if (
        images.length === 1 &&
        files.length === items.length &&
        (!items[i] || /^(remove attachment|remove image|image|移除附件)$/i.test(items[i]!))
      ) {
        matches[i] = images[0]!
        used.add(images[0]!)
      }
    }
  if (matches.some((f) => !f)) throw Error('附件无法逐一确认')
  return matches as T[]
}
export async function stageFiles(id: string, files: File[]) {
  if (files.some((f) => f.size > fileLimit) || files.reduce((s, f) => s + f.size, 0) > totalLimit)
    throw Error('单文件上限 25 MB，合计 50 MB')
  const refs: FileRef[] = []
  for (const file of files) {
    const data = await file.arrayBuffer()
    const ref = { sha: await sha256(data), name: file.name, size: file.size, mime: file.type }
    for (let offset = 0; offset < Math.max(1, file.size); offset += chunkSize)
      await sendChunk(id, ref, offset, encode(new Uint8Array(data.slice(offset, offset + chunkSize))))
    refs.push(ref)
  }
  return refs
}
export async function readFiles(packet: Packet) {
  const files: File[] = []
  for (const ref of packet.files) {
    const bytes = new Uint8Array(ref.size)
    for (let offset = 0; offset < ref.size; offset += chunkSize) {
      const data = await ask<string>({ type: 'read', id: packet.id, sha: ref.sha, offset })
      bytes.set(decode(data), offset)
    }
    if ((await sha256(bytes.buffer)) !== ref.sha) throw Error('附件校验失败')
    files.push(new File([bytes], ref.name, { type: ref.mime }))
  }
  return files
}
