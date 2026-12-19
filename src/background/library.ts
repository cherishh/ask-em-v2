import { db, libraryStores, prune, retention } from '../archive/store'
import { sameThread, threadKey, type Group, type Provider, type Thread } from '../shared/model'

export const linksChanged = new EventTarget()

export async function findGroup(thread: Thread): Promise<Group | undefined> {
  const key = await threadKey(thread)
  const tx = (await db).transaction(['members', 'groups'])
  const member = await tx.objectStore('members').get(key)
  if (!member || !sameThread(member.thread, thread)) return
  return tx.objectStore('groups').get(member.group)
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
  await tx.done
  if (dropped) linksChanged.dispatchEvent(new Event('change'))
  return group
}
