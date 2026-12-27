import { defaultLimit, parseLimit } from '../shared/retention'
import { openDB, unwrap, type DBSchema, type IDBPTransaction } from 'idb'
import type { Group, Member, Result, Provider, Thread } from '../shared/model'
export type Destination = { id: string; origin: string; token: string; automatic?: boolean }
export interface Write {
  destination: string
  key: string
  body: Blob
  sha: string
  created: number
  attempts: number
  error?: string
  retry: number
}
export interface Attempt {
  destination?: string
  id: string
  sourceTab: number
  tab?: number
  provider: Provider
  files: string[]
  started: number
  result?: Result
  dispatched?: boolean
  source?: Provider
  pageId?: string
  candidate?: Thread
  clickedAt?: number
  blocked?: boolean
  transient?: boolean
  group: string
}
interface Schema extends DBSchema {
  destination: { key: 'active'; value: Destination }
  outbox: { key: string; value: Write; indexes: { errors: string } }
  groups: { key: string; value: Group; indexes: { recent: number } }
  preferences: { key: 'recentEnabled' | 'recentLimit'; value: boolean | number }
  members: { key: string; value: Member; indexes: { group: string } }
  attempts: { key: string; value: Attempt }
  files: { key: string; value: { bytes: Blob; created: number } }
}

export const libraryStores = ['groups', 'members', 'preferences'] as const
type LibraryTransaction = IDBPTransaction<Schema, typeof libraryStores, 'readwrite'>

export async function retention(tx: LibraryTransaction) {
  const prefs = tx.objectStore('preferences')
  const enabled = (await prefs.get('recentEnabled')) !== false
  const limit = parseLimit(await prefs.get('recentLimit'))
  return { enabled, limit }
}

// Delete both directions of a link in the same transaction as the preference
// change or new submission. Delivery and the archive queue survive.
export async function prune(tx: LibraryTransaction, keep: number, remove?: string) {
  const groups = tx.objectStore('groups')
  const members = tx.objectStore('members')
  const ids = await groups.index('recent').getAllKeys()
  const dropped =
    remove !== undefined ? ids.filter((id) => id === remove) : ids.slice(0, Math.max(0, ids.length - keep))
  for (const id of dropped) {
    for (const key of await members.index('group').getAllKeys(id)) await members.delete(key)
    await groups.delete(id)
  }
  return dropped.length
}

export const db = openDB<Schema>('askem-2', 5, {
  upgrade(store, oldVersion, _next, tx) {
    if (!oldVersion) {
      for (const name of ['outbox', 'groups', 'members', 'attempts', 'files'] as const)
        store.createObjectStore(name)
    }
    tx.objectStore('outbox').createIndex('errors', 'error')
    if (oldVersion >= 3) unwrap(store).deleteObjectStore('captures')
    if (oldVersion === 4) return // Keep the destination and its pending writes.
    store.createObjectStore('destination')
    if (oldVersion) void tx.objectStore('outbox').clear()
    if (oldVersion >= 3) return
    const groups = tx.objectStore('groups')
    if (oldVersion < 2) {
      groups.createIndex('recent', 'activeAt')
      store.createObjectStore('preferences')
    }
    const members = tx.objectStore('members')
    members.createIndex('group', 'group')
    if (!oldVersion) return
    // v2 kept hidden groups without activeAt. Never repopulate the user's list.
    void Promise.all([groups.getAll(), tx.objectStore('preferences').get('recentEnabled')]).then(
      ([rows, enabled]) => {
        const retained = new Set(
          rows
            .filter((g) => g.activeAt && enabled !== false)
            .sort((a, b) => b.activeAt! - a.activeAt!)
            .slice(0, defaultLimit)
            .map((g) => g.id),
        )
        for (const row of rows) if (!retained.has(row.id)) void groups.delete(row.id)
        void members.openCursor().then(async (cursor) => {
          while (cursor) {
            if (!retained.has(cursor.value.group)) await cursor.delete()
            cursor = await cursor.continue()
          }
        })
      },
    )
  },
})
