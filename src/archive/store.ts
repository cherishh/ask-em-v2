import { openDB, type DBSchema } from 'idb'
import type { Group, Member, Result, Provider } from '../shared/model'
export interface Write {
  key: string
  body: Blob
  sha: string
  created: number
  attempts: number
  error?: string
  retry: number
}
export interface Attempt {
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
  outbox: { key: string; value: Write }
  groups: { key: string; value: Group; indexes: { recent: number } }
  preferences: { key: 'recentEnabled'; value: boolean }
  members: { key: string; value: Member }
  attempts: { key: string; value: Attempt }
  files: { key: string; value: { bytes: Blob; created: number } }
}
export const recentLimit = 3

// Keep membership and routing intact. Only the local title and recency belong to the list.
export function forgetRecent(group: Group) {
  delete group.activeAt
  delete group.title
  delete group.titleFrom
  return group
}

export const db = openDB<Schema>('askem-2', 2, {
  upgrade(store, oldVersion, _next, tx) {
    if (!oldVersion) {
      for (const name of ['outbox', 'groups', 'members', 'attempts', 'files'] as const)
        store.createObjectStore(name)
    }
    const groups = tx.objectStore('groups')
    groups.createIndex('recent', 'activeAt')
    store.createObjectStore('preferences')
    if (oldVersion === 1) {
      // Older versions only limited the UI. Prune the hidden history during upgrade.
      void groups.getAll().then((rows) => {
        let kept = 0
        for (const group of rows.sort((a, b) => (b.activeAt ?? 0) - (a.activeAt ?? 0))) {
          if (group.activeAt && kept++ < recentLimit) continue
          if (group.activeAt !== undefined || group.title || group.titleFrom)
            void groups.put(forgetRecent(group), group.id)
        }
      })
    }
  },
})
