import { acceptFiles } from '../background/files'
import { threadKey, type Packet, type Thread } from '../shared/model'
import type { Request } from '../shared/protocol'
import { flush, record } from './cloud'
import { db } from './store'

async function root(thread: Thread) {
  return 'v3/' + thread.provider + '/' + (await threadKey(thread))
}

// Content addresses must survive re-opening, scrolling, and a fresh browser
// profile. Capture time is object metadata, never part of the JSON digest.
export async function saveTurn(req: Extract<Request, { type: 'observed' }>) {
  const { destination, thread, turn, previous, source } = req
  if (!turn.key || (!turn.question.trim() && !turn.answer.trim() && !turn.parts.length)) return
  await record(destination, (await root(thread)) + '/turns', { thread, turn, previous, source })
  void flush()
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
) {
  if (!destination || (!packet.files.length && !missing)) return
  const path = await root(thread)
  if (!missing) await acceptFiles(tab, packet, { destination, root: path })
  await record(destination, path + '/media', {
    thread,
    turn,
    role: 'user',
    payload: { text: packet.text, files: missing ? [] : packet.files },
    missingAttachments: missing || undefined,
  })
  void flush()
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
