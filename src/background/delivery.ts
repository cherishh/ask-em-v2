import { log } from './log'
import { reasonCode } from '../shared/log'
import { db, type Attempt } from '../archive/store'
import { flush, record } from '../archive/cloud'
import { acceptFiles } from './files'
import { findGroup, join } from './library'
import {
  availableTargets,
  home,
  identify,
  message,
  sameThread,
  siteMatches,
  sleep,
  type Group,
  type Intent,
  type Provider,
  type Result,
  type Thread,
} from '../shared/model'
import type { SendCommand, Notification } from '../shared/protocol'

async function existing(thread: Thread, includeDiscarded = false) {
  const tabs = await chrome.tabs.query({ url: new URL(thread.url).origin + '/*' })
  return tabs.find(
    (tab) =>
      !tab.incognito &&
      tab.url &&
      sameThread(identify(tab.url)?.thread, thread) &&
      (includeDiscarded || !tab.discarded),
  )
}
export async function focus(tab: chrome.tabs.Tab) {
  if (!tab.id) return
  await chrome.tabs.update(tab.id, { active: true })
  await chrome.windows.update(tab.windowId, { focused: true })
}
export async function switchTo(thread: Thread, target: Provider, sourceTab: number, submitId?: string) {
  const group = await findGroup(thread)
  if (!group) return
  const dest = group.members[target]?.thread
  if (submitId) {
    const task = await (await db).get('attempts', submitId + ':' + target)
    if (task?.group === group.id && task.sourceTab === sourceTab && task.tab) {
      const tab = await chrome.tabs.get(task.tab).catch(() => undefined)
      const page = tab?.url && identify(tab.url)
      if (tab && page && page.provider === target && (dest ? sameThread(page.thread, dest) : !page.thread))
        return focus(tab)
    }
    // Never open a second tab for an in-flight send.
    if (!task?.result) return
  }
  if (dest) await openThread(dest)
}

export async function openThread(dest: Thread) {
  if (!sameThread(identify(dest.url)?.thread, dest)) throw Error('会话地址无效')
  // Activating a discarded tab restores it instead of creating a duplicate.
  const tab = await existing(dest, true)
  if (tab?.id) return focus(tab)
  await chrome.tabs.create({ url: dest.url })
}
// Another destination may have finished much earlier (e.g. a blocked modal).
// Refresh its choices as soon as a new member joins, even in a background tab.
async function refreshPeers(group: Group, joinedTab: number) {
  const tabs = await chrome.tabs.query({ url: siteMatches })
  for (const tab of tabs) {
    if (!tab.id || tab.id === joinedTab || tab.incognito || tab.discarded || !tab.url) continue
    const thread = identify(tab.url)?.thread
    if (thread && sameThread(thread, group.members[thread.provider]?.thread))
      void chrome.tabs.sendMessage(tab.id, { type: 'linked' }).catch(() => {})
  }
}

const locks = new Set<string>()
async function deliver(intent: Intent, a: Attempt, expected?: Thread): Promise<Result> {
  const store = await db
  const key = a.id + ':' + a.provider
  const lock = a.group + ':' + a.provider
  if (locks.has(lock)) return { outcome: 'unsent', reason: '目标正在接收上一条' }
  locks.add(lock)
  try {
    if (intent.issue) return { outcome: 'unsent', reason: intent.issue }
    const tab =
      (expected && (await existing(expected))) ??
      (await chrome.tabs.create({
        url: expected?.url ?? home[a.provider],
        active: false,
      }))
    if (!tab.id) throw Error('无法打开网页')
    a.tab = tab.id
    await store.put('attempts', a, key)
    const until = Date.now() + 30000
    while (Date.now() < until) {
      const current = await chrome.tabs.get(tab.id)
      if (current.url && identify(current.url)?.provider === a.provider) {
        // Retry only the handshake. Never retry a payload after dispatch.
        const hello = await chrome.tabs.sendMessage(tab.id, { type: 'hello' }).catch(() => null)
        if (hello?.ready) {
          const cmd: SendCommand = {
            type: 'deliver',
            provider: a.provider,
            expected,
            payload: intent.payload,
          }
          void log({
            event: 'target_connected',
            trace: a.id,
            provider: a.provider,
            ms: Date.now() - a.started,
            existing: !!expected,
          })
          a.dispatched = true
          await store.put('attempts', a, key)
          const reply: Result = await chrome.tabs.sendMessage(tab.id, cmd)
          if (reply.outcome === 'confirmed' && reply.thread && reply.turn) {
            const visible = await chrome.tabs.get(tab.id)
            if (
              !visible.url ||
              !sameThread(identify(visible.url)?.thread, reply.thread) ||
              (expected && !sameThread(expected, reply.thread))
            )
              return { outcome: 'uncertain', reason: '会话已切换' }
            const updated = await join(a.group, reply.thread, reply.turn, a.destination)
            if (!expected && updated.activeAt) void refreshPeers(updated, tab.id).catch(() => {})
            await chrome.tabs
              .sendMessage(tab.id, { type: 'linked', turn: reply.turn, url: reply.thread.url })
              .catch(() => {})
          }
          return reply
        }
      }
      await sleep(400)
    }
    return { outcome: 'unsent', reason: '未连接目标页面' }
  } catch (e) {
    return a.dispatched
      ? { outcome: 'uncertain', reason: '连接中断，请查看原页' }
      : { outcome: 'unsent', reason: message(e).slice(0, 80) }
  } finally {
    locks.delete(lock)
  }
}

export async function finish(a: Attempt, result: Result) {
  void log({
    event: 'result',
    trace: a.id,
    provider: a.provider,
    outcome: result.outcome,
    ms: Date.now() - a.started,
    reason: result.reason ? reasonCode(result.reason) : undefined,
  })
  a.result = result
  await (await db).put('attempts', a, a.id + ':' + a.provider)
  await record(a.destination, 'groups/' + a.group + '/events/' + crypto.randomUUID(), {
    at: Date.now(),
    submitId: a.id,
    provider: a.provider,
    result,
  })
  const notice: Notification = { type: 'notice', id: a.id, target: a.provider, result }
  await chrome.tabs.sendMessage(a.sourceTab, notice).catch(() => {})
  void flush()
}
export async function submit(sourceTab: number, intent: Intent) {
  const { thread, payload } = intent
  // Decide from the composer at submission time. The source already has a
  // native thread ID by the time its first message reaches the background.
  const existingGroup = await findGroup(thread)
  const available = availableTargets(thread.provider, intent.newChat ? undefined : thread, existingGroup)
  const targets = available.filter((p) => intent.targets.includes(p))
  const skipped = intent.targets.some((p) => !available.includes(p))
  const warning = skipped ? '未关联的站点已跳过' : undefined
  if (!targets.length && !existingGroup) return warning ? { issue: warning } : undefined
  const at = Date.now()
  const group = await join(
    existingGroup?.id ?? crypto.randomUUID(),
    thread,
    intent.turn,
    intent.destination,
    {
      at,
      targets,
      create: intent.newChat && !existingGroup,
    },
  )
  void chrome.tabs
    .sendMessage(sourceTab, { type: 'linked', turn: intent.turn, url: thread.url })
    .catch(() => {})
  try {
    await acceptFiles(sourceTab, payload, intent.destination)
  } catch (e) {
    intent.issue = message(e)
  }
  await record(intent.destination, 'groups/' + group.id + '/broadcasts/' + payload.id, {
    at,
    thread,
    turn: intent.turn,
    payload,
    targets,
    issue: intent.issue,
  })
  void flush()
  // Retain an independent task per target even when a sibling is slow.
  const store = await db
  void log({
    event: 'dispatch',
    provider: thread.provider,
    targets,
    trace: payload.id,
    files: payload.files.length,
    reason: intent.issue ? reasonCode(intent.issue) : undefined,
  })
  const jobs = targets.map((provider) => ({
    provider,
    group: group.id,
    destination: intent.destination,
    id: payload.id,
    sourceTab,
    started: Date.now(),
    files: payload.files.map((x) => x.sha),
  }))
  for (const job of jobs) await store.add('attempts', job, job.id + ':' + job.provider)
  await Promise.allSettled(
    jobs.map(async (a) => {
      const result = await deliver(intent, a, group.members[a.provider]?.thread)
      await finish(a, result)
    }),
  )
  return { group: await store.get('groups', group.id), issue: intent.issue ?? warning }
}
