import { log } from './log'
import { reasonCode } from '../shared/log'
import { attemptKey, candidateTab, connect, progressAttempt, reserve, settle } from './attempts'
import { db, type Attempt } from '../archive/store'
import { saveInputs } from '../archive/records'
import { acceptFiles } from './files'
import { findGroup, recordSource } from './library'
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
  type Packet,
  type Provider,
  type Result,
  type Thread,
} from '../shared/model'
import type { Evidence, SendCommand, Notification } from '../shared/protocol'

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
export async function focusCandidate(task: Attempt) {
  const tab = await candidateTab(task, true)
  if (!tab) throw Error('暂无已确认的原会话')
  await focus(tab)
}

export async function switchTo(thread: Thread, target: Provider, sourceTab: number, submitId?: string) {
  const group = await findGroup(thread)
  const dest = group?.members[target]?.thread
  if (submitId) {
    const task = await (await db).get('attempts', attemptKey({ id: submitId, provider: target }))
    if (
      task &&
      (group ? task.group === group.id : task.transient && task.sourceTab === sourceTab) &&
      task.source === thread.provider &&
      (!dest || !task.result)
    )
      return focusCandidate(task)
  }
  if (!dest) throw Error('暂无已确认的原会话')
  await openThread(dest)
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

// A local archive failure must never change a confirmed delivery or trigger a resend.
function archiveFailure() {
  void log({ event: 'archive_failure' })
}

async function deliver(intent: Intent, a: Attempt, expected?: Thread): Promise<Result> {
  try {
    if (intent.issue) return { outcome: 'unsent', reason: intent.issue }
    const tab =
      (expected && (await existing(expected))) ??
      (await chrome.tabs.create({
        url: expected?.url ?? home[a.provider],
        active: false,
      }))
    if (!tab.id) throw Error('无法打开网页')
    const until = Date.now() + 30000
    while (Date.now() < until) {
      const current = await chrome.tabs.get(tab.id)
      if (current.url && identify(current.url)?.provider === a.provider) {
        // Retry only the handshake. Never retry a payload after dispatch.
        const hello = await chrome.tabs.sendMessage(tab.id, { type: 'hello' }).catch(() => null)
        if (hello?.ready && hello.pageId) {
          if (!(await connect(a, tab.id, hello.pageId)))
            return { outcome: 'unsent', reason: '任务中断，请核对原页' }
          notifySource(a)
          const cmd: SendCommand = {
            type: 'deliver',
            pageId: hello.pageId,
            started: a.started,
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
          const reply: Result = await chrome.tabs.sendMessage(tab.id, cmd)
          if (reply.outcome === 'confirmed' && reply.thread && reply.turn) {
            const visible = await chrome.tabs.get(tab.id)
            if (
              !visible.url ||
              !sameThread(identify(visible.url)?.thread, reply.thread) ||
              (expected && !sameThread(expected, reply.thread))
            )
              return { outcome: 'uncertain', reason: '会话已切换' }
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
  }
}

function notifySource(a: Attempt) {
  const notice: Notification = { type: 'notice', id: a.id, target: a.provider }
  void chrome.tabs.sendMessage(a.sourceTab, notice).catch(() => {})
}

export async function finish(original: Attempt, result: Result, packet?: Packet) {
  const saved = await settle(original, result)
  if (!saved) return
  const { attempt: a, group, late } = saved
  const outcome = a.result!
  void log({
    event: late ? 'reconciled' : 'result',
    trace: a.id,
    provider: a.provider,
    outcome: outcome.outcome,
    ms: Date.now() - a.started,
    reason: outcome.reason ? reasonCode(outcome.reason) : undefined,
  })
  void chrome.runtime.sendMessage({ type: 'deliveryChanged' }).catch(() => {})
  notifySource(a)
  if (outcome.outcome === 'confirmed' && outcome.thread && outcome.turn) {
    if (group) void refreshPeers(group, a.sourceTab).catch(() => {})
    if (packet)
      await saveInputs(a.destination, a.sourceTab, outcome.thread, outcome.turn, packet).catch(archiveFailure)
  }
}

// A content script may still be running after the original message channel
// closed. Its receipt can finish that attempt, never create a second send.
export async function receiveEvidence(req: Evidence, tab: number, provider: Provider) {
  const a = await progressAttempt(req.id, provider, tab, req)
  if (!a) return false
  if (!req.turn) notifySource(a)
  if (req.turn && req.thread) {
    if (
      req.packet &&
      (req.packet.id !== a.id ||
        req.packet.files.length !== a.files.length ||
        req.packet.files.some((file, i) => file.sha !== a.files[i]))
    )
      return false
    await finish(a, { outcome: 'confirmed', thread: req.thread, turn: req.turn }, req.packet)
  }
  return true
}

export async function submit(sourceTab: number, intent: Intent) {
  const { thread, payload } = intent
  // Decide from the composer at submission time. The source already has a
  // native thread ID by the time its first message reaches the background.
  const existingGroup = await findGroup(thread)
  if (intent.newChat && existingGroup) throw Error('来源会话已变更')
  const available = availableTargets(thread.provider, intent.newChat ? undefined : thread, existingGroup)
  const targets = available.filter((p) => intent.targets.includes(p))
  const skipped = intent.targets.some((p) => !available.includes(p))
  const warning = skipped ? '未关联的站点已跳过' : undefined
  try {
    await acceptFiles(sourceTab, payload)
  } catch (e) {
    intent.issue = message(e)
  }
  await saveInputs(intent.destination, sourceTab, thread, intent.turn, payload, !!intent.issue).catch(
    archiveFailure,
  )
  if (!targets.length && !existingGroup) return warning ? { issue: warning } : undefined
  const at = Date.now()
  const group = await recordSource(existingGroup?.id ?? crypto.randomUUID(), thread, intent.turn, {
    at,
    targets,
    create: intent.newChat && !existingGroup,
  })
  void log({
    event: 'dispatch',
    provider: thread.provider,
    targets,
    trace: payload.id,
    files: payload.files.length,
    reason: intent.issue ? reasonCode(intent.issue) : undefined,
  })
  const jobs: Attempt[] = targets.map((provider) => ({
    provider,
    source: thread.provider,
    transient: !group.activeAt,
    candidate: group.members[provider]?.thread,
    group: group.id,
    destination: intent.destination,
    id: payload.id,
    sourceTab,
    started: Date.now(),
    files: payload.files.map((x) => x.sha),
  }))
  const busy = await reserve(jobs)
  if (jobs.length) void chrome.runtime.sendMessage({ type: 'deliveryChanged' }).catch(() => {})
  void chrome.tabs.sendMessage(sourceTab, { type: 'linked' }).catch(() => {})
  await Promise.allSettled(
    jobs.map(async (a) => {
      const result: Result = busy.has(a.provider)
        ? { outcome: 'unsent', reason: '目标正在接收上一条' }
        : await deliver(intent, a, group.members[a.provider]?.thread)
      await finish(a, result, payload)
    }),
  )
  return { issue: intent.issue ?? warning }
}
