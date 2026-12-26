import { editorText } from '../providers/dom'

// innerText omits browser-generated list markers. Serialize them only for
// outgoing prompts, without changing the live editor or draft/empty checks.
export function promptText(editor: HTMLElement) {
  const text = editorText(editor)
  if (!text.trim() || !editor.querySelector('ol,ul')) return text
  return blocks(editor, '')
}

function blocks(root: HTMLElement, indent: string): string {
  if (!root.querySelector('ol,ul')) return root.innerText.replace(/^\n$/, '')
  const lines: string[] = []
  let inline = ''
  function flush() {
    if (inline.trim()) lines.push(inline)
    inline = ''
  }
  for (const child of root.childNodes) {
    if (child instanceof Text) {
      inline += child.data
      continue
    }
    if (!(child instanceof HTMLElement)) continue
    const display = getComputedStyle(child).display
    if (display !== 'contents' && !child.checkVisibility({ visibilityProperty: true })) continue
    if (child instanceof HTMLBRElement) {
      lines.push(inline)
      inline = ''
    } else if (child instanceof HTMLOListElement || child instanceof HTMLUListElement) {
      flush()
      lines.push(...listLines(child, indent))
    } else if (display === 'inline' && !child.querySelector('ol,ul')) {
      inline += child.innerText
    } else {
      flush()
      lines.push(blocks(child, indent))
    }
  }
  flush()
  return lines.join('\n')
}

function listLines(list: HTMLOListElement | HTMLUListElement, indent: string) {
  const items = Array.from(list.querySelectorAll<HTMLLIElement>(':scope > li'))
  const ordered = list instanceof HTMLOListElement
  const step = ordered && list.reversed ? -1 : 1
  const start = ordered && list.hasAttribute('start') ? list.start : step === -1 ? items.length : 1
  // Quill can store mixed lists as siblings in a single ol, with a counter per level.
  const counters: number[] = []
  const lines: string[] = []
  for (const item of items) {
    if (!item.checkVisibility({ visibilityProperty: true })) continue
    const level = Number(item.className.match(/\bql-indent-(\d)\b/)?.[1] ?? 0)
    counters.length = level + 1
    const numbered = item.dataset.list ? item.dataset.list === 'ordered' : ordered
    let marker = '•'
    if (numbered) {
      const n = item.hasAttribute('value') ? item.value : (counters[level] ?? (level ? 1 : start))
      counters[level] = n + step
      marker = n + '.'
    } else counters.length = level
    const prefix = indent + '  '.repeat(level)
    const body = blocks(item, prefix + '  ')
    lines.push(prefix + marker + ' ' + body)
  }
  return lines
}
