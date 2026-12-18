import { sendLabel } from './labels'
import { composer, elements, enabled, pasteFiles, turn, unique, visible, type Site } from './dom'
export const gemini: Site = {
  composer() {
    const ed = unique('.ql-editor[contenteditable=true][role=textbox]')
    const root = ed?.closest<HTMLElement>('.text-input-field')
    if (!ed || !root) return
    const button = unique(`button${sendLabel},gem-icon-button.send-button.submit button`, root)
    const items = elements('uploader-file-preview', root).filter(visible)
    return composer(ed, root, button, items)
  },
  canStartChat({ root }) {
    // Gemini swaps the initial Quill editor for a second one. Both can show
    // an enabled send button. Wait for the selected model in the real toolbar.
    const picker = unique(
      '[data-test-id="bard-mode-menu-button"],bard-mode-switcher button[aria-haspopup]',
      root,
    )
    return enabled(picker) && !!picker.innerText.trim()
  },
  hasPendingTurn: () => !!document.querySelector('pending-request user-query'),
  canUpload: ({ root }) => !!root.querySelector('input[type=file]:enabled[multiple]'),
  upload({ ed }, files) {
    pasteFiles(ed, files)
  },
  turns() {
    return elements('user-query').flatMap((user) => {
      const parent = user.parentElement
      if (!parent?.id) return []
      const response = parent.querySelector<HTMLElement>('model-response')
      const content = response?.querySelector<HTMLElement>('message-content')
      const row = turn(parent.id, user, content ?? response)
      // Image controls (e.g. Edit) are not part of the assistant reply.
      if (
        content &&
        (!row.answer.trim() || content.querySelector('generated-image,sources-carousel-inline'))
      ) {
        const copy = content.cloneNode(true) as HTMLElement
        for (const el of copy.querySelectorAll(
          'generated-image,sources-carousel-inline,button,style,script,[hidden],[aria-hidden=true],source-footnote',
        ))
          el.remove()
        // In a background tab the message may be mounted but not painted.
        for (const el of copy.querySelectorAll('p,li,br,pre')) el.after('\n')
        row.answer = copy.textContent?.trim() ?? ''
      }
      const lines = elements('.query-text-line', user)
      if (lines.length) row.question = lines.map((l) => l.innerText).join('\n')
      return [row]
    })
  },
}
