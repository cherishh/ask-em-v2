import { db, libraryStores, prune, retention } from '../archive/store'
import { acceptFiles } from './files'
import { record } from '../archive/cloud'
import {
  sameThread,
  norm,
  sha256,
  type Packet,
  type Group,
  type Provider,
  type Thread,
  type Turn,
} from '../shared/model'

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
export async function finishing(thread: Thread, group?: string) {
  const key = await threadKey(thread)
  const range = IDBKeyRange.bound([key], [key, []])
  const captures = (await db).transaction('captures').store
  const turns = []
  for (let c = await captures.openCursor(range); c; c = await c.continue()) {
    if (c.value.archive === group || c.value.expires > Date.now())
      turns.push({
        turn: c.key[1],
        expires: c.value.archive === group ? Number.MAX_SAFE_INTEGER : c.value.expires,
      })
  }
  return turns
}

export async function join(
  groupId: string,
  thread: Thread,
  turn: string,
  destination: string | undefined,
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
  if (destination && (await tx.objectStore('destination').get('active'))?.id === destination)
    await tx
      .objectStore('captures')
      .put(
        { destination, archive: groupId, at: submission?.at ?? Date.now(), expires: Date.now() + 3600000 },
        [key, turn],
      )
  await tx.done
  if (dropped) linksChanged.dispatchEvent(new Event('change'))
  return group
}

async function authorized(thread: Thread, turn: string) {
  const key = await threadKey(thread)
  const store = await db
  const capture = await store.get('captures', [key, turn])
  if (!capture) return
  if (capture.expires <= Date.now() && (await store.get('members', key))?.group !== capture.archive) return
  return {
    destination: capture.destination,
    root: 'v2/' + thread.provider + '/' + key,
    at: capture.at,
    async changed(slot: string, value: object, save: () => Promise<void>) {
      // A reload often serves the same bytes at a different temporary URL.
      // Remember only the last queued digest per slot, never message text.
      const hash = await sha256(JSON.stringify(value))
      if (capture.revisions?.[slot] === hash) return
      await save()
      const tx = store.transaction('captures', 'readwrite')
      const saved = await tx.store.get([key, turn])
      if (saved?.destination === capture.destination) {
        saved.revisions = { ...saved.revisions, [slot]: hash }
        await tx.store.put(saved, [key, turn])
      }
      await tx.done
    },
  }
}

export async function savePrompt(tab: number, thread: Thread, turn: string, packet: Packet, missing = false) {
  const target = await authorized(thread, turn)
  if (!target) return
  if (!missing) await acceptFiles(tab, packet, target)
  const payload = { text: packet.text, files: missing ? [] : packet.files }
  await record(target.destination, target.root + '/prompts', {
    thread,
    turn,
    role: 'user',
    at: target.at,
    payload,
    missingAttachments: missing || undefined,
  })
}

export async function saveTurn(thread: Thread, turn: Turn, source: 'network' | 'page') {
  if (!turn.key || (!norm(turn.answer) && !turn.parts.length)) return
  const target = await authorized(thread, turn.key)
  if (!target) return
  await target.changed(source, turn, () =>
    record(target.destination, target.root + '/messages', {
      thread,
      role: 'assistant',
      source,
      turn,
      at: target.at,
      capturedAt: Date.now(),
    }),
  )
}

// Media arrives independently of textual checkpoints. An empty text reply
// and a later navigation must never erase already recovered bytes.
export async function saveMedia(
  tab: number,
  req: Extract<import('../shared/protocol').Request, { type: 'archiveMedia' }>,
) {
  const { thread, turn, file, id, slot, via, width, height } = req
  const target = await authorized(thread, turn)
  if (!target) throw Error('归档范围已变更')
  await target.changed('media:' + slot, { file, via, width, height }, async () => {
    await acceptFiles(tab, { id, files: [file], text: '' }, target)
    await record(target.destination, target.root + '/media', {
      thread,
      turn,
      role: 'assistant',
      at: target.at,
      capturedAt: Date.now(),
      slot,
      file,
      via,
      width,
      height,
    })
  })
  await (await db).delete('files', [tab, id, file.sha].join(':'))
}
