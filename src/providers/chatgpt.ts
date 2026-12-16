import { changeFiles, composer, elements, turn, unique, visible, type Site } from './dom'
function fileInput(root: HTMLElement) {
  const inputs = Array.from(root.querySelectorAll<HTMLInputElement>('input[type=file]')).filter(
    (x) => !x.disabled && !x.accept && x.multiple && !x.webkitdirectory,
  )
  return inputs.length === 1 ? inputs[0] : undefined
}
export const chatgpt: Site = {
  composer() {
    const ed = unique(
      'form [contenteditable=true][role=textbox][data-composer-markdown],#prompt-textarea[contenteditable=true],form [contenteditable=true].ProseMirror[role=textbox]',
    )
    const root = ed?.closest('form')
    if (!ed || !root) return
    const button = unique(
      'button[data-testid=send-button],button[data-testid=composer-send-button],button[type=submit][aria-label^="Send" i],button[type=submit][aria-label^="发送"]',
      root,
    )
    const items = elements(
      'button[aria-label^="Remove " i],button[aria-label^="移除"],button[aria-label^="删除"]',
      root,
    ).filter(visible)
    return composer(ed, root, button, items)
  },
  canUpload: ({ root }) => !!fileInput(root),
  upload({ root }, files) {
    const input = fileInput(root)
    if (!input) throw Error('找不到唯一的文件入口')
    changeFiles(input, files)
  },
  turns() {
    const rows = elements('[data-accepted-prompt-id],[data-chatgpt-assistant-response]')
    return rows.flatMap((node, i) => {
      const key = node.dataset.acceptedPromptId
      if (!key) return []
      const response = rows[i + 1]?.hasAttribute('data-chatgpt-assistant-response') ? rows[i + 1] : null
      const row = turn(key, node, response)
      row.answer = row.answer.replace(/^ChatGPT (?:said|说)[：:]\s*/i, '')
      return [row]
    })
  },
}
