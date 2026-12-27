import { fileLimit, totalLimit } from '../shared/model'
import { captureImage } from './images'

export type ChatImage = { name: string; mime: string; size: number; width: number; height: number }

// Both the page-world history reader and the isolated script check the
// complete set. Never certify a single thumbnail from a multi-file prompt.
export function validImages(raw: unknown): ChatImage[] | undefined {
  if (!Array.isArray(raw) || !raw.length || raw.length > 16) return
  const names = new Set<string>()
  const images: ChatImage[] = []
  let total = 0
  for (const item of raw) {
    if (!item) return
    const { name, mime, size, width, height } = item
    if (
      typeof name !== 'string' ||
      !name ||
      name.length > 255 ||
      /[\\/\u0000-\u001f]/.test(name) ||
      names.has(name) ||
      typeof mime !== 'string' ||
      !/^image\/(png|jpeg|webp|gif|avif)$/.test(mime) ||
      ![size, width, height].every((n) => Number.isSafeInteger(n) && n > 0) ||
      size > fileLimit ||
      width * height > 16 * 1024 * 1024
    )
      return
    total += size
    if (total > totalLimit) return
    names.add(name)
    images.push({ name, mime, size, width, height })
  }
  return images
}

export function chatImageNodes(question: Element, inputs: ChatImage[]) {
  const nodes = Array.from(question.querySelectorAll<HTMLImageElement>('button[aria-haspopup] img'))
  if (nodes.length !== inputs.length) return
  const matched: HTMLImageElement[] = []
  for (const ref of inputs) {
    const img = nodes.find((node) => node.alt === ref.name)
    if (
      !img ||
      !img.complete ||
      img.naturalWidth !== ref.width ||
      img.naturalHeight !== ref.height ||
      !img.currentSrc.startsWith('blob:' + location.origin + '/') ||
      img.closest('[data-accepted-prompt-id]') !== question
    )
      return
    matched.push(img)
  }
  return matched
}

// Only same-origin blob bytes matching the native upload qualify. A canvas
// copy, a resized thumbnail or a renamed file cannot vouch for an input.
export async function readChatImages(nodes: HTMLImageElement[], inputs: ChatImage[]) {
  const files: File[] = []
  for (const [i, ref] of inputs.entries()) {
    const image = nodes[i]
    if (!image) return
    const result = await captureImage(image, true)
    if (
      result.source !== 'blob' ||
      result.bytes.size !== ref.size ||
      result.bytes.type !== ref.mime ||
      result.width !== ref.width ||
      result.height !== ref.height
    )
      return
    files.push(new File([result.bytes], ref.name, { type: ref.mime }))
  }
  return files
}
