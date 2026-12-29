import { navigation } from './evidence'
import { cancelReceipt, deferReceipt, receipt } from './receipt'
import { report } from './log'
import { reasonCode } from '../shared/log'
import { identify, message, norm, sameThread, type FileRef, type Result } from '../shared/model'
import { ask, type SendCommand } from '../shared/protocol'
import {
  blockedComposer,
  editorText,
  enabled,
  insert,
  unsafePage,
  type Composer,
  type Site,
} from '../providers/dom'
import { readFiles, resolveFiles } from './files'

export function until<T>(
  check: () => T | undefined,
  limit: number | (() => number),
  reason: string,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const watch = new MutationObserver(wake)
    let timer = 0,
      done = false
    const start = Date.now()
    function stop() {
      done = true
      clearTimeout(timer)
      watch.disconnect()
    }
    function wake() {
      if (done) return
      clearTimeout(timer)
      try {
        const value = check()
        if (value !== undefined) {
          stop()
          resolve(value)
          return
        }
        if (Date.now() - start >= (typeof limit === 'number' ? limit : limit())) throw Error(reason)
        timer = window.setTimeout(wake, 500)
      } catch (e) {
        stop()
        reject(e)
      }
    }
    watch.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        'disabled',
        'aria-disabled',
        'contenteditable',
        'data-turn-key',
        'data-accepted-prompt-id',
      ],
    })
    wake()
  })
}
function complete(items: string[], files: FileRef[]) {
  if (items.length !== files.length) return false
  try {
    return resolveFiles(files, items, true).length === files.length
  } catch {
    return false
  }
}
export async function deliver(site: Site, cmd: SendCommand, active: () => boolean): Promise<Result> {
  cancelReceipt()
  let probe: ReturnType<typeof receipt> | undefined
  let clicked = false,
    interrupted = false
  let obstructed = false
  const modalReason = '目标页弹窗仍在，未发送，请检查原页'
  const interrupt = (event: Event) => {
    if (clicked) {
      if (
        navigation(event) ||
        (event.isTrusted && event.target instanceof Node && site.composer()?.root.contains(event.target))
      )
        interrupted = true
      return
    }
    // A user can dismiss the blocking dialog. Editing, pasting or clicking
    // the composer still cancels the delivery.
    if (
      obstructed &&
      site.obstructed?.() &&
      ((event instanceof KeyboardEvent && event.key === 'Escape') ||
        (event.type === 'pointerdown' &&
          event.target instanceof Element &&
          !site.composer()?.root.contains(event.target)))
    )
      return
    if (
      event.isTrusted &&
      (event.type === 'pointerdown' || event.type === 'keydown' || event.type === 'paste')
    )
      interrupted = true
  }
  const events = ['pointerdown', 'keydown', 'paste', 'popstate', 'pagehide', 'click', 'input']
  for (const name of events) window.addEventListener(name, interrupt, true)
  const { payload, expected, provider } = cmd
  const started = Date.now()
  let shell: HTMLElement | undefined
  let insertedInto: HTMLElement | undefined
  let seenPending = false
  const ready = (c: Composer) => !!expected || !site.canStartChat || site.canStartChat(c)
  const timing = () => ({ trace: payload.id, ms: Date.now() - started, files: payload.files.length })
  const guard = () => {
    const current = identify(location.href)
    if (!active() || interrupted) throw Error('投递已暂停或用户正在操作')
    if (!current || current.provider !== provider || unsafePage())
      throw Error('目标不可用，请检查登录或临时模式')
    if (expected ? !sameThread(current.thread, expected) : current.thread !== undefined)
      throw Error('目标会话已改变')
    const blocked = !!site.obstructed?.()
    if (blocked !== obstructed) {
      obstructed = blocked
      void ask({ type: 'obstruction', id: payload.id, target: provider, blocked }).catch(() => {})
    }
    return !blocked
  }
  try {
    guard()
    const files = await readFiles(payload)
    const composer = await until(
      () => {
        if (!guard()) return
        const c = site.composer()
        if (!c || blockedComposer(c)) return
        if (norm(editorText(c.ed)) || c.attachments.length || c.root.classList.contains('with-file-preview'))
          throw Error('目标已有草稿，已保留')
        if (!ready(c)) {
          if (!shell) report({ event: 'editor_wait', ...timing() })
          shell ??= c.ed
          return
        }
        if (expected && !site.turns().length) return
        return c
      },
      45000,
      '未找到可用的编辑器',
    )
    if (!guard()) throw Error(modalReason)
    insertedInto = composer.ed
    report({ event: 'editor_found', ...timing(), editorReplaced: !!shell && shell !== composer.ed })
    const prior = new Set(site.turns().map((t) => t.key))
    if (!expected && prior.size) throw Error('目标不是空白会话')
    if (!composer.ed.isConnected || norm(editorText(composer.ed)) || site.composer()?.ed !== composer.ed)
      throw Error('编辑器已更换，请核对原页')
    // An empty editor can be replaced during hydration. The provider must acknowledge
    // the inserted text before we hand its event listeners any files.
    if (payload.text) insert(composer.ed, payload.text)
    if (files.length) {
      const receiver = await until(
        () => {
          if (!guard()) return
          const c = site.composer()
          if (!c || blockedComposer(c) || !ready(c) || c.attachments.length || c.uploading) return
          if (norm(editorText(c.ed)) !== norm(payload.text)) return
          if (payload.text && !enabled(c.button)) return
          if (document.readyState === 'loading' || !site.canUpload(c)) return
          return c
        },
        15000,
        '未确认草稿，未上传附件',
      )
      if (!guard()) throw Error(modalReason)
      report({ event: 'upload_started', ...timing() })
      site.upload(receiver, files)
    }
    const getReady = () => {
      if (!guard()) return
      const c = site.composer()
      if (!c || blockedComposer(c) || !ready(c) || !enabled(c.button) || c.uploading) return
      if (norm(editorText(c.ed)) !== norm(payload.text) || !complete(c.attachments, payload.files)) return
      if (site.turns().some((t) => !prior.has(t.key))) throw Error('会话出现新消息')
      return c.button
    }
    const reason = files.length ? '附件未确认，已保留草稿，请在目标页检查' : '未确认文字或发送按钮'
    await until(getReady, files.length ? 60000 : 12000, reason)
    // A re-render between the probe and click must invalidate the operation.
    const button = getReady()
    if (!button) throw Error(reason)
    report({ event: 'submit_click', ...timing() })
    const read = receipt(site, cmd, prior, () => active() && !interrupted)
    probe = read
    clicked = true
    button.click()
    read.clicked()
    const result = await until(
      () => {
        const match = read.check()
        if (match) return match
        // A new background tab can clear the editor long before it paints
        // the transcript. Give it more time, never a second click.
        const draft = !seenPending && !expected && site.composer()
        if (
          !seenPending &&
          (site.hasPendingTurn?.() || (draft && !norm(editorText(draft.ed)) && !draft.attachments.length))
        ) {
          seenPending = true
          report({ event: 'turn_pending', ...timing() })
        }
      },
      // A pending request is evidence of progress, never sufficient for confirmation.
      () => (seenPending ? 120000 : 45000),
      '请在原页确认，未自动重发',
    )
    // Independent acknowledgement also works after a worker restart. The
    // original response is a fallback. Only one transaction can win.
    await read.confirm(result).catch(() => false)
    return result
  } catch (e) {
    let reason = message(e)
    if (!clicked && obstructed && !interrupted && active()) reason = modalReason
    try {
      const c = site.composer()
      const draft = c && norm(editorText(c.ed))
      const draftMatches = !!draft && draft === norm(payload.text)
      const pendingTurn = site.hasPendingTurn?.()
      if (shell && !insertedInto && reasonCode(e) === 'editor') reason = '未确认模型已就绪，未填写或发送'
      if (clicked && reasonCode(e) === 'timeout') {
        if (probe && !interrupted && probe.diagnostics().count <= 1) deferReceipt(site, cmd, probe)
        if (pendingTurn) reason = '目标仍在处理，请在原页确认，未自动重发'
        else if (draftMatches) reason = '发送后原文仍在输入框，请在原页确认，未自动重发'
      }
      report({
        event: 'target_failed',
        ...probe?.diagnostics(),
        ...timing(),
        reason: reasonCode(reason),
        draftPresent: !!draft,
        draftMatches,
        pendingTurn,
        hasThread: !!identify(location.href)?.thread,
        editorReplaced: !!insertedInto && c?.ed !== insertedInto,
        uploads: c?.attachments.length,
        uploading: c?.uploading,
        sendEnabled: enabled(c?.button),
      })
    } catch {}
    return { outcome: clicked ? 'uncertain' : 'unsent', reason }
  } finally {
    for (const name of events) window.removeEventListener(name, interrupt, true)
  }
}
