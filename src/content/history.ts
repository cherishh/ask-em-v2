import { mediaCollector } from './media'
import { validImages, type ChatInputs } from '../archive/chatgpt-inputs'
import type { Artifact } from '../providers/outputs'
import { turnElement } from '../providers/dom'
import { ask, type ThreadProgress } from '../shared/protocol'
import { archiveView, type ArchiveView } from './archive-status'
import { identify, norm, sameThread, type Thread, type Turn } from '../shared/model'

// Deduplicate virtualized rows by the site's own ID, never by question
// text. A later overlapping window can supply the missing predecessor.
export function orderedTurns(turns: Turn[], prior: Map<string, string>) {
  const rows = new Map<string, Turn>()
  for (const turn of turns) {
    if (!turn.key || (!turn.hasUploads && !turn.question.trim() && !turn.answer.trim() && !turn.parts.length))
      continue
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
  inputs?: ChatInputs
  files?: { id: string; name: string; offset?: number }[]
  artifacts?: Artifact[]
}
export function history(onStatus: (status: ArchiveView) => void) {
  const media = mediaCollector(staged)
  let current: Thread | undefined
  let target: string | undefined
  let since = 0,
    generation = 0,
    revision = 0,
    timer = 0
  let queue: ThreadProgress | undefined
  let unavailable = false
  let rescanning = false
  let previousStatus = ''
  const seen = new Map<
    string,
    { busy: boolean; question: boolean; answer: boolean; uploads: boolean; references: string[] }
  >()
  const inputs = new Map<string, boolean>()
  let written = 0
  const failed = new Set<string>()
  const owners = new WeakMap<HTMLElement, { thread: Thread; key: string; question: string }>()
  const prior = new Map<string, string>()
  const last = new Map<string, { version: string; sha?: string }>()
  const rich: Extract[] = []
  const pending = new Map<
    string,
    { version: string; since: number; changed: number; turn: Turn; previous?: string }
  >()
  function clear(thread?: Thread, destination?: string) {
    generation++
    clearTimeout(timer)
    timer = 0
    since = Date.now()
    target = destination
    queue = undefined
    unavailable = false
    rescanning = false
    previousStatus = ''
    seen.clear()
    inputs.clear()
    written = 0
    failed.clear()
    media.clear()
    current = thread
    prior.clear()
    pending.clear()
    last.clear()
    rich.length = 0
    if (thread && target) check()
  }
  function display() {
    if (!current || !target || rescanning) return
    const rows = Array.from(seen, ([key, row]) => {
      const { reading, media: missing, captured, previews, recovered } = media.status(key, row.references)
      const digests = [pending.has('page:' + key) ? undefined : last.get('page:' + key)?.sha]
      const extra = last.get('network:' + key)
      if (extra) digests.push(extra.sha)
      return {
        key,
        busy: row.busy,
        question: row.question,
        answer: row.answer || captured,
        hasMedia: captured || !!row.references.length,
        uploads: row.uploads,
        previews,
        recovered,
        reading,
        media: missing,
        digests,
      }
    })
    const unseen = new Set(
      rich.flatMap((r) =>
        r.key &&
        !seen.has(r.key) &&
        !(current?.provider === 'claude' && rows.some((row) => row.key.includes(r.key!)))
          ? [r.key]
          : [],
      ),
    )
    const status = archiveView(
      rows,
      queue,
      unseen.size,
      unavailable || !!failed.size,
      Date.now() - since >= 4000,
    )
    const serialized = JSON.stringify(status)
    if (serialized === previousStatus) return
    previousStatus = serialized
    onStatus(status)
  }
  // A queue read started before a new enqueue cannot prove that write completed.
  function staged() {
    revision++
    queue = undefined
    check()
  }
  function check(retry = false) {
    if (!current || !target) return
    if (timer && !retry) return
    clearTimeout(timer)
    timer = window.setTimeout(
      async () => {
        timer = 0
        if (!current || !target || !sameThread(current, identify(location.href)?.thread)) return
        const run = generation,
          version = ++revision
        try {
          const next = await ask<ThreadProgress>({
            type: 'archiveProgress',
            thread: current,
            destination: target,
            since,
            retry,
          })
          if (run !== generation || version !== revision) return
          // The MV3 worker can sleep between two checks of an open chat.
          // Retain its visit-only counters, never a stale outbox snapshot.
          for (const item of next.inputs) inputs.set(item.turn, item.missing)
          written = Math.max(written, next.written)
          queue = { ...next, written, inputs: Array.from(inputs, ([turn, missing]) => ({ turn, missing })) }
          unavailable = false
        } catch {
          if (run !== generation || version !== revision) return
          unavailable = true
          queue = undefined
        }
        display()
      },
      retry ? 0 : 100,
    )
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
          (row.answer || row.artifacts?.length || row.files?.length || row.inputs?.length) &&
          row.answer.length < 500000
        )
          rich.push({
            question: row.question,
            inputs: current.provider === 'chatgpt' && row.key ? validImages(row.inputs) : undefined,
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
    rescanning = false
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
      media.scan(destination, thread, turn, trusted ? match : undefined, inputs.get(turn.key) === false)
      seen.set(turn.key, {
        busy: turn.busy,
        question: !!turn.question.trim(),
        answer: !!turn.answer.trim() || !!(trusted && match.answer.trim()),
        uploads: !!turn.hasUploads || !!seen.get(turn.key)?.uploads,
        references: turn.parts.flatMap((p) =>
          'availability' in p && p.availability === 'reference' && p.type !== 'link'
            ? [p.slot ?? p.label]
            : [],
        ),
      })
      save(destination, thread, turn, previous, 'page', force)
      // A structured answer can preserve Markdown. Never replace the
      // visible page snapshot with an earlier network response.
      if (trusted && match.answer && match.answer !== turn.answer && !turn.busy)
        save(destination, thread, { ...turn, answer: match.answer }, previous, 'network', force)
    }
    display()
    if (unavailable || queue?.pending) check()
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
    if (sent?.version === version) {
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
    const record = { version: entry, sha: undefined as string | undefined }
    last.set(key, record)
    void ask<string>({ type: 'observed', destination, thread, turn: snapshot, previous, source })
      .then((sha) => {
        if (last.get(key) !== record) return
        if (!sha) throw Error('Missing archive receipt')
        failed.delete(key)
        record.sha = sha
        staged()
      })
      .catch(() => {
        if (last.get(key) !== record) return
        last.delete(key)
        failed.add(key)
        display()
      })
  }
  function recheck(retry = false) {
    if (!current || !target) return
    // Re-probe each row when it is mounted again. An offscreen row's
    // previous evidence must not disappear when switching tabs.
    for (const record of last.values()) record.version = ''
    rescanning = true
    queue = undefined
    unavailable = false
    revision++
    previousStatus = ''
    onStatus({ phase: 'checking' })
    media.recheck()
    check(retry)
  }
  return { clear, sync, recheck, check }
}
