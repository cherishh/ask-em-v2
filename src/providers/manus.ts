import { composer, elements, pasteFiles, turn, unique, visible, type Site } from './dom'

const editor = '.chat-input-editor .tiptap[contenteditable=true]'
const container = '[class~="group/chat-input"]'
const sendSelector = 'button[class*="accent-send-button"],button[aria-label="Send"],button[aria-label="发送"]'

function covered(node: HTMLElement) {
  const r = node.getBoundingClientRect()
  const hit = document
    .elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    .find((e) => e.id !== 'askem-2')
  return !!hit && !node.contains(hit) && !hit.contains(node)
}

// The virtualized list may keep mounted rows invisible until the tab is
// activated. Use the content of the message body only, never the full task.
function bodyText(body: HTMLElement) {
  if (body.innerText.trim()) return body.innerText
  const copy = body.cloneNode(true) as HTMLElement
  for (const node of copy.querySelectorAll('script,style,button,[aria-hidden=true]')) node.remove()
  for (const node of copy.querySelectorAll('br,p,div,li,tr,h1,h2,h3,h4')) node.after('\n')
  return (copy.textContent ?? '').trim().replace(/\n{3,}/g, '\n\n')
}

export const manus: Site = {
  obstructed() {
    if (elements('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]').some(visible)) return true
    const ed = unique(editor)
    const root = ed?.closest<HTMLElement>(container)
    if (!ed || !root) return false
    const send = unique(sendSelector, root)
    return (
      !!ed.closest('[inert]') || covered(ed) || (!!send && !send.hasAttribute('disabled') && covered(send))
    )
  },
  composer() {
    const ed = unique(editor)
    const root = ed?.closest<HTMLElement>(container)
    if (!root || !ed) return
    const send = unique(sendSelector, root)
    const items = elements('[class~="group/attach"]', root).filter(visible)
    const c = composer(ed, root, send, items)
    c.busy = !send || !!send.querySelector('.lucide-square,.lucide-stop-circle')
    c.attachments = items.map((item) => {
      const name =
        item.querySelector('img[alt]')?.getAttribute('alt') || item.innerText.trim().split('\n')[0] || ''
      return name.replace(/^pasted_file_[A-Za-z0-9]{6}_/, '')
    })
    c.uploading ||= items.some(
      (item) =>
        !!item.querySelector('.animate-spin,.lucide-loader-circle') ||
        /上传失败|upload failed|failed to upload/i.test(item.innerText),
    )
    return c
  },
  // Local files opens a temporary picker directly under body. Only the trusted
  // change event is captured, then matched against the actual attachment tray.
  externalFileInput: (input) =>
    input.matches('body > input[type=file][multiple][accept=""]') &&
    input.style.display === 'none' &&
    !input.webkitdirectory,
  canUpload: ({ ed }) => ed.isContentEditable,
  upload({ ed }, files) {
    pasteFiles(ed, files)
  },
  turns() {
    if (
      document.hidden &&
      !document.querySelector('[data-turn-id]') &&
      document.querySelector('[data-chat-message-list]')
    )
      document.dispatchEvent(new Event('askem:measure-list'))
    return elements('[data-turn-id]').flatMap((block) => {
      const user = block.querySelector<HTMLElement>('[data-chat-question-bubble=true]')
      const key = user?.closest<HTMLElement>('[data-event-id]')?.dataset.eventId
      if (!user || !key) return []
      const question =
        user.querySelector<HTMLElement>('.limited-markdown-content') ??
        user.querySelector<HTMLElement>('.chat-message-body') ??
        user
      const answers = elements('[data-event-id] .manus-markdown.chat-message-body', block).filter(
        (e) => !e.closest('[data-chat-question-bubble]'),
      )
      const row = turn(key, question, answers)
      if (!row.question.trim()) row.question = bodyText(question)
      if (answers.some((e) => !e.innerText.trim())) row.answer = answers.map(bodyText).join('\n\n')
      return [row]
    })
  },
}
