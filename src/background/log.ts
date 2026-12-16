import { openDB, type DBSchema } from 'idb'
import { logLimit, sanitize, type Diagnostic, type LogEntry } from '../shared/log'

// Separate storage means clearing diagnostics can never remove an in-flight delivery.
interface LogStore extends DBSchema {
  events: { key: number; value: LogEntry }
}
const logs = openDB<LogStore>('askem-diagnostics', 1, {
  upgrade(db) {
    db.createObjectStore('events', { autoIncrement: true })
  },
})
export function log(data: Diagnostic) {
  const clean = sanitize(data)
  if (!clean) return
  const entry = { ...clean, at: new Date().toISOString(), version: chrome.runtime.getManifest().version }
  return logs
    .then(async (db) => {
      const tx = db.transaction('events', 'readwrite')
      const key = await tx.store.add(entry)
      if (key > logLimit) await tx.store.delete(IDBKeyRange.upperBound(key - logLimit))
      await tx.done
    })
    .catch(() => {}) // Diagnostic failures must not prevent a submission or cloud write.
}
export async function logSize() {
  return (await logs).count('events')
}
export async function readLogs() {
  return (await logs).getAll('events')
}
export async function clearLogs() {
  await (await logs).clear('events')
}
