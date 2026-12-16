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
  groups: { key: string; value: Group }
  members: { key: string; value: Member }
  attempts: { key: string; value: Attempt }
  files: { key: string; value: { bytes: Blob; created: number } }
}
export const db = openDB<Schema>('askem-2', 1, {
  upgrade(store) {
    for (const name of ['outbox', 'groups', 'members', 'attempts', 'files'] as const)
      store.createObjectStore(name)
  },
})
