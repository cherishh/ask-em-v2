import { beforeEach, expect, it, vi } from 'vitest'
import type { Attempt } from '../src/archive/store'
import { attemptLifetime, identify, type Result, type Group } from '../src/shared/model'
import { attemptKey, reserve, connect, progressAttempt, settle, deliveries } from '../src/background/attempts'

// Detached values reproduce the stale snapshots that a long-running worker
// can hold. Real IndexedDB transaction behavior is exercised in browser.mjs.
const { tables } = vi.hoisted(() => {
  const tables = { attempts: new Map(), groups: new Map(), members: new Map() }
  return { tables }
})
vi.mock('../src/archive/store', () => {
  function objectStore(name: keyof typeof tables) {
    const table = tables[name]
    return {
      get: (key: string) => structuredClone(table.get(key)),
      getAll: () => structuredClone([...table.values()]),
      put: (value: unknown, key: string) => table.set(key, structuredClone(value)),
      add: (value: unknown, key: string) => {
        if (table.has(key)) throw Error('duplicate')
        table.set(key, structuredClone(value))
      },
    }
  }
  return {
    db: {
      getAll: (name: keyof typeof tables) => objectStore(name).getAll(),
      transaction: () => ({ store: objectStore('attempts'), objectStore }),
    },
  }
})

const thread = identify('https://claude.ai/chat/one')!.thread!
const another = identify('https://claude.ai/chat/other')!.thread!
const confirmed: Result = { outcome: 'confirmed', thread, turn: 'first' }
const timeout: Result = { outcome: 'uncertain', reason: '请在原页确认，未自动重发' }
function task(id = 'first'): Attempt {
  return {
    id,
    group: 'g',
    sourceTab: 1,
    source: 'gemini',
    provider: 'claude',
    started: Date.now(),
    files: [],
  }
}
async function start() {
  const a = task()
  await reserve([a])
  expect(await connect(a, 2, 'document')).toBe(true)
  await progressAttempt(a.id, a.provider, 2, { pageId: 'document', thread })
  return a
}
beforeEach(() => {
  vi.unstubAllGlobals()
  for (const table of Object.values(tables)) table.clear()
  tables.groups.set('g', { id: 'g', members: {}, last: [], activeAt: Date.now() } satisfies Group)
})
it('keeps the same review deadline and only focuses the original candidate document', async () => {
  const a = await start()
  const group = tables.groups.get(a.group)
  const tabs = {
    get: async () => ({ url: thread.url }),
    sendMessage: vi.fn(async () => ({ pageId: 'document', url: thread.url })),
  }
  vi.stubGlobal('chrome', { tabs })
  const check = async () => (await deliveries(group, 1, 'gemini', undefined, true))[0]!
  const { clickedAt } = tables.attempts.get(attemptKey(a))
  expect(await check()).toMatchObject({ checkAt: clickedAt + 6000, unavailable: false })
  await progressAttempt(a.id, a.provider, 2, { pageId: 'document' })
  expect((await check()).checkAt).toBe(clickedAt + 6000)
  tabs.sendMessage.mockResolvedValue({ pageId: 'replaced', url: thread.url })
  expect((await check()).unavailable).toBe(true)
  expect(await deliveries(group, 2, 'chatgpt')).toEqual([])
})
it('cannot downgrade a confirmed receipt from a stale recovery snapshot', async () => {
  const old = await start()
  await settle(old, confirmed)
  expect(await settle(old, timeout)).toBeUndefined()
  expect(tables.attempts.get(attemptKey(old)).result).toEqual(confirmed)
  expect(tables.members.size).toBe(1)
})
it('accepts only one late receipt for the pinned document and account', async () => {
  const a = await start()
  await settle(a, timeout)
  expect(await progressAttempt(a.id, a.provider, 3, { pageId: 'document', thread })).toBeUndefined()
  expect(await progressAttempt(a.id, a.provider, 2, { pageId: 'other', thread })).toBeUndefined()
  expect(await progressAttempt(a.id, a.provider, 2, { pageId: 'document', thread: another })).toBeUndefined()
  expect(await settle(a, { ...confirmed, thread: another })).toBeUndefined()
  expect(tables.members.size).toBe(0)
  expect((await settle(a, confirmed))?.late).toBe(true)
  expect(await settle(a, confirmed)).toBeUndefined()
  expect(tables.groups.get('g').members.claude.thread).toEqual(thread)
})
it('never revives removed links or reveals one-shot results in unrelated tabs', async () => {
  const a = await start()
  await settle(a, timeout)
  tables.groups.clear()
  await settle(a, confirmed)
  expect(tables.members.size).toBe(0)
  expect(tables.groups.size).toBe(0)
  expect(await deliveries(undefined, 1, 'gemini', a.id)).toEqual([])
  const once = { ...task('one-shot'), transient: true }
  await reserve([once])
  expect(await deliveries(undefined, 2, 'gemini', once.id)).toEqual([])
  expect(await deliveries(undefined, 1, 'gemini', once.id)).toHaveLength(1)
})
it('reserves across worker lifetimes and rejects expired and superseded receipts', async () => {
  const a = await start()
  expect((await reserve([task('next')])).has('claude')).toBe(true)
  await settle(a, timeout)
  expect(await settle(a, confirmed)).toBeUndefined()
  const expired = { ...a, started: Date.now() - attemptLifetime - 1 }
  tables.attempts.set(attemptKey(a), expired)
  expect(await settle(expired, confirmed)).toBeUndefined()
  expect(tables.members.size).toBe(0)
})
