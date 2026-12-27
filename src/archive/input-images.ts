import type { Provider } from '../shared/model'
import type { ChatInputs } from './chatgpt-inputs'
import { captureImage } from './images'

// Scope reads to attachment cards inside the native user turn. Never take
// bytes from the composer, another question, an avatar, or a remote URL.
export function inputImages(provider: Provider, question: HTMLElement) {
  let scope: Element | null = question
  if (provider === 'claude') scope = question.closest('[data-turn-key]')
  if (provider === 'manus') scope = question.closest('[data-chat-question-bubble=true]')
  if (provider === 'deepseek') scope = question.closest('.ds-message')
  const selector = {
    chatgpt: 'button[aria-haspopup] img, [data-testid="attachment"] img',
    gemini: 'user-query-file-preview img, button.preview-image-button img',
    claude: '[data-testid="file-thumbnail"] img',
    manus: '[class~="group/attach"] img',
    deepseek: '[data-testid="attachment"] img, [data-testid="file-thumbnail"] img',
  }[provider]
  return Array.from(scope?.querySelectorAll<HTMLImageElement>(selector) ?? [])
}

export function matchInput(nodes: HTMLImageElement[], index: number, inputs?: ChatInputs) {
  const count = Math.max(inputs?.length ?? 0, nodes.length)
  if (!inputs) return { slot: index, count }
  // Reserve the native positions first, then fill unclaimed positions
  // in display order. A later original can replace a previous preview.
  const positions = nodes.map((node) =>
    nodes.filter((n) => n.alt === node.alt).length === 1
      ? inputs.findIndex((ref) => ref?.name === node.alt)
      : -1,
  )
  const position = positions[index]!
  if (position >= 0) return { slot: position, ref: inputs[position], count }
  const free = Array.from({ length: count }, (_, i) => i).filter((i) => !positions.includes(i))
  const offset = positions.slice(0, index).filter((i) => i < 0).length
  return { slot: free[offset]!, count }
}

export async function readInputImage(img: HTMLImageElement, info: ReturnType<typeof matchInput>) {
  if (!img.complete || !img.naturalWidth || !img.naturalHeight) return
  const { ref, slot } = info
  const data = await captureImage(img)
  if (data.source === 'missing') return
  const { width, height, bytes } = data
  const original =
    ref &&
    img.alt === ref.name &&
    data.source === 'blob' &&
    img.currentSrc.startsWith('blob:' + location.origin + '/') &&
    width === ref.width &&
    height === ref.height &&
    bytes.type === ref.mime &&
    bytes.size === ref.size
  if (!original && Math.max(width, height) < 48) return
  const name = original ? ref.name : 'preview-' + (slot + 1) + '.' + bytes.type.split('/')[1]
  return { file: new File([bytes], name, { type: bytes.type }), preview: !original }
}
