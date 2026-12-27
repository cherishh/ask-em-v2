import { fileLimit } from '../shared/model'

export type ChatImage = { name: string; mime: string; size: number; width: number; height: number }
export type ChatInputs = (ChatImage | null)[]

// Keep indexes, including unsupported files. Missing one attachment must
// neither disable another nor shift it into a different attachment's slot.
export function validImages(raw: unknown): ChatInputs | undefined {
  if (!Array.isArray(raw) || !raw.length || raw.length > 100) return
  const images = raw.map((item): ChatImage | null => {
    if (!item) return null
    const { name, mime, size, width, height } = item
    if (
      typeof name !== 'string' ||
      !name ||
      name.length > 255 ||
      /[\\/\u0000-\u001f]/.test(name) ||
      raw.filter((other) => other?.name === name).length !== 1 ||
      typeof mime !== 'string' ||
      !/^image\/(png|jpeg|webp|gif|avif)$/.test(mime) ||
      ![size, width, height].every((n) => Number.isSafeInteger(n) && n > 0) ||
      size > fileLimit ||
      width * height > 16 * 1024 * 1024
    )
      return null
    return { name, mime, size, width, height }
  })
  return images.some(Boolean) ? images : undefined
}
