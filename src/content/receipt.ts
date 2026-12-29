import { attemptLifetime, identify, isChatGPTTransition, sameThread, type Thread } from '../shared/model'
import { ask, type SendCommand } from '../shared/protocol'
import { unsafePage, type Site } from '../providers/dom'
import { accountPath, navigation, newTurn } from './evidence'
import { report } from './log'

// Only the original document holds the baseline and draft. A delayed check
// has no upload, editor insertion or click capability.
export function receipt(site: Site, cmd: SendCommand, prior: Set<string>, active: () => boolean) {
  const { payload, provider, pageId } = cmd
  const names = payload.files.map((f) => f.name)
  const account = accountPath(location.href)
  let pinned = cmd.expected
  let recorded = false
  let count = 0,
    hasUploads = false,
    threadChanged = false,
    turnMatches = false
  const send = (thread?: Thread, turn?: string) =>
    ask<boolean>({
      type: 'evidence',
      id: payload.id,
      pageId,
      thread,
      turn,
      packet: turn && payload.files.length ? payload : undefined,
    })
  function check() {
    if (!active() || Date.now() - cmd.started >= attemptLifetime) throw Error('投递已暂停或用户正在操作')
    const page = identify(location.href)
    if (!pinned && provider === 'chatgpt' && isChatGPTTransition(location.href) && !unsafePage()) return
    if (
      !page ||
      page.provider !== provider ||
      accountPath(page.url) !== account ||
      unsafePage() ||
      (pinned && !sameThread(pinned, page.thread))
    ) {
      threadChanged = true
      throw Error('目标会话已改变')
    }
    if (!page.thread) return
    pinned ??= page.thread
    if (!recorded) {
      recorded = true
      report({ event: 'candidate', trace: payload.id, hasThread: true })
      void send(pinned)
        .then((ok) => {
          recorded = ok
        })
        .catch(() => {
          recorded = false
        })
    }
    const turns = site.turns()
    const fresh = turns.filter((t) => !prior.has(t.key))
    count = fresh.length
    if (count > 1) throw Error('目标会话已改变')
    hasUploads = !!fresh.at(-1)?.hasUploads
    const turn = newTurn(turns, prior, payload.text, payload.files.length, names)
    turnMatches = !!turn
    if (!turn) return
    return { outcome: 'confirmed' as const, thread: pinned, turn: turn.key }
  }
  return {
    check,
    diagnostics: () => ({ count, hasUploads, threadChanged, turnMatches }),
    clicked: () => void send().catch(() => {}),
    confirm: (result: { thread: Thread; turn: string }) => send(result.thread, result.turn),
  }
}

type Receipt = ReturnType<typeof receipt>
let deferred: { id: string; cancel: () => void; wake: () => void } | undefined
export function cancelReceipt() {
  deferred?.cancel()
}
export function recheckReceipt(id: string) {
  if (deferred?.id === id) deferred.wake()
}

export function deferReceipt(site: Site, cmd: SendCommand, probe: Receipt) {
  cancelReceipt()
  const remaining = cmd.started + attemptLifetime - Date.now()
  if (remaining <= 0) return
  const listeners = new AbortController()
  const watch = new MutationObserver(wake)
  let timer = 0,
    checking = false
  const expiry = window.setTimeout(cancel, remaining)
  function cancel() {
    clearTimeout(timer)
    clearTimeout(expiry)
    watch.disconnect()
    listeners.abort()
    if (deferred?.cancel === cancel) deferred = undefined
  }
  function wake() {
    if (timer || checking || listeners.signal.aborted) return
    timer = window.setTimeout(async () => {
      timer = 0
      let match
      try {
        match = probe.check()
      } catch {
        return cancel()
      }
      if (!match) return
      checking = true
      try {
        await probe.confirm(match)
        cancel()
      } catch {
        // Keep the original deadline if the worker is temporarily unavailable.
        checking = false
      }
    }, 250)
  }
  const interrupt = (e: Event) => {
    if (!e.isTrusted) return
    if (navigation(e) || (e.target instanceof Node && site.composer()?.root.contains(e.target))) cancel()
  }
  const options = { capture: true, signal: listeners.signal }
  for (const name of ['pointerdown', 'click', 'input', 'keydown', 'paste', 'popstate', 'pagehide'])
    window.addEventListener(name, interrupt, options)
  document.addEventListener('visibilitychange', wake, options)
  watch.observe(document.documentElement, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      'data-turn-key',
      'data-accepted-prompt-id',
      'data-turn-id',
      'data-event-id',
      'data-virtual-list-item-key',
      'data-testid',
    ],
  })
  deferred = { id: cmd.payload.id, cancel, wake }
  wake()
}
