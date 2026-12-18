import { defaultLimit, parseLimit } from '../shared/retention'
import { openDB, type DBSchema, type IDBPTransaction } from 'idb'
import type { Group, Member, Result, Provider } from '../shared/model'
export type Destination = { id: string; origin: string; token: string }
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
  group: string
}
interface Schema extends DBSchema {
  destination: { key: 'active'; value: Destination }
  outbox: { key: string; value: Write }
  groups: { key: string; value: Group; indexes: { recent: number } }
  preferences: { key: 'recentEnabled' | 'recentLimit'; value: boolean | number }
  members: { key: string; value: Member; indexes: { group: string } }
  captures: {
    key: [string, string]
    value: {
      archive: string
      expires: number
      destination: string
      at?: number
      revisions?: Record<string, string>
    }
    indexes: { expires: number }
  }
  attempts: { key: string; value: Attempt }
  files: { key: string; value: { bytes: Blob; created: number } }
}

export const libraryStores = ['groups', 'members', 'preferences', 'captures', 'destination'] as const
type LibraryTransaction = IDBPTransaction<Schema, typeof libraryStores, 'readwrite'>

export async function retention(tx: LibraryTransaction) {
  const prefs = tx.objectStore('preferences')
  const enabled = (await prefs.get('recentEnabled')) !== false
  const limit = parseLimit(await prefs.get('recentLimit'))
  return { enabled, limit }
}

// Delete both directions of a link in the same transaction as the preference
// change or new submission. Pending transfers and exact-turn captures survive.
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

export const db = openDB<Schema>('askem-2', 4, {
  upgrade(store, oldVersion, _next, tx) {
    if (!oldVersion) {
      for (const name of ['outbox', 'groups', 'members', 'attempts', 'files'] as const)
        store.createObjectStore(name)
    }
    // Legacy test queues have no destination identity. Never send them to a newly connected server.
    store.createObjectStore('destination')
    if (oldVersion) void tx.objectStore('outbox').clear()
    if (oldVersion >= 3) {
      void tx.objectStore('captures').clear()
      return
    }
    const groups = tx.objectStore('groups')
    if (oldVersion < 2) {
      groups.createIndex('recent', 'activeAt')
      store.createObjectStore('preferences')
    }
    const members = tx.objectStore('members')
    members.createIndex('group', 'group')
    store.createObjectStore('captures').createIndex('expires', 'expires')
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
