import type { ThreadProgress } from '../shared/protocol'

export type ArchivePhase =
  | 'off'
  | 'blank'
  | 'checking'
  | 'empty'
  | 'syncing'
  | 'streaming'
  | 'partial'
  | 'limited'
  | 'failed'
  | 'synced'
export type ArchiveView = {
  phase: ArchivePhase
  total?: number
  verified?: number
  records?: number
  written?: number
  pending?: number
  failure?: string
  missing?: number
  unmatched?: number
  media?: number
  inputs?: number
  previews?: number
}
export type ObservedTurn = {
  key: string
  busy: boolean
  question: boolean
  answer: boolean
  hasMedia: boolean
  uploads: boolean
  recovered?: boolean
  previews?: number
  media: number
  reading: boolean
  digests: (string | undefined)[]
}

// A staged record is confirmed only by a later queue snapshot for the same
// destination and thread. Count native turns once across page/network versions.
export function archiveView(
  rows: ObservedTurn[],
  queue: ThreadProgress | undefined,
  unmatched: number,
  failed: boolean,
  settled: boolean,
): ArchiveView {
  const pending = new Set(queue?.pendingTurns)
  const originals = new Map(queue?.inputs.map((item) => [item.turn, !item.missing]))
  const pendingFiles = queue && queue.pending > queue.pendingTurns.length
  let verified = 0,
    records = 0,
    missing = 0,
    media = 0,
    inputs = 0,
    previews = 0
  let busy = false,
    reading = false,
    staging = false
  for (const row of rows) {
    busy ||= row.busy
    reading ||= row.reading
    const hasUploads = row.uploads || originals.has(row.key)
    const complete = (row.question || hasUploads) && row.answer
    if (!row.busy && !complete && !row.reading) missing++
    const unverifiedInput = hasUploads && !originals.get(row.key) && !row.recovered
    if (queue && unverifiedInput) inputs++
    if (unverifiedInput && queue && !pendingFiles) previews += row.previews ?? 0
    media += row.media
    if (!row.digests.length || !row.digests.every((sha) => sha && !pending.has(sha))) staging = true
    else if (queue && !row.busy) {
      records++
      const waitingForFiles = pendingFiles && (hasUploads || row.hasMedia)
      if (complete && !row.reading && !row.media && !unverifiedInput && !waitingForFiles) verified++
    }
  }
  function phase(): ArchivePhase {
    if (failed || queue?.failure) return 'failed'
    if (!queue) return 'checking'
    if (busy) return 'streaming'
    if (queue.pending || reading || staging) return 'syncing'
    if (!rows.length) return settled ? 'empty' : 'checking'
    if (missing || unmatched) return 'partial'
    if (inputs || media) return 'limited'
    return 'synced'
  }
  return {
    phase: phase(),
    total: rows.length,
    verified,
    records,
    missing,
    unmatched,
    media,
    inputs,
    previews,
    written: queue?.written,
    pending: queue?.pending,
    failure: queue?.failure,
  }
}
