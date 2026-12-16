import { db, type Attempt } from '../archive/store'
import { groupTitle, nativeTitle, originOf } from '../shared/conversations'
import { identify, providers, sameThread, siteMatches, type Provider } from '../shared/model'
import type { RecentGroup } from '../shared/protocol'
import { focus, openThread } from './delivery'
import { threadKey } from './library'

// Match the current native URL, never the tab that originally delivered the message.
// A single Gemini tab can visit several linked conversations without reloading.
export async function remember(tab: chrome.tabs.Tab, previousActivity?: Map<string, number>) {
  if (tab.incognito || !tab.url) return
  const thread = identify(tab.url)?.thread
  if (!thread) return
  const title = nativeTitle(tab.title)
  if (!title && !previousActivity) return
  const store = await db
  const member = await store.get('members', await threadKey(thread))
  if (!member || !sameThread(thread, member.thread)) return
  const tx = store.transaction('groups', 'readwrite')
  const group = await tx.store.get(member.group)
  if (!group || !sameThread(group.members[thread.provider]?.thread, thread)) return
  let changed = false
  if (!group.activeAt && previousActivity) {
    group.activeAt = previousActivity.get(group.id) ?? tab.lastAccessed ?? Date.now()
    changed = true
  }
  if (
    title &&
    (!group.title || thread.provider === originOf(group) || thread.provider === group.titleFrom) &&
    (group.title !== title || group.titleFrom !== thread.provider)
  ) {
    group.title = title
    group.titleFrom = thread.provider
    changed = true
  }
  if (changed) await tx.store.put(group, group.id)
  await tx.done
  return group
}

export async function refreshTitles() {
  const [tabs, attempts] = await Promise.all([
    chrome.tabs.query({ url: siteMatches }),
    (await db).getAll('attempts'),
  ])
  const previous = new Map<string, number>()
  for (const a of attempts) previous.set(a.group, Math.max(previous.get(a.group) ?? 0, a.started))
  for (const tab of tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))) {
    await remember(tab, previous)
  }
}

export function watchTitles() {
  chrome.tabs.onUpdated.addListener((_id, change, tab) => {
    if (
      change.title &&
      tab.url &&
      !tab.pendingUrl &&
      tab.url.startsWith('https://') &&
      identify(tab.url)?.thread
    )
      void remember(tab).catch(() => {})
  })
}

function latest(attempts: Attempt[], group: string) {
  const targets = new Map<Provider, Attempt>()
  for (const a of attempts) {
    if (a.group !== group) continue
    const last = targets.get(a.provider)
    if (!last || a.started > last.started) targets.set(a.provider, a)
  }
  return targets
}

export async function recent(): Promise<RecentGroup[]> {
  const store = await db
  const [groups, attempts] = await Promise.all([store.getAll('groups'), store.getAll('attempts')])
  return groups
    .filter((g) => g.activeAt)
    .sort((a, b) => b.activeAt! - a.activeAt!)
    .slice(0, 3)
    .map((g) => {
      const attemptsBySite = latest(attempts, g.id)
      const sites = providers
        .filter((p) => g.members[p] || attemptsBySite.has(p))
        .map((provider) => {
          const a = attemptsBySite.get(provider)
          return { provider, status: a ? (a.result?.outcome ?? ('sending' as const)) : undefined }
        })
      return { id: g.id, title: groupTitle(g), at: g.activeAt!, sites }
    })
}

export async function openRecent(groupId: string, target: Provider) {
  if (!providers.includes(target)) throw Error('站点无效')
  const store = await db
  const group = await store.get('groups', groupId)
  const member = group?.members[target]
  if (member && member.group === groupId && member.thread.provider === target)
    return openThread(member.thread)
  // An unconfirmed new chat has no durable destination. Only its original blank tab is safe.
  const a = latest(await store.getAll('attempts'), groupId).get(target)
  const tab = a?.tab ? await chrome.tabs.get(a.tab).catch(() => undefined) : undefined
  const current = tab?.url && identify(tab.url)
  if (!tab?.id || !current || current.provider !== target || current.thread) throw Error('暂无已确认的原会话')
  await focus(tab)
}
