import { db, libraryStores, prune, retention, type Attempt } from '../archive/store'
import { nativeTitle, originOf } from '../shared/conversations'
import { identify, providers, sameThread, siteMatches, type Provider } from '../shared/model'
import type { RecentState } from '../shared/protocol'
import { focus, openThread } from './delivery'
import { parseLimit } from '../shared/retention'
import { threadKey } from './library'

// Match the current native URL, never the tab that originally delivered the message.
// A single Gemini tab can visit several linked conversations without reloading.
export async function remember(tab: chrome.tabs.Tab) {
  if (tab.incognito || !tab.url) return
  const thread = identify(tab.url)?.thread
  if (!thread) return
  const title = nativeTitle(tab.title)
  if (!title) return
  const store = await db
  const member = await store.get('members', await threadKey(thread))
  if (!member || !sameThread(thread, member.thread)) return
  const tx = store.transaction('groups', 'readwrite')
  const group = await tx.store.get(member.group)
  if (!group || !sameThread(group.members[thread.provider]?.thread, thread)) return
  if (
    (!group.title || thread.provider === originOf(group) || thread.provider === group.titleFrom) &&
    (group.title !== title || group.titleFrom !== thread.provider)
  ) {
    group.title = title
    group.titleFrom = thread.provider
    await tx.store.put(group, group.id)
  }
  await tx.done
  return group
}

export async function refreshTitles() {
  const tabs = await chrome.tabs.query({ url: siteMatches })
  for (const tab of tabs) await remember(tab)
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

export async function changeRecent(action: { enabled: boolean } | { group: string } | { limit: number }) {
  const tx = (await db).transaction(libraryStores, 'readwrite')
  const prefs = tx.objectStore('preferences')
  if ('enabled' in action) await prefs.put(action.enabled, 'recentEnabled')
  if ('limit' in action) {
    if (parseLimit(action.limit) !== action.limit) throw Error('保留数量无效')
    await prefs.put(action.limit, 'recentLimit')
  }
  const { enabled, limit } = await retention(tx)
  const dropped = await prune(tx, enabled ? limit : 0, 'group' in action ? action.group : undefined)
  await tx.done
  return dropped
}

export async function recent(): Promise<RecentState> {
  const tx = (await db).transaction(['groups', 'preferences', 'attempts'])
  const limit = parseLimit(await tx.objectStore('preferences').get('recentLimit'))
  if ((await tx.objectStore('preferences').get('recentEnabled')) === false)
    return { enabled: false, limit, groups: [] }
  const groups = await tx.objectStore('groups').index('recent').getAll()
  const attempts = await tx.objectStore('attempts').getAll()
  return {
    enabled: true,
    limit,
    groups: groups.reverse().map((g) => {
      const attemptsBySite = latest(attempts, g.id)
      const sites = providers
        .filter((p) => g.members[p] || attemptsBySite.has(p))
        .map((provider) => {
          const a = attemptsBySite.get(provider)
          return { provider, status: a ? (a.result?.outcome ?? ('sending' as const)) : undefined }
        })
      return { id: g.id, title: g.title ?? '', primary: originOf(g), at: g.activeAt!, sites }
    }),
  }
}

export async function openRecent(groupId: string, target: Provider) {
  if (!providers.includes(target)) throw Error('站点无效')
  const store = await db
  const group = await store.get('groups', groupId)
  if (!group?.activeAt) throw Error('已从最近对话移除')
  const member = group.members[target]
  if (member && member.group === groupId && member.thread.provider === target)
    return openThread(member.thread)
  // An unconfirmed new chat has no durable destination. Only its original blank tab is safe.
  const a = latest(await store.getAll('attempts'), groupId).get(target)
  const tab = a?.tab ? await chrome.tabs.get(a.tab).catch(() => undefined) : undefined
  const current = tab?.url && identify(tab.url)
  if (!tab?.id || !current || current.provider !== target || current.thread) throw Error('暂无已确认的原会话')
  await focus(tab)
}
