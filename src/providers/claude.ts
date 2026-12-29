import { sendLabel } from './labels'
import { changeFiles, composer, elements, turn, unique, userText, attachmentButtons, type Site } from './dom'
export const claude: Site = {
  composer() {
    const ed = unique(
      '[contenteditable=true][data-testid=chat-input],#box[role=textbox][contenteditable=true]',
    )
    const root = ed?.closest<HTMLElement>('form,[data-composer-card-holder]')
    if (!ed || !root) return
    const button = unique(
      `button[aria-label^="Send" i],button[aria-label^="发送"],button[data-testid="send-button"],button${sendLabel}`,
      root,
    )
    const items = attachmentButtons(root)
    const draft = composer(ed, root, button, items)
    draft.previewImage = (index) => {
      const card = items[index]?.closest('[data-testid="file-thumbnail"]')
      const url = card?.querySelector('img')?.src
      if (!url?.startsWith('blob:' + location.origin + '/')) return
      // Start the local read during the native submit event, before Claude
      // clears the composer and revokes its object URLs. Never fetch remote images.
      return fetch(url, { signal: AbortSignal.timeout(3000) }).then((r) => r.blob())
    }
    return draft
  },
  externalFileInput: (input) => input.id.startsWith('chat-input-file-upload'),
  canUpload: () => elements('input[type=file][id^="chat-input-file-upload"]:enabled').length === 1,
  upload(_, files) {
    const inputs = elements('input[type=file][id^="chat-input-file-upload"]') as HTMLInputElement[]
    if (inputs.length !== 1 || inputs[0]!.disabled) throw Error('找不到唯一的文件入口')
    changeFiles(inputs[0]!, files)
  },
  turns() {
    const replies = new Map(elements('[data-turn-key]').map((x) => [x.dataset.turnKey, x]))
    return elements('[data-testid=user-message]').flatMap((user) => {
      const key = user.closest<HTMLElement>('[data-turn-key]')?.dataset.turnKey
      if (!key) return []
      const reply = replies.get(key + '-hub-reply')
      const blocks = reply && elements('.standard-markdown', reply)
      const row = turn(key, user, blocks?.length ? blocks : reply)
      if (!row.question.trim()) row.question = userText(user)
      if (user.closest('[data-turn-key]')?.querySelector('[data-testid="file-thumbnail"]'))
        row.hasUploads = true
      return [row]
    })
  },
}
