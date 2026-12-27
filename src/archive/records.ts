import { acceptFiles } from '../background/files'
import { threadKey, type Packet, type Thread } from '../shared/model'
import type { Request, ThreadProgress } from '../shared/protocol'
import { flush, record, writtenSince } from './cloud'
import { db } from './store'

async function root(thread: Thread) {
  return 'v3/' + thread.provider + '/' + (await threadKey(thread))
}

// A historical attachment card alone cannot prove we have its original.
// Keep just the IDs of inputs staged during this visit, never file contents.
const inputs = new Map<string, { at: number; missing: boolean }>()

export async function threadProgress(
  req: Extract<Request, { type: 'archiveProgress' }>,
): Promise<ThreadProgress> {
  const prefix = (await root(req.thread)) + '/'
  const tx = (await db).transaction(['destination', 'outbox'], req.retry ? 'readwrite' : 'readonly')
  const active = await tx.objectStore('destination').get('active')
  if (!active?.automatic || active.id !== req.destination) throw Error('归档范围已变更')
  const queue = tx.objectStore('outbox')
  // Only a successful HEAD or PUT removes a queued key under this destination.
  // Read keys, not the contents of every multi-megabyte file in the queue.
  const keys = await queue.getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff'))
  let failure: string | undefined
  if (keys.length) {
    let cursor = await queue.index('errors').openKeyCursor()
    while (cursor) {
      const key = cursor.primaryKey
      if (key.startsWith(prefix)) {
        failure = cursor.key
        if (!req.retry || !queue.put) break
        const write = await queue.get(key)
        if (write) {
          write.retry = 0
          delete write.error
          await queue.put(write, key)
        }
      }
      cursor = await cursor.continue()
    }
  }
  await tx.done
  if (req.retry) void flush()
  const scope = active.id + ':' + prefix
  return {
    pending: keys.length,
    pendingTurns: keys.filter((k) => k.startsWith(prefix + 'turns/')).map((k) => k.slice(-64)),
    failure: req.retry ? undefined : failure,
    written: writtenSince(active.id, prefix, req.since),
    inputs: [...inputs]
      .filter(([k, item]) => item.at >= req.since && k.startsWith(scope))
      .map(([k, item]) => ({ turn: k.slice(scope.length), missing: item.missing })),
  }
}

// Content addresses must survive re-opening, scrolling, and a fresh browser
// profile. Capture time is object metadata, never part of the JSON digest.
export async function saveTurn(req: Extract<Request, { type: 'observed' }>) {
  const { destination, thread, turn, previous, source } = req
  if (!turn.key || (!turn.question.trim() && !turn.answer.trim() && !turn.parts.length)) return
  const sha = await record(destination, (await root(thread)) + '/turns', { thread, turn, previous, source })
  void flush()
  return sha
}

// Native submission is only needed for original files. Neither chat
// membership nor the lifetime of delivery jobs authorizes observation.
export async function saveInputs(
  destination: string | undefined,
  tab: number,
  thread: Thread,
  turn: string,
  packet: Packet,
  missing = false,
  source?: 'history',
) {
  if (!destination || (!packet.files.length && !missing)) return
  const path = await root(thread)
  if (!missing) await acceptFiles(tab, packet, { destination, root: path })
  await record(destination, path + '/media', {
    thread,
    turn,
    role: 'user',
    source,
    payload: { text: packet.text, files: missing ? [] : packet.files },
    missingAttachments: missing || undefined,
  })
  inputs.set(destination + ':' + path + '/' + turn, { at: Date.now(), missing })
  if (inputs.size > 512) inputs.delete(inputs.keys().next().value!)
  void flush()
}

export async function recoverInputs(tab: number, req: Extract<Request, { type: 'archiveInputs' }>) {
  const { thread, destination, turn, packet } = req
  if (
    thread.provider !== 'chatgpt' ||
    !turn ||
    !packet.files.length ||
    packet.files.length > 16 ||
    packet.files.some((f) => !f.mime.startsWith('image/'))
  )
    throw Error('附件无法逐一确认')
  try {
    await saveInputs(destination, tab, thread, turn, packet, false, 'history')
  } finally {
    const store = await db
    for (const file of packet.files) await store.delete('files', [tab, packet.id, file.sha].join(':'))
  }
}

export async function saveMedia(tab: number, req: Extract<Request, { type: 'archiveMedia' }>) {
  const { destination, thread, turn, file, id, slot, via, width, height } = req
  const path = await root(thread)
  await acceptFiles(tab, { id, files: [file], text: '' }, { destination, root: path })
  await record(destination, path + '/media', {
    thread,
    turn,
    role: 'assistant',
    slot,
    file,
    via,
    width,
    height,
  })
  await (await db).delete('files', [tab, id, file.sha].join(':'))
  void flush()
}
