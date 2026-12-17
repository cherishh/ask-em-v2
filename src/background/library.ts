import { log } from './log'
import { db, forgetRecent, recentLimit } from '../archive/store'
import { record, remote, secret } from '../archive/cloud'
import {
  identify,
  sameThread,
  norm,
  providers,
  sha256,
  type Group,
  type Member,
  type Provider,
  type Thread,
  type Turn,
} from '../shared/model'

export const threadKey = (thread: Thread) =>
  sha256(thread.provider + '|' + new URL(thread.url).pathname.replace(/\/$/, ''))
export async function findGroup(thread: Thread, fetchMissing = true): Promise<Group | undefined> {
  const store = await db
  const key = await threadKey(thread)
  const cached = await store.get('members', key)
  if (cached) return store.get('groups', cached.group)
  if (!fetchMissing || !(await secret())) return
  const member = await remote<Member>('threads/' + key + '/membership')
  if (!member) return
  if (!sameThread(thread, member.thread) || !sameThread(identify(member.thread.url)?.thread, member.thread))
    throw Error('归档中的对话不匹配')
  const prefix = 'groups/' + member.group + '/members/'
  const list = await remote<{ keys: string[] }>('list?prefix=' + encodeURIComponent(prefix))
  const peers = await Promise.all((list?.keys ?? []).map((path) => remote<Member>(path)))
  const members: Group['members'] = {}
  for (const m of [...peers, member]) {
    if (!m || m.group !== member.group || !sameThread(identify(m.thread.url)?.thread, m.thread)) continue
    members[m.thread.provider] = m
    await store.put('members', m, await threadKey(m.thread))
  }
  const group: Group = {
    id: member.group,
    members,
    last: providers.filter((p) => members[p]),
  }
  await store.put('groups', group, group.id)
  void log({ event: 'archive_restore', provider: thread.provider, count: group.last.length })
  return group
}
export async function join(
  groupId: string,
  thread: Thread,
  turn: string,
  submission?: { at: number; targets: Provider[] },
) {
  const store = await db
  const key = await threadKey(thread)
  const tx = store.transaction(['members', 'groups', 'preferences'], 'readwrite')
  const groups = tx.objectStore('groups')
  const old = await tx.objectStore('members').get(key)
  const group: Group = (await groups.get(groupId)) ?? { id: groupId, members: {}, last: [] }
  if (
    (old && old.group !== groupId) ||
    (group.members[thread.provider]?.thread.id && group.members[thread.provider]?.thread.id !== thread.id)
  ) {
    throw Error('对话关联冲突')
  }
  const member: Member = old ?? { group: groupId, thread, first: turn }
  group.members[thread.provider] = member
  if (submission) {
    group.primary ??= Object.values(group.members)[0]?.thread.provider
    if ((await tx.objectStore('preferences').get('recentEnabled')) !== false) {
      // Evict on write, never at render time. Removing a row cannot reveal an older chat.
      const recent = await groups.index('recent').getAll()
      if (!group.activeAt && recent.length >= recentLimit) {
        const oldest = recent[0]!
        await groups.put(forgetRecent(oldest), oldest.id)
      }
      group.activeAt = submission.at
    }
    if (submission.targets.length) group.last = [thread.provider, ...submission.targets]
  }
  await tx.objectStore('members').put(member, key)
  await groups.put(group, groupId)
  await tx.done
  if (!old) {
    await record('threads/' + key + '/membership', member)
    await record('groups/' + groupId + '/members/' + key, member)
  }
  return group
}

export async function saveTurn(thread: Thread, turn: Turn, source: 'network' | 'page') {
  const key = await threadKey(thread)
  const member = await (await db).get('members', key)
  if (!member || !turn.key || (!norm(turn.answer) && !turn.parts.length)) return
  const revision = await sha256(JSON.stringify({ turn, source }))
  const path = 'threads/' + key + '/messages/' + revision
  await record(path, { thread, group: member.group, source, turn, revision })
}
