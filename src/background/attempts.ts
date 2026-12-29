import { reasonCode } from '../shared/log'
import { db, type Attempt } from '../archive/store'
import {
  identify,
  attemptLifetime,
  sameThread,
  threadKey,
  type Group,
  type Provider,
  type Result,
  type Thread,
} from '../shared/model'
import type { DeliveryView } from '../shared/protocol'

export const attemptKey = (a: Pick<Attempt, 'id' | 'provider'>) => a.id + ':' + a.provider

export function latest(attempts: Attempt[], group: string) {
  const targets = new Map<Provider, Attempt>()
  for (const a of attempts) {
    if (a.group !== group) continue
    const last = targets.get(a.provider)
    if (!last || a.started > last.started) targets.set(a.provider, a)
  }
  return targets
}

// Reserve every destination before opening tabs. This survives a worker restart.
// IndexedDB serializes concurrent read/write transactions on the same store.
export async function reserve(jobs: Attempt[]) {
  const busy = new Set<Provider>()
  if (!jobs.length) return busy
  const tx = (await db).transaction('attempts', 'readwrite')
  const existing = await tx.store.getAll()
  for (const job of jobs) {
    for (const a of existing) {
      if (a.group !== job.group || a.provider !== job.provider) continue
      if (!a.result && Date.now() - a.started < attemptLifetime) busy.add(a.provider)
      job.started = Math.max(job.started, a.started + 1)
    }
    await tx.store.add(job, attemptKey(job))
  }
  await tx.done
  return busy
}

export async function connect(a: Attempt, tab: number, pageId: string) {
  const tx = (await db).transaction('attempts', 'readwrite')
  const key = attemptKey(a)
  const saved = await tx.store.get(key)
  if (!saved || saved.result || saved.dispatched) return false
  Object.assign(a, { tab, pageId, dispatched: true })
  await tx.store.put(a, key)
  await tx.done
  return true
}

export async function progressAttempt(
  id: string,
  provider: Provider,
  tab: number,
  change: { pageId: string; thread?: Thread } | { blocked: boolean },
) {
  const tx = (await db).transaction('attempts', 'readwrite')
  const key = attemptKey({ id, provider })
  const a = await tx.store.get(key)
  if (!a?.dispatched || a.tab !== tab || Date.now() - a.started >= attemptLifetime) return
  if ('blocked' in change) {
    if (a.result) return
    a.blocked = change.blocked
  } else {
    if (a.pageId !== change.pageId || (a.result && !recoverable(a.result))) return
    if (change.thread) {
      if (a.candidate && !sameThread(a.candidate, change.thread)) return
      a.candidate = change.thread
    }
    a.clickedAt ??= Date.now()
  }
  await tx.store.put(a, key)
  await tx.done
  return a
}

function recoverable(result: Result) {
  return (
    result.outcome === 'uncertain' &&
    ['timeout', 'pending_timeout', 'draft_retained', 'worker_restart', 'tab_disconnected'].includes(
      reasonCode(result.reason),
    )
  )
}

function canFinish(a: Attempt, next: Result) {
  if (!a.result) return true
  return (
    recoverable(a.result) &&
    next.outcome === 'confirmed' &&
    !!a.clickedAt &&
    !!a.candidate &&
    sameThread(a.candidate, next.thread)
  )
}

// A timeout and the real receipt can race. Commit the membership and the
// receipt together, checking the current row rather than the caller's snapshot.
export async function settle(original: Attempt, next: Result) {
  const thread = next.outcome === 'confirmed' ? next.thread : undefined
  const memberKey = thread && (await threadKey(thread))
  const tx = (await db).transaction(['attempts', 'groups', 'members'], 'readwrite')
  const attempts = tx.objectStore('attempts')
  const key = attemptKey(original)
  const a = await attempts.get(key)
  if (!a || !canFinish(a, next) || Date.now() - a.started >= attemptLifetime) return
  const late = !!a.result
  if (late) {
    const last = latest(await attempts.getAll(), a.group).get(a.provider)
    if (last?.id !== a.id) return
  }
  const groups = tx.objectStore('groups')
  const group = await groups.get(a.group)
  if (next.outcome === 'confirmed') {
    if (
      !thread ||
      !memberKey ||
      !next.turn ||
      !a.dispatched ||
      thread.provider !== a.provider ||
      a.pageId !== original.pageId ||
      a.tab !== original.tab ||
      (a.candidate && !sameThread(thread, a.candidate))
    )
      return
    const members = tx.objectStore('members')
    const old = await members.get(memberKey)
    const linked = group?.members[a.provider]
    if ((old && old.group !== a.group) || (linked && !sameThread(linked.thread, thread))) {
      if (late) return
      next = { outcome: 'uncertain', reason: '会话已切换' }
    } else if (group && !linked) {
      const member = { group: a.group, thread, first: next.turn }
      group.members[a.provider] = member
      await members.put(member, memberKey)
      await groups.put(group, group.id)
    }
  }
  a.result = next
  delete a.blocked
  await attempts.put(a, key)
  await tx.done
  return { attempt: a, group, late }
}

// A candidate may be focused but must never authorize opening another tab.
export async function candidateTab(task: Attempt, verifyDocument = false) {
  if (!task.tab || !task.pageId) return
  const tab = await chrome.tabs.get(task.tab).catch(() => undefined)
  if (!tab) return
  const page = tab.url && identify(tab.url)
  if (
    tab.incognito ||
    tab.discarded ||
    tab.pendingUrl ||
    !page ||
    page.provider !== task.provider ||
    (task.candidate ? !sameThread(page.thread, task.candidate) : !!page.thread)
  )
    return
  if (!verifyDocument) return tab
  const hello = await Promise.race([
    chrome.tabs.sendMessage(task.tab, { type: 'hello' }).catch(() => undefined),
    new Promise<undefined>((resolve) => setTimeout(resolve, 1000)),
  ])
  if (hello?.pageId !== task.pageId || hello.url !== page.url) return
  return tab
}

export async function deliveries(
  group: Group | undefined,
  tab: number,
  provider: Provider,
  submission?: string,
  recheck = false,
) {
  if (!group && !submission) return []
  const attempts = await (await db).getAll('attempts')
  const rows = group
    ? [...latest(attempts, group.id).values()]
    : attempts.filter((a) => a.transient && a.sourceTab === tab && a.id === submission)
  const views: DeliveryView[] = []
  for (const a of rows) {
    if (a.source !== provider || Date.now() - a.started >= attemptLifetime) continue
    if (recheck && a.tab && a.pageId && a.result?.outcome === 'uncertain')
      void chrome.tabs.sendMessage(a.tab, { type: 'recheck', pageId: a.pageId, id: a.id }).catch(() => {})
    const { id, provider: target, started, blocked, result, clickedAt } = a
    const unavailable = !group?.members[target] && !(await candidateTab(a, recheck))
    // Gemini may stall during setup. Other sites can delay mounting the
    // transcript after the click, until the user brings the tab forward.
    const checkAt =
      target === 'gemini' ? started + (a.files.length ? 6000 : 12000) : clickedAt && clickedAt + 6000
    views.push({
      id,
      provider: target,
      checkAt: result || blocked ? undefined : checkAt,
      unavailable,
      blocked,
      result: result && { outcome: result.outcome, reason: result.reason },
    })
  }
  return views
}
