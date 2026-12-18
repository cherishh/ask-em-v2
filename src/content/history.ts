import { mediaCollector } from './media'
import type { Artifact } from '../providers/outputs'
import { ask } from '../shared/protocol'
import { norm, sameThread, type Thread, type Turn } from '../shared/model'

// Only turns explicitly confirmed during this connection may be saved.
export function eligible(turns: Turn[], scope: Set<string>) {
  return turns.filter((turn) => scope.has(turn.key))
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
  const last = new Map<string, string>()
  const rich: Extract[] = []
  const pending = new Map<string, { version: string; since: number }>()
  const sentAt = new Map<string, number>()
  function clear(thread?: Thread) {
    media.clear()
    current = thread
    pending.clear()
    sentAt.clear()
    last.clear()
    rich.length = 0
  }
  document.addEventListener('askem:observed', (event) => {
    // Page-world data is untrusted. Never route a send or choose a thread from it.
    const data = (event as CustomEvent).detail
    if (typeof data !== 'string' || data.length > 3000000) return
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
  function sync(thread: Thread, turns: Turn[], scope: Set<string>, force = false) {
    if (!current) current = thread
    if (!sameThread(thread, current)) return
    const allowed = eligible(turns, scope)
    for (const turn of allowed) {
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
      media.scan(thread, turn, trusted ? match : undefined)
      // Page text may keep changing after a history load (edits and regenerations).
      if (
        trusted &&
        norm(turn.answer) &&
        !norm(turn.answer).includes(norm(match.answer)) &&
        !norm(match.answer).includes(norm(turn.answer))
      ) {
        save(thread, turn, 'page', force)
      }
      const data = trusted && match.answer ? { ...turn, answer: match.answer } : turn
      save(thread, data, trusted ? 'network' : 'page', force)
    }
  }
  function save(thread: Thread, data: Turn, source: 'page' | 'network', force: boolean) {
    if (!data.answer && !data.parts.length) return
    const key = source + ':' + data.key
    const version = JSON.stringify(data)
    if (last.get(key) === version) return
    // A moving stream gets checkpoints. A settled snapshot is written on the next pass.
    const now = Date.now()
    const change = pending.get(key)
    if (
      !force &&
      source === 'page' &&
      change?.version !== version &&
      now - (sentAt.get(key) ?? change?.since ?? now) < 15000
    ) {
      pending.set(key, { version, since: change?.since ?? now })
      return
    }
    pending.delete(key)
    sentAt.set(key, now)
    last.set(key, version)
    void ask({ type: 'observed', thread, turn: data, source }).catch(() => {
      last.delete(key)
    })
  }
  return { clear, sync }
}
