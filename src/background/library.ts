import { db, libraryStores, prune, retention } from '../archive/store'
import { record } from '../archive/cloud'
import { sameThread, norm, sha256, type Group, type Provider, type Thread, type Turn } from '../shared/model'

export const threadKey = (thread: Thread) =>
  sha256(thread.provider + '|' + new URL(thread.url).pathname.replace(/\/$/, ''))

export const linksChanged = new EventTarget()

export async function findGroup(thread: Thread): Promise<Group | undefined> {
  const key = await threadKey(thread)
  const tx = (await db).transaction(['members', 'groups'])
  const member = await tx.objectStore('members').get(key)
  if (!member || !sameThread(member.thread, thread)) return
  return tx.objectStore('groups').get(member.group)
}

// Exact turns can finish even if their group is removed while the answer streams.
// No site URL, title or set of peers is exposed to routing through these records.
export async function finishing(thread: Thread) {
  const key = await threadKey(thread)
  const range = IDBKeyRange.bound([key], [key, []])
  const captures = (await db).transaction('captures').store
  const turns = []
  for (let c = await captures.openCursor(range); c; c = await c.continue()) {
    if (c.value.expires > Date.now()) turns.push({ turn: c.key[1], expires: c.value.expires })
  }
  return turns
}

export async function join(
  groupId: string,
  thread: Thread,
  turn: string,
  submission?: { at: number; targets: Provider[]; create: boolean },
) {
  const key = await threadKey(thread)
  const tx = (await db).transaction(libraryStores, 'readwrite')
  const groups = tx.objectStore('groups')
  const old = await tx.objectStore('members').get(key)
  const existing = await groups.get(groupId)
  const group: Group = existing ?? { id: groupId, members: {}, last: [] }
  if (
    (old && old.group !== groupId) ||
    (group.members[thread.provider] && !sameThread(group.members[thread.provider]?.thread, thread))
  )
    throw Error('对话关联冲突')
  const { enabled, limit } = await retention(tx)
  const persist = enabled && (existing || submission?.create)
  // A follow-up that lost its link before dispatch must not open new destinations.
  if (submission && !submission.create && !existing) throw Error('关联已移除，未同发')
  const member = old ?? { group: groupId, thread, first: turn }
  group.members[thread.provider] = member
  if (submission) {
    group.primary ??= Object.values(group.members)[0]?.thread.provider
    if (submission.targets.length) group.last = [thread.provider, ...submission.targets]
    if (persist) group.activeAt = submission.at
  }
  let dropped = 0
  if (persist) {
    if (!existing) dropped = await prune(tx, limit - 1)
    await tx.objectStore('members').put(member, key)
    await groups.put(group, groupId)
  }
  await tx.objectStore('captures').put({ archive: groupId, expires: Date.now() + 3600000 }, [key, turn])
  await tx.done
  if (dropped) linksChanged.dispatchEvent(new Event('change'))
  return group
}

export async function saveTurn(thread: Thread, turn: Turn, source: 'network' | 'page') {
  if (!turn.key || (!norm(turn.answer) && !turn.parts.length)) return
  const key = await threadKey(thread)
  const store = await db
  const member = await store.get('members', key)
  const capture = !member && (await store.get('captures', [key, turn.key]))
  const group = member?.group ?? (capture && capture.expires > Date.now() ? capture.archive : undefined)
  if (!group) return
  const revision = await sha256(JSON.stringify({ turn, source }))
  await record('threads/' + key + '/messages/' + revision, { thread, group, source, turn, revision })
}
