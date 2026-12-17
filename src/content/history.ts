import { ask } from '../shared/protocol'
import { norm, sameThread, type Thread, type Turn } from '../shared/model'

// Never archive a visible row preceding the first explicitly linked turn.
export function eligible(turns: Turn[], first: string, known: Set<string>) {
  let started = false
  return turns.filter((turn) => {
    if (turn.key === first || known.has(turn.key)) started = true
    if (started) known.add(turn.key)
    return started
  })
}
export type Extract = { key?: string; question: string; answer: string }
export function history() {
  let current: Thread | undefined
  const known = new Set<string>(),
    last = new Map<string, string>()
  const rich: Extract[] = []
  const pending = new Map<string, { version: string; since: number }>()
  const sentAt = new Map<string, number>()
  function clear(thread?: Thread) {
    current = thread
    pending.clear()
    sentAt.clear()
    known.clear()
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
      for (const row of packet.extracts.slice(-100)) {
        if (
          typeof row?.question === 'string' &&
          typeof row.answer === 'string' &&
          row.answer &&
          row.answer.length < 500000
        )
          rich.push({
            question: row.question,
            answer: row.answer,
            key: typeof row.key === 'string' ? row.key : undefined,
          })
      }
      if (rich.length > 120) rich.splice(0, rich.length - 120)
    } catch {}
  })
  function sync(thread: Thread, turns: Turn[], scope: string | Set<string>, force = false) {
    if (!current) current = thread
    if (!sameThread(thread, current)) return
    const allowed =
      typeof scope === 'string' ? eligible(turns, scope, known) : turns.filter((t) => scope.has(t.key))
    for (const turn of allowed) {
      const matches = rich.filter((r) =>
        r.key ? r.key === turn.key : norm(r.question) === norm(turn.question),
      )
      const match = matches.at(-1)
      const trusted =
        match &&
        (match.key ||
          (matches.length === 1 &&
            turns.filter((t) => norm(t.question) === norm(turn.question)).length === 1))
      // Page text may keep changing after a history load (edits and regenerations).
      if (
        trusted &&
        norm(turn.answer) &&
        !norm(turn.answer).includes(norm(match.answer)) &&
        !norm(match.answer).includes(norm(turn.answer))
      ) {
        save(thread, turn, 'page', force)
      }
      const data = trusted ? { ...turn, answer: match.answer } : turn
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
  return { clear, sync, known }
}
