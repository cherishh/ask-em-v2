import { isRemoveLabel } from './labels'
import type { Part, Turn } from '../shared/model'
export const visible = (e: HTMLElement) =>
  e.isConnected && e.offsetWidth > 0 && e.offsetHeight > 0 && getComputedStyle(e).visibility !== 'hidden'
export function elements(selector: string, root: ParentNode = document) {
  return Array.from(root.querySelectorAll<HTMLElement>(selector))
}
export function unique(selector: string, root: ParentNode = document) {
  const matches = elements(selector, root).filter(visible)
  return matches.length === 1 ? matches[0] : undefined
}
export function attachmentButtons(root: HTMLElement) {
  return elements('button[aria-label]', root).filter((e) => isRemoveLabel(e.ariaLabel ?? '') && visible(e))
}
export function label(e: HTMLElement) {
  return [
    e.ariaLabel,
    e.title,
    e.getAttribute('alt'),
    e.innerText,
    document.getElementById(e.getAttribute('aria-describedby') || '')?.textContent,
  ]
    .filter(Boolean)
    .join(' ')
    .trim()
}
export function insert(ed: HTMLElement, text: string) {
  if (!text) return
  ed.focus()
  if (!document.execCommand('insertText', false, text)) throw Error('无法写入编辑器')
}
export function changeFiles(input: HTMLInputElement, files: File[]) {
  if (files.length > 1 && !input.multiple) throw Error('目标只支持单个文件')
  const transfer = new DataTransfer()
  files.forEach((f) => transfer.items.add(f))
  input.files = transfer.files
  input.dispatchEvent(new Event('change', { bubbles: true, composed: true }))
}
export function pasteFiles(ed: HTMLElement, files: File[]) {
  const transfer = new DataTransfer()
  files.forEach((f) => transfer.items.add(f))
  ed.focus()
  ed.dispatchEvent(
    new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true, composed: true }),
  )
}
export function editorText(e: HTMLElement) {
  if (e instanceof HTMLTextAreaElement) return e.value
  // ChatGPT paints suggested follow-ups inside an otherwise empty paragraph.
  // Exclude only the inert widget. Never edit the live composer or ignore a draft.
  if (e.matches('[data-composer-markdown]') && e.childNodes.length === 1) {
    const p = e.firstElementChild
    const widget = '.ProseMirror-widget[inert][aria-hidden=true][contenteditable=false]'
    if (p?.matches('p[data-empty-paragraph=true]') && p.querySelector(widget)) {
      const copy = p.cloneNode(true) as HTMLElement
      for (const node of copy.querySelectorAll(widget)) node.remove()
      if (!copy.textContent?.trim()) return ''
    }
  }
  // Adjacent ProseMirror paragraphs are separate user lines, not blank paragraphs.
  if (e.children.length && Array.from(e.childNodes).every((n) => n.nodeName === 'P')) {
    return Array.from(e.children, (p) => (p as HTMLElement).innerText.replace(/^\n$/, '')).join('\n')
  }
  return e.innerText
}
// content-visibility can skip painting an off-screen message. Limit the
// fallback to its user-authored body, excluding controls and hidden metadata.
export function userText(node: HTMLElement) {
  const visibleText = node.innerText
  if (visibleText.trim() || !node.textContent?.trim()) return visibleText
  const copy = node.cloneNode(true) as HTMLElement
  for (const el of copy.querySelectorAll(
    'script,style,button,svg,[hidden],[aria-hidden=true],user-query-file-preview,[data-testid=file-thumbnail]',
  ))
    el.remove()
  for (const block of copy.querySelectorAll('p,br,li,div')) block.after('\n')
  return copy.textContent?.trim() ?? ''
}
// Keep DOM identity out of messages. A SPA can leave the outgoing transcript
// mounted after updating the URL to a different conversation.
export const turnElement = new WeakMap<Turn, HTMLElement>()
export function turn(key: string, user: HTMLElement, response?: HTMLElement | HTMLElement[] | null): Turn {
  const parts: Part[] = []
  const blocks = Array.isArray(response) ? response : response ? [response] : []
  for (const response of blocks) {
    for (const node of elements(
      'pre,table,math,annotation[encoding="application/x-tex"],img,video,audio,a[href]',
      response,
    ).slice(0, 100)) {
      const block = node.localName
      if (
        block === 'img' &&
        node.matches(
          'a[data-testid="chatgpt-citation"] img, [data-testid="favicon"] img, img[src*="/favicon" i], img[src*="faviconV2" i], [aria-hidden=true] img, img[aria-hidden=true], sources-carousel-inline img',
        )
      )
        continue
      if (block === 'annotation' && node.closest('math')) continue
      if (['pre', 'table', 'math', 'annotation'].includes(block)) {
        const type = block === 'pre' ? 'code' : block === 'table' ? 'table' : 'math'
        const content =
          type === 'math'
            ? (node.querySelector('annotation[encoding="application/x-tex"]') ?? node)
            : type === 'code'
              ? (node.querySelector('code') ?? node)
              : node
        const text = (type === 'table' ? node.innerText : content.textContent || '').slice(0, 16000)
        const language =
          type === 'code' ? content.getAttribute('class')?.match(/language-([a-z0-9_+#-]+)/i)?.[1] : undefined
        parts.push({ type, text, language })
        continue
      }
      const type = ({ IMG: 'image', AUDIO: 'audio', VIDEO: 'video', A: 'link' } as const)[
        node.tagName as 'IMG' | 'AUDIO' | 'VIDEO' | 'A'
      ]
      const part: Part = { type, availability: 'reference', label: label(node).slice(0, 200) }
      if (type === 'link') {
        try {
          const u = new URL((node as HTMLAnchorElement).href)
          if (u.protocol === 'https:') part.href = u.origin + u.pathname
        } catch {}
      }
      parts.push(part)
    }
  }
  const row: Turn = {
    key,
    question: user.innerText,
    answer: blocks.map((b) => b.innerText).join('\n\n'),
    parts,
    busy: blocks.some((b) => {
      const active = '[aria-busy=true],[data-is-streaming=true],[data-message-streaming=true]'
      return !!b.closest(active) || !!b.querySelector(active)
    }),
  }
  if (
    user.querySelector(
      '[data-testid="file-thumbnail"],[data-testid="attachment"],button.preview-image-button,uploader-file-preview,user-query-file-preview,[data-accepted-prompt-id] button[aria-haspopup] img',
    )
  )
    row.hasUploads = true
  turnElement.set(row, user)
  return row
}
export interface Composer {
  ed: HTMLElement
  root: HTMLElement
  button?: HTMLElement
  attachments: string[]
  // Optional local evidence when the provider renames a pasted screenshot.
  previewImage?: (index: number) => Promise<Blob> | undefined
  uploading: boolean
  busy?: boolean
}
export interface Site {
  composer: () => Composer | undefined
  obstructed?: () => boolean
  // A cold tab can display an editable shell before its model is initialized.
  canStartChat?: (c: Composer) => boolean
  hasPendingTurn?: () => boolean
  externalFileInput?: (input: HTMLInputElement) => boolean
  canUpload: (c: Composer) => boolean
  upload: (c: Composer, files: File[]) => void
  turns: () => Turn[]
}
export function composer(
  ed: HTMLElement,
  root: HTMLElement,
  button: HTMLElement | undefined,
  items: HTMLElement[],
): Composer {
  return {
    ed,
    root,
    button,
    // Use the complete remove label before any repeated text from the thumbnail.
    attachments: items.map((item) =>
      item.matches('button') && item.ariaLabel && isRemoveLabel(item.ariaLabel)
        ? item.ariaLabel
        : label(item),
    ),
    uploading: elements('[role=progressbar],mat-spinner,[aria-busy=true]', root).some(visible),
  }
}
export function enabled(button?: HTMLElement): button is HTMLElement {
  return !!button && visible(button) && !button.hasAttribute('disabled') && button.ariaDisabled !== 'true'
}
export function unsafePage() {
  return (
    chrome.extension.inIncognitoContext ||
    new URL(location.href).searchParams.has('incognito') ||
    !!document.querySelector(
      '[data-testid="temporary-chat-label"],chat-window.is-temporary-chat,[data-test-id="temp-chat-button"].temp-chat-on',
    ) ||
    elements('button,a[href*="/login"]').some(
      (x) =>
        /^(log in|sign in|sign up|登录|登入|註冊|ログイン|新規登録|로그인|회원가입|iniciar sesión|registrarse)$/i.test(
          x.textContent?.trim() || '',
        ) && visible(x),
    )
  )
}
export function blockedComposer(c: Composer) {
  return (
    !!c.busy ||
    (c.ed instanceof HTMLTextAreaElement ? c.ed.disabled || c.ed.readOnly : !c.ed.isContentEditable) ||
    !!c.ed.closest('[inert],[aria-disabled=true]') ||
    elements(
      'button[aria-label*="stop" i],button[aria-label*="停止"],button[aria-label*="중지"],button[aria-label^="Detener" i],[data-testid="stop-button"]',
      c.root,
    ).some(visible)
  )
}
