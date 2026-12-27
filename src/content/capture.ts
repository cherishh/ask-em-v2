import { isRemoveLabel } from '../providers/labels'
import { report } from './log'
import { reasonCode } from '../shared/log'
import { identify, norm, sameThread, type Group, type Provider, type Thread } from '../shared/model'
import { ask } from '../shared/protocol'
import { editorText, enabled, unsafePage, type Site } from '../providers/dom'
import { accountPath, navigation, newTurn } from './evidence'
import { until } from './delivery'
import { promptText } from './prompt'
import { resolveSourceFiles, stageFiles } from './files'

export interface CaptureState {
  destination: () => string | undefined
  targets: () => Provider[]
  group: () => Group | undefined
  allowed: () => boolean
  verifying: (id: string, targets?: Provider[]) => void
  start: (id: string, targets: Provider[], files: boolean) => void
  update: (issue?: string) => void
}
export function listen(site: Site, state: CaptureState) {
  let files: File[] = []
  const pasted = new WeakSet<File>()
  let active: { thread?: Thread; waiting: boolean; edited: boolean } | undefined
  function remember(event: Event) {
    if (!event.isTrusted || !state.allowed() || unsafePage()) return
    const c = site.composer()
    if (!c) return
    let list: FileList | null | undefined
    if (event instanceof ClipboardEvent && c.root.contains(event.target as Node))
      list = event.clipboardData?.files
    if (event instanceof DragEvent && event.type === 'drop') list = event.dataTransfer?.files
    if (
      event.target instanceof HTMLInputElement &&
      event.target.type === 'file' &&
      (c.root.contains(event.target) || site.externalFileInput?.(event.target))
    )
      list = event.target.files
    // Snapshot synchronously. React can clear the live FileList before the next microtask.
    if (list?.length) {
      const added = Array.from(list)
      if (event instanceof ClipboardEvent) added.forEach((file) => pasted.add(file))
      files = files.concat(added)
    }
  }
  for (const event of ['paste', 'drop', 'change']) document.addEventListener(event, remember, true)
  // A real edit after an ignored Enter retires the old draft. A later send
  // must capture the new text even if the original confirmation is pending.
  document.addEventListener(
    'input',
    (event) => {
      if (active?.waiting && event.isTrusted && site.composer()?.ed.contains(event.target as Node)) {
        active.edited = true
        active = undefined
      }
    },
    true,
  )
  // Competing navigation can mount an old, one-turn transcript on the
  // very first URL change, even when its text equals the unsent draft.
  const leave = (event: Event) => {
    if (active?.waiting && navigation(event)) active = undefined
  }
  for (const name of ['pointerdown', 'click', 'popstate', 'pagehide'])
    window.addEventListener(name, leave, true)
  // Clear detached File objects once the user explicitly removes the last preview.
  document.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted || !files.length || !(event.target instanceof Element)) return
      const c = site.composer()
      const remove = event.target.closest('button')?.ariaLabel
      if (!c?.root.contains(event.target) || !remove || (!isRemoveLabel(remove) && !/^close /i.test(remove)))
        return
      const snapshot = files
      setTimeout(() => {
        const current = site.composer()
        if (
          files === snapshot &&
          current &&
          !current.attachments.length &&
          !current.uploading &&
          !current.root.classList.contains('with-file-preview')
        )
          files = []
      }, 400)
    },
    true,
  )
  function capture(event: Event) {
    if (!event.isTrusted || active?.waiting || !state.allowed()) return
    if (event instanceof KeyboardEvent && event.key !== 'Enter') return
    const c = site.composer()
    const page = identify(location.href)
    if (!c || c.busy || !page || unsafePage() || site.obstructed?.()) return
    if (event instanceof KeyboardEvent) {
      if (
        event.key !== 'Enter' ||
        event.shiftKey ||
        event.altKey ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.repeat ||
        !c.ed.contains(event.target as Node)
      )
        return
      if (c.button && !enabled(c.button)) return
    } else if (!enabled(c.button) || !c.button.contains(event.target as Node)) return
    const targets = state.targets()
    const destination = state.destination()
    const standalone = !targets.length && !state.group()
    // Text comes directly from the native conversation. For a standalone
    // upload, retain the trusted originals until the submission is confirmed.
    if (standalone && !(destination && (c.attachments.length || files.length))) {
      files = []
      return
    }
    const text = promptText(c.ed)
    const original = c.ed.querySelector('ol,ul') ? editorText(c.ed) : undefined
    const names = files.map((file) => file.name)
    let issue: string | undefined
    if (!c.attachments.length && (files.length || c.root.classList.contains('with-file-preview')))
      issue = '无法确定当前附件，未同发'
    if (!norm(text) && !c.attachments.length && !issue) return
    const selection = resolveSourceFiles(files, c.attachments, c.previewImage).catch(() => {
      issue = '附件与草稿不匹配，未同发'
      return []
    })
    const prior = new Set(site.turns().map((t) => t.key))
    const id = crypto.randomUUID()
    const started = Date.now()
    report({
      event: 'submit_intent',
      trace: id,
      targets,
      files: c.attachments.length,
      capturedFiles: files.length,
      pastedFiles: files.filter((file) => pasted.has(file)).length,
      existing: !!page.thread,
    })
    const attempt = { thread: page.thread, waiting: true, edited: false }
    active = attempt
    const onSource = () => {
      const here = identify(location.href)
      return (
        active === attempt &&
        !!here &&
        !unsafePage() &&
        (attempt.thread ? sameThread(here.thread, attempt.thread) : !here.thread)
      )
    }
    void (async () => {
      let verifying = false
      try {
        const { thread, turn } = await until(
          () => {
            if (active !== attempt) throw Error('已离开原会话')
            const current = identify(location.href)
            if (!verifying && targets.length && site.hasPendingTurn?.()) {
              verifying = true
              state.verifying(id, targets)
            }
            if (!current?.thread || current.provider !== page.provider || unsafePage()) return
            if (accountPath(page.url) !== accountPath(current.url)) throw Error('已离开原会话')
            attempt.thread ??= current.thread
            if (!sameThread(current.thread, attempt.thread)) throw Error('已离开原会话')
            const composer = site.composer()
            if (!composer || norm(editorText(composer.ed)) || composer.attachments.length) return
            const last = newTurn(site.turns(), prior, text, c.attachments.length, names, original)
            if (last) return { thread: current.thread, turn: last.key }
          },
          () => (site.hasPendingTurn?.() ? 120000 : 35000),
          '未确认原页提交，未同发',
        )
        const selected = await selection
        if (!onSource()) throw Error('已离开原会话')
        files = []
        report({
          event: 'source_confirmed',
          trace: id,
          ms: Date.now() - started,
          files: selected.length,
          reason: issue ? reasonCode(issue) : undefined,
        })
        if (!standalone) state.start(id, targets, !!selected.length)
        attempt.waiting = false
        const payload = {
          id,
          text,
          files: await stageFiles(id, selected).catch(() => {
            issue = '附件暂存失败，未同发'
            return []
          }),
        }
        if (unsafePage() || !sameThread(identify(location.href)?.thread, thread)) throw Error('已离开原会话')
        const result = await ask<{ issue?: string } | undefined>({
          type: 'submit',
          intent: { destination, newChat: !page.thread, thread, turn, targets, payload, issue },
        })
        if (!standalone && onSource()) state.update(result?.issue)
      } catch (e) {
        report({
          event: 'source_failed',
          trace: id,
          ms: Date.now() - started,
          reason: attempt.edited ? 'interrupted' : reasonCode(e),
        })
        // A solo follow-up is watched for recency and archiving only.
        // Its timeout cannot turn another delivery on this page red.
        if (!standalone && onSource() && (targets.length || reasonCode(e) !== 'source_unconfirmed'))
          state.update(e instanceof Error ? e.message : '未确认提交')
      } finally {
        if (verifying) state.verifying(id)
        if (active === attempt) active = undefined
      }
    })()
  }
  document.addEventListener('keydown', capture, true)
  document.addEventListener('click', capture, true)
  return (next?: Thread, transitioning = false) => {
    files = []
    // Only a first send can cross a provisional URL. Confirmation still
    // requires a recognized thread, an empty composer and a new user turn.
    if (transitioning && active?.waiting && !active.thread) return
    // A first send assigns the blank editor its native thread. All other
    // navigations retire the old UI callback, including a later trip back.
    if (active && next && !active.thread) active.thread = next
    else if (!sameThread(active?.thread, next)) active = undefined
  }
}
