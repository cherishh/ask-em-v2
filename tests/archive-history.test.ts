import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { history } from '../src/content/history'
import { identify, type Turn } from '../src/shared/model'
import type { ArchiveView } from '../src/content/archive-status'
import type { Request, ThreadProgress } from '../src/shared/protocol'

const ask = vi.hoisted(() => vi.fn<(request: Request) => Promise<ThreadProgress | string>>())
vi.mock('../src/shared/protocol', () => ({ ask }))
vi.mock('../src/content/media', () => ({
  mediaCollector: () => ({
    clear() {},
    scan() {},
    recheck() {},
    status: () => ({ reading: false, media: 0, captured: false }),
  }),
}))

const clean: ThreadProgress = { pending: 0, pendingTurns: [], inputs: [], written: 0 }
const thread = identify('https://gemini.google.com/app/archive-check')!.thread!
const turn: Turn = { key: '1', question: 'question', answer: 'reply', busy: false, parts: [] }
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('location', new URL(thread.url))
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('document', new EventTarget())
  ask.mockReset().mockImplementation(async (req) => (req.type === 'observed' ? req.turn.key : clean))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('discards a clean queue read that started before staging and a late failure after navigation', async () => {
  const changes: ArchiveView[] = []
  const h = history((state) => changes.push(state))
  const initial = Promise.withResolvers<ThreadProgress>()
  ask.mockReturnValueOnce(initial.promise)
  h.clear(thread, 'dest')
  await vi.advanceTimersByTimeAsync(100)
  h.sync('dest', thread, [turn], true)
  await vi.advanceTimersByTimeAsync(0)
  initial.resolve(clean)
  await vi.advanceTimersByTimeAsync(0)
  expect(changes.some((s) => s.phase === 'synced')).toBe(false)
  ask.mockResolvedValueOnce({ ...clean, pending: 1, pendingTurns: ['1'] })
  await vi.advanceTimersByTimeAsync(100)
  expect(changes.at(-1)).toMatchObject({ phase: 'syncing', verified: 0 })
  const stale = Promise.withResolvers<ThreadProgress>()
  ask.mockReturnValueOnce(stale.promise)
  h.check()
  await vi.advanceTimersByTimeAsync(100)
  h.clear()
  stale.resolve({ ...clean, pending: 1, failure: 'HTTP 503' })
  await vi.advanceTimersByTimeAsync(100)
  expect(changes.at(-1)?.phase).toBe('syncing')
})

it('keeps virtualized turns on recheck and sends a fresh probe for the mounted rows', async () => {
  const changes: ArchiveView[] = []
  const h = history((state) => changes.push(state))
  h.clear(thread, 'dest')
  const other = { ...turn, key: '2', hasUploads: true }
  h.sync('dest', thread, [turn, other], true)
  await vi.advanceTimersByTimeAsync(150)
  expect(changes.at(-1)).toMatchObject({ phase: 'limited', total: 2, verified: 1 })
  ask.mockClear()
  h.recheck(true)
  h.sync('dest', thread, [turn], true)
  await vi.advanceTimersByTimeAsync(150)
  expect(ask).toHaveBeenCalledWith(expect.objectContaining({ type: 'archiveProgress', retry: true }))
  expect(ask.mock.calls.filter(([req]) => req.type === 'observed')).toHaveLength(1)
  expect(changes.at(-1)).toMatchObject({ phase: 'limited', total: 2, verified: 1, inputs: 1 })
  h.clear()
})
