import { attachmentName } from '../providers/labels'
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
  verified?: ReadonlyMap<number, T>,
): T[] {
  if (!items.length) return []
  const used = new Set<T>()
  const matches = items.map((label, index) => {
    const original = verified?.get(index)
    if (original) {
      if (used.has(original)) throw Error('附件无法逐一确认')
      used.add(original)
      return original
    }
    const raw = attachmentName(label.toLowerCase().trim())
    // Only a replay into a verified empty composer can accept collision suffixes.
    const name = replay ? raw.replace(/\s*\(\d+\)(?=\.[a-z0-9]+(?:\s|$))/g, '') : raw
    const candidates = files.filter((f) => {
      const base = f.name.toLowerCase()
      const stem = base.replace(/\.[a-z0-9]+$/i, '')
      const exact = (value: string, filename: string) =>
        value === filename || value.startsWith(filename + ' ') || value.startsWith(filename + '\n')
      if (exact(raw, base) || exact(name, base)) return true
      if (!stem) return false
      // Gemini shows "PDF\nreport" next to an unlabeled report.png.
      // A visible PDF badge disambiguates the shared stem.
      if (name === 'pdf\n' + stem) return base.endsWith('.pdf')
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
        (!items[i] ||
          /^(remove attachment|remove image|image|移除附件|移除圖片|移除图片|画像を削除|添付ファイルを削除|이미지 삭제|첨부파일 삭제|(?:quitar|eliminar) (?:imagen|archivo adjunto))$/i.test(
            items[i]!,
          ))
      ) {
        matches[i] = images[0]!
        used.add(images[0]!)
      }
    }
  if (matches.some((f) => !f)) throw Error('附件无法逐一确认')
  return matches as T[]
}

// Only files captured by a trusted user event are eligible for sending. A
// preview can identify one of those files, never supply its own payload.
export async function resolveSourceFiles(
  files: File[],
  labels: string[],
  previewImage?: (index: number) => Promise<Blob> | undefined,
) {
  try {
    return resolveFiles(files, labels)
  } catch (error) {
    if (!previewImage || labels.length > files.length) throw error
    const images = files.filter((f) => f.type.startsWith('image/') && f.size > 0 && f.size <= fileLimit)
    if (!images.length) throw error
    const verified = new Map<number, File>()
    const digests = new Map<File, Promise<string>>()
    await Promise.all(
      labels.map(async (_, i) => {
        const preview = await previewImage(i)
        if (!preview?.type.startsWith('image/')) return
        const candidates = images.filter((f) => f.size === preview.size)
        if (!candidates.length) throw error
        const hash = await sha256(await preview.arrayBuffer())
        for (const file of candidates) {
          if (!digests.has(file)) digests.set(file, file.arrayBuffer().then(sha256))
          if ((await digests.get(file)) !== hash) continue
          if (verified.has(i)) throw error
          verified.set(i, file)
        }
        if (!verified.has(i)) throw error
      }),
    )
    if (!verified.size) throw error
    return resolveFiles(files, labels, false, verified)
  }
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
