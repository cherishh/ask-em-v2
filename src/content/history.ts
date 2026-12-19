import { mediaCollector } from './media'
import type { Artifact } from '../providers/outputs'
import { turnElement } from '../providers/dom'
import { ask } from '../shared/protocol'
import { norm, sameThread, type Thread, type Turn } from '../shared/model'

// Deduplicate virtualized rows by the site's own ID, never by question
// text. A later overlapping window can supply the missing predecessor.
export function orderedTurns(turns: Turn[], prior: Map<string, string>) {
  const rows = new Map<string, Turn>()
  for (const turn of turns) {
    if (!turn.key || (!turn.question.trim() && !turn.answer.trim() && !turn.parts.length)) continue
    const existing = rows.get(turn.key)
    if (!existing || turn.answer.length > existing.answer.length) rows.set(turn.key, turn)
  }
  let previous: string | undefined
  return Array.from(rows.values(), (turn) => {
    if (previous) prior.set(turn.key, previous)
    previous = turn.key
    return { turn, previous: prior.get(turn.key) }
  })
}

export type Extract = {
  key?: string
  question: string
  answer: string
  files?: { id: string; name: string; offset?: number }[]
  artifacts?: Artifact[]
}
export function history() {
  const media = mediaCollector()
  let current: Thread | undefined
  const owners = new WeakMap<HTMLElement, { thread: Thread; key: string; question: string }>()
  const prior = new Map<string, string>()
  const last = new Map<string, string>()
  const rich: Extract[] = []
  const pending = new Map<
    string,
    { version: string; since: number; changed: number; turn: Turn; previous?: string }
  >()
  function clear(thread?: Thread) {
    media.clear()
    current = thread
    prior.clear()
    pending.clear()
    last.clear()
    rich.length = 0
  }
  document.addEventListener('askem:observed', (event) => {
    // Page-world data is untrusted. Never route a send or choose a thread from it.
    const data = (event as CustomEvent).detail
    if (!current || typeof data !== 'string' || data.length > 3000000) return
    try {
      const packet = JSON.parse(data)
      if (packet.path !== location.pathname || !Array.isArray(packet.extracts)) return
      if (Array.isArray(packet.files)) media.observe(packet.files)
      for (const row of packet.extracts.slice(-100)) {
        if (
          typeof row?.question === 'string' &&
          typeof row.answer === 'string' &&
          (row.answer || row.artifacts?.length || row.files?.length) &&
          row.answer.length < 500000
        )
          rich.push({
            question: row.question,
            files: Array.isArray(row.files)
              ? row.files.slice(0, 50).flatMap((f: { id: string; name: string; offset?: number }) =>
                  typeof f?.id === 'string' &&
                  /^[a-z0-9_-]{1,150}$/i.test(f.id) &&
                  typeof f?.name === 'string' &&
                  f.name.length < 256
                    ? [
                        {
                          id: f.id,
                          name: f.name,
                          offset: Number.isSafeInteger(f.offset) ? f.offset : undefined,
                        },
                      ]
                    : [],
                )
              : undefined,
            artifacts: Array.isArray(row.artifacts)
              ? row.artifacts
                  .slice(0, 30)
                  .flatMap((f: Artifact) =>
                    typeof f?.name === 'string' &&
                    f.name.length < 256 &&
                    typeof f.content === 'string' &&
                    f.content.length < 500000
                      ? [{ name: f.name, content: f.content }]
                      : [],
                  )
              : undefined,
            answer: row.answer,
            key: typeof row.key === 'string' ? row.key : undefined,
          })
      }
      if (rich.length > 120) rich.splice(0, rich.length - 120)
    } catch {}
  })
  function sync(destination: string, thread: Thread, turns: Turn[], force = false) {
    if (!sameThread(thread, current)) return
    const rows = turns.filter((turn) => {
      const node = turnElement.get(turn)
      if (!node) return true
      const owner = owners.get(node)
      if (
        owner &&
        !sameThread(owner.thread, thread) &&
        owner.key === turn.key &&
        owner.question === turn.question
      )
        return false
      owners.set(node, { thread, key: turn.key, question: turn.question })
      return true
    })
    // A virtual list can unmount a row between sampling and settling.
    // Preserve that observation in the same conversation before dropping it.
    const mounted = new Set(rows.map((row) => row.key))
    for (const { turn, previous } of pending.values())
      if (!mounted.has(turn.key)) save(destination, thread, turn, previous, 'page', true)
    for (const { turn, previous } of orderedTurns(rows, prior)) {
      const matches = rich.filter((r) =>
        r.key
          ? r.key === turn.key ||
            (thread.provider === 'claude' && r.key.length >= 32 && turn.key.includes(r.key))
          : norm(r.question) === norm(turn.question),
      )
      const match = matches.filter((m) => m.key).at(-1) ?? matches.at(-1)
      const trusted =
        match &&
        (match.key ||
          (matches.length === 1 &&
            turns.filter((t) => norm(t.question) === norm(turn.question)).length === 1))
      media.scan(destination, thread, turn, trusted ? match : undefined)
      save(destination, thread, turn, previous, 'page', force)
      // A structured answer can preserve Markdown. Never replace the
      // visible page snapshot with an earlier network response.
      if (trusted && match.answer && match.answer !== turn.answer && !turn.busy)
        save(destination, thread, { ...turn, answer: match.answer }, previous, 'network', force)
    }
    return pending.size > 0
  }
  function save(
    destination: string,
    thread: Thread,
    turn: Turn,
    previous: string | undefined,
    source: 'page' | 'network',
    force: boolean,
  ) {
    const key = source + ':' + turn.key
    const version = JSON.stringify([previous, turn])
    const sent = last.get(key)
    if (sent === version) {
      pending.delete(key)
      return
    }
    const now = Date.now()
    const change = pending.get(key)
    const since = change?.since ?? now
    const changed = change?.version === version ? change.changed : now
    // Persist the first busy snapshot promptly, then limit moving streams
    // to one checkpoint per 15s. Settled replies never wait for that limit.
    const moving = turn.busy || now - changed < 350
    if (!force && source === 'page' && moving && !(turn.busy && !sent) && now - since < 15000) {
      pending.set(key, { version, since, changed, turn, previous })
      return
    }
    pending.delete(key)
    const snapshot = !force && source === 'page' && moving ? { ...turn, busy: true } : turn
    const entry = snapshot === turn ? version : JSON.stringify([previous, snapshot])
    last.set(key, entry)
    void ask({ type: 'observed', destination, thread, turn: snapshot, previous, source }).catch(() => {
      if (last.get(key) === entry) last.delete(key)
    })
  }
  function recheck() {
    last.clear()
    media.recheck()
  }
  return { clear, sync, recheck }
}
