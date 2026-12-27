import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { threadProgress } from '../src/archive/records'
import { identify, threadKey } from '../src/shared/model'
import type { Write } from '../src/archive/store'

const { writes, flush } = vi.hoisted(() => ({
  writes: new Map<string, Pick<Write, 'retry' | 'error'>>(),
  flush: vi.fn(),
}))
vi.mock('../src/archive/cloud', () => ({ flush, writtenSince: () => 0 }))
vi.mock('../src/archive/store', () => {
  const outbox = {
    getAllKeys: ([from, to]: string[]) => [...writes.keys()].filter((key) => key >= from! && key <= to!),
    get: (key: string) => structuredClone(writes.get(key)),
    put: (value: Write, key: string) => writes.set(key, value),
    index: () => ({
      openKeyCursor() {
        const errors = [...writes].filter(([, row]) => row.error)
        function next(): unknown {
          const entry = errors.shift()
          return entry && { primaryKey: entry[0], key: entry[1].error, continue: next }
        }
        return next()
      },
    }),
  }
  return {
    db: {
      transaction: () => ({
        objectStore: (name: string) =>
          name === 'outbox' ? outbox : { get: () => ({ id: 'active', automatic: true }) },
      }),
    },
  }
})

const thread = identify('https://gemini.google.com/app/example')!.thread!
const request = { type: 'archiveProgress', thread, destination: 'active', since: 0 } as const
const key = async () => 'v3/gemini/' + (await threadKey(thread)) + '/'
beforeEach(() => {
  writes.clear()
  flush.mockClear()
  vi.stubGlobal('IDBKeyRange', { bound: (a: string, b: string) => [a, b] })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

it('reads only the current thread’s digests and leaves other failures on backoff', async () => {
  const prefix = await key()
  const sha = 'a'.repeat(64)
  const other = 'v3/gemini/other/assets/' + sha
  writes.set(other, { retry: 100, error: 'HTTP 403' })
  expect(await threadProgress(request)).toMatchObject({ pending: 0, pendingTurns: [], failure: undefined })
  writes.set(prefix + 'turns/' + sha, { retry: 100, error: 'HTTP 503' })
  writes.set(prefix + 'assets/' + sha, { retry: 100, error: 'HTTP 503' })
  writes.set(prefix + 'media/' + sha, { retry: 0 })
  expect(await threadProgress(request)).toMatchObject({
    pending: 3,
    pendingTurns: [sha],
    failure: 'HTTP 503',
  })
  expect(flush).not.toHaveBeenCalled()
  expect(await threadProgress({ ...request, retry: true })).toMatchObject({ pending: 3, failure: undefined })
  expect(flush).toHaveBeenCalledOnce()
  expect(writes.get(other)).toEqual({ retry: 100, error: 'HTTP 403' })
  expect(writes.get(prefix + 'assets/' + sha)).toEqual({ retry: 0 })
  expect(writes.get(prefix + 'turns/' + sha)).toEqual({ retry: 0 })
})

it('rejects an obsolete destination before retrying any uploads', async () => {
  const entry = (await key()) + 'media/' + 'b'.repeat(64)
  writes.set(entry, { retry: 100, error: 'HTTP 403' })
  await expect(threadProgress({ ...request, destination: 'old', retry: true })).rejects.toThrow(
    '归档范围已变更',
  )
  expect(flush).not.toHaveBeenCalled()
  expect(writes.get(entry)).toEqual({ retry: 100, error: 'HTTP 403' })
})
