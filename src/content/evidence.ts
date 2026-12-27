import { norm, type Turn } from '../shared/model'
import { turnElement } from '../providers/dom'
import { promptText } from './prompt'

const speaker = /^(?:You said(?:[：:]|\s)|(?:你说|你說|您說|あなた|나의 말|Dijiste|Tú dijiste)[：:])\s*/i
// Only normalize markers when one side actually contains a structured list.
const bullets = (text: string) => norm(text.replace(/^\s*[-*+•]\s+/gm, '• '))

export function newTurn(
  turns: Turn[],
  baseline: Set<string>,
  text: string,
  files: number,
  names: string[] = [],
  editor?: string,
) {
  const last = turns.at(-1)
  if (!last?.key || baseline.has(last.key) || turns.slice(0, -1).some((t) => !baseline.has(t.key))) return
  const expected = norm(text)
  const node = turnElement.get(last)
  const question = last.question.trim()
  if (!expected && (!files || !last.hasUploads)) return
  const matches = (value: string) => {
    const actual = norm(value)
    return (
      actual === expected ||
      (!!expected && actual.replace(speaker, '') === expected) ||
      (!!editor && actual === norm(editor))
    )
  }
  // Some providers expose only the paragraphs outside the list in their
  // text-specific selectors. Read the complete structured prompt in that case.
  if (node?.querySelector('ol,ul')) {
    const structured = promptText(node)
    if (matches(structured) || bullets(structured) === bullets(text)) return last
  } else if (matches(question)) return last

  // A rendered attachment header may precede the question. Strip only
  // complete, known labels. An arbitrary substring can match another message.
  if (files && names.length) {
    const lines = question.split(/\r?\n/)
    const remaining = new Set(names.map(norm))
    while (lines.length && remaining.delete(norm(lines[0]!))) {
      const name = lines.shift()!
      if (name.toLowerCase().endsWith('.pdf') && lines[0]?.trim() === 'PDF') lines.shift()
      if (matches(lines.join('\n'))) return last
    }
  }
}

// Gemini can replace the account slot without changing the document.
export function accountPath(raw: string) {
  return new URL(raw).pathname.match(/^\/u\/\d+\//)?.[0] ?? '/'
}

export function navigation(event: Event) {
  if (!event.isTrusted) return false
  if (event.type === 'popstate' || event.type === 'pagehide') return true
  const el = event.target
  return el instanceof Element && !!el.closest('a[href],nav,[role=navigation],[role=link],aside')
}
