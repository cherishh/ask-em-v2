import { changeFiles, composer, elements, turn, unique, visible, type Site } from './dom'

const list = '.ds-virtual-list--printable'
const row = '[data-virtual-list-item-key]'
const fileInput = (root: HTMLElement) => {
  const inputs = root.querySelectorAll<HTMLInputElement>('input[type=file][multiple]:enabled')
  if (inputs.length === 1) return inputs[0]
}

export const deepseek: Site = {
  composer() {
    const ed = unique('textarea[name=search].ds-scroll-area,textarea[placeholder*="DeepSeek" i]')
    // The file tray is a sibling of the element containing the textarea and toolbar.
    const body = ed?.closest<HTMLElement>('div:has(input[type=file][multiple])')
    const root = body?.parentElement
    if (!ed || !root || !body || !visible(root)) return
    const action = unique('[role=button].ds-button--primary.ds-button--circle', body)
    // The stop control has the exact same classes and no label. Only accept the up arrow.
    const send =
      action &&
      (/^(send|发送)$/i.test(action.ariaLabel ?? '') ||
        !!action.querySelector('svg[viewBox="0 0 16 16"] path[d^="M8.3125 "]'))
    const items = elements('.ds-animated-size-item', root).filter(visible)
    const c = composer(
      ed,
      root,
      send && !action.classList.contains('ds-button--disabled') ? action : undefined,
      items,
    )
    c.busy = !send
    c.attachments = items.map(
      (item) =>
        item.querySelector('img[alt]')?.getAttribute('alt') || item.innerText.trim().split('\n')[0] || '',
    )
    // The preview keeps an invisible spinner mounted after completion.
    c.uploading ||= items.some(
      (item) =>
        elements('.ds-loading', item).some((e) =>
          e.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
        ) || /上传失败|解析失败|upload failed|failed to upload/i.test(item.innerText),
    )
    return c
  },
  canUpload: ({ root }) => !!fileInput(root),
  upload({ root }, files) {
    const input = fileInput(root)
    if (!input) throw Error('找不到唯一的文件入口')
    changeFiles(input, files)
  },
  turns() {
    const container = document.querySelector(list)
    if (!container) return []
    if (document.hidden && !container.querySelector(row))
      document.dispatchEvent(new Event('askem:measure-list'))
    const rows = elements(row, container)
    return rows.flatMap((current, i) => {
      const question = current.querySelector<HTMLElement>('.ds-message .ds-collapsible-text')
      const reply = rows[i + 1]
      const id = reply?.dataset.virtualListItemKey
      // Optimistic user keys (-2, -4...) change on reload. The next server
      // response gets a persistent positive key even before streaming finishes.
      if (
        !question ||
        !reply ||
        !id ||
        !/^[1-9]\d*$/.test(id) ||
        !reply.querySelector('.ds-message') ||
        reply.querySelector('.ds-collapsible-text')
      )
        return []
      return [turn(id, question, reply.querySelector<HTMLElement>('.ds-assistant-message-main-content'))]
    })
  },
}
