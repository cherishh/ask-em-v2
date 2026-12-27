import { decode, fileLimit } from '../shared/model'

// The caller must scope the search to the approved native user turn.
// Avoid logos, input attachments, sidebar thumbnails and neighboring replies.
export function generatedImages(provider: 'chatgpt' | 'gemini', question: Element) {
  if (provider === 'chatgpt') {
    if (!question.matches('[data-accepted-prompt-id]')) return []
    const turn = question.closest('[data-turn-transcript]')
    if (!turn || turn.querySelectorAll('[data-accepted-prompt-id]').length !== 1) return []
    return Array.from(
      turn.querySelectorAll<HTMLImageElement>(
        '[data-response-body] [data-testid="generated-image-preview"] img, ' +
          '[data-response-body] img[data-first-frame="true"][src^="data:image/"]',
      ),
    ).filter((img) => !question.contains(img) && img.closest('[data-turn-transcript]') === turn)
  }
  if (!question.matches('user-query')) return []
  const turn = question.parentElement
  if (!turn || turn.querySelectorAll('user-query').length !== 1) return []
  return Array.from(
    turn.querySelectorAll<HTMLImageElement>(
      'model-response generated-image img,model-response single-image img',
    ),
  ).filter((img) => img.closest('model-response')?.parentElement === turn)
}

type Snapshot =
  | { source: 'blob' | 'pixels'; bytes: Blob; width: number; height: number }
  | { source: 'missing'; reason: 'unloaded' | 'changed' | 'oversize' | 'unreadable' }

// No network requests to remote URLs. A displayed blob URL may already have
// been revoked. Drawing the decoded image can still work in that case.
export async function captureImage(img: HTMLImageElement, blobOnly = false): Promise<Snapshot> {
  const { currentSrc: src, naturalWidth: width, naturalHeight: height } = img
  if (!src || !img.complete || !width || !height || !img.isConnected)
    return { source: 'missing', reason: 'unloaded' }
  const parent = img.parentElement
  const page = location.href
  const current = () =>
    location.href === page &&
    img.isConnected &&
    img.parentElement === parent &&
    img.complete &&
    img.currentSrc === src &&
    img.naturalWidth === width &&
    img.naturalHeight === height
  const changed = { source: 'missing', reason: 'changed' } as const
  // ChatGPT embeds the first frame of a browser preview as a JPEG. Keep
  // those exact bytes, without fetching a URL or re-encoding the pixels.
  if (!blobOnly && img.dataset.firstFrame === 'true' && src.startsWith('data:image/')) {
    const header = /^data:image\/(jpe?g|png|webp);base64,/i.exec(src)
    if (header && src.length <= Math.ceil(fileLimit / 3) * 4 + header[0].length) {
      try {
        const type = 'image/' + header[1]!.toLowerCase().replace(/^jpg$/, 'jpeg')
        const bytes = new Blob([decode(src.slice(header[0].length))], { type })
        if (bytes.size && bytes.size <= fileLimit && current())
          return { source: 'blob', bytes, width, height }
      } catch {
        // A nonstandard data URL can still have readable pixels.
      }
    }
  }
  if (src.startsWith('blob:' + location.origin + '/')) {
    try {
      const res = await fetch(src, { signal: AbortSignal.timeout(4000), redirect: 'error' })
      if (Number(res.headers.get('content-length')) > fileLimit) {
        await res.body?.cancel()
      } else if (res.ok && /^image\/(png|jpeg|webp|gif|avif)$/i.test(res.headers.get('content-type') ?? '')) {
        const bytes = await res.blob()
        if (!current()) return changed
        if (bytes.size && bytes.size <= fileLimit) {
          const bitmap = await createImageBitmap(bytes)
          const match = bitmap.width === width && bitmap.height === height
          bitmap.close()
          if (!current()) return changed
          if (match) return { source: 'blob', bytes, width, height }
        }
      }
    } catch {
      // Fall through to the rendered pixels, including for revoked URLs.
    }
  }
  if (!current()) return changed
  if (blobOnly) return { source: 'missing', reason: 'unreadable' }
  if (width * height > 16 * 1024 * 1024) return { source: 'missing', reason: 'oversize' }
  const canvas = document.createElement('canvas')
  try {
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.drawImage(img, 0, 0)
      const bytes = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve))
      if (!current()) return changed
      if (bytes?.size) {
        if (bytes.size > fileLimit) return { source: 'missing', reason: 'oversize' }
        return { source: 'pixels', bytes, width, height }
      }
    }
  } catch {
    // Tainted canvases cannot be read. Do not request broader permissions.
  } finally {
    canvas.width = canvas.height = 0
  }
  return { source: 'missing', reason: 'unreadable' }
}
