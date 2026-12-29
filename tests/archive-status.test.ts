import { expect, it } from 'vitest'
import { archiveView, type ObservedTurn } from '../src/content/archive-status'
import type { ThreadProgress } from '../src/shared/protocol'

const clean: ThreadProgress = { pending: 0, pendingTurns: [], written: 0, inputs: [] }
const turn: ObservedTurn = {
  key: 'a',
  busy: false,
  question: true,
  answer: true,
  hasMedia: false,
  uploads: false,
  media: 0,
  reading: false,
  digests: ['page', 'structured'],
}
const view = (rows: ObservedTurn[], queue = clean) => archiveView(rows, queue, 0, false, true)

it('needs both an identifiable turn and a fresh queue snapshot before reporting success', () => {
  expect(archiveView([], clean, 0, false, false).phase).toBe('checking')
  expect(view([]).phase).toBe('empty')
  expect(archiveView([turn], undefined, 0, false, true).phase).toBe('checking')
  for (const digests of [[], [undefined], ['page', undefined]]) {
    expect(view([{ ...turn, digests }])).toMatchObject({ phase: 'syncing', verified: 0 })
  }
})

it('counts a native turn once and waits for every version and pending asset', () => {
  const rows = [turn, { ...turn, key: 'b', digests: ['other'] }]
  const queue = { ...clean, pending: 1, pendingTurns: ['structured'] }
  expect(view(rows, queue)).toMatchObject({ phase: 'syncing', total: 2, verified: 1 })
  expect(view(rows, { ...queue, pendingTurns: [] }).phase).toBe('syncing')
  expect(view(rows, { ...clean, written: 3 })).toMatchObject({
    phase: 'synced',
    total: 2,
    verified: 2,
    written: 3,
  })
})

it('distinguishes streaming, absent replies, unreadable media and unmatched history', () => {
  expect(view([{ ...turn, question: false }])).toMatchObject({ phase: 'partial', missing: 1, verified: 0 })
  const question = { ...turn, answer: false }
  expect(view([{ ...question, busy: true }])).toMatchObject({ phase: 'streaming', missing: 0 })
  expect(view([{ ...question, reading: true }])).toMatchObject({ phase: 'syncing', missing: 0 })
  expect(view([question])).toMatchObject({ phase: 'partial', missing: 1, verified: 0, records: 1 })
  expect(view([{ ...turn, media: 2 }])).toMatchObject({ phase: 'limited', media: 2, verified: 0 })
  expect(archiveView([turn], clean, 2, false, true)).toMatchObject({ phase: 'partial', unmatched: 2 })
})

it('does not treat a historical upload preview or a different turn’s files as proof', () => {
  expect(view([turn], { ...clean, inputs: [{ turn: 'a', missing: true }] })).toMatchObject({
    phase: 'limited',
    inputs: 1,
    verified: 0,
  })
  expect(view([{ ...turn, hasMedia: true }], { ...clean, pending: 1 })).toMatchObject({
    phase: 'syncing',
    verified: 0,
  })
  const rows = [{ ...turn, uploads: true, question: false }]
  expect(view(rows, { ...clean, inputs: [{ turn: 'other', missing: false }] })).toMatchObject({
    phase: 'limited',
    inputs: 1,
    verified: 0,
  })
  expect(view(rows, { ...clean, inputs: [{ turn: 'a', missing: false }] })).toMatchObject({
    phase: 'synced',
    inputs: 0,
    verified: 1,
  })
})

it('keeps verified message records visible when every turn has an unresolved file', () => {
  const rows = [
    { ...turn, uploads: true },
    { ...turn, key: 'b', media: 1, hasMedia: true },
  ]
  expect(view(rows)).toMatchObject({
    phase: 'limited',
    total: 2,
    verified: 0,
    records: 2,
    inputs: 1,
    media: 1,
  })
})

it('surfaces local and server failures even if other work is still in progress', () => {
  expect(archiveView([turn], undefined, 0, true, false).phase).toBe('failed')
  const queue = { ...clean, pending: 1, failure: 'HTTP 503' }
  expect(view([{ ...turn, busy: true }], queue)).toMatchObject({ phase: 'failed', failure: 'HTTP 503' })
})

it('shows preview-only coverage as a note rather than a failed message upload', () => {
  const row = { ...turn, uploads: true, previews: 1 }
  expect(view([row])).toMatchObject({ phase: 'limited', records: 1, verified: 0, previews: 1, inputs: 1 })
  expect(view([{ ...row, recovered: true }])).toMatchObject({ phase: 'synced', previews: 0, verified: 1 })
  expect(view([row], { ...clean, pending: 1 })).toMatchObject({ phase: 'syncing', previews: 0 })
})
