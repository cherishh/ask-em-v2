import { log } from '../background/log'
import { ARCHIVE_ORIGIN } from '../shared/endpoint'
import { message, sha256 } from '../shared/model'
import { db, type Write } from './store'

export async function secret(): Promise<string | undefined> {
  return (await chrome.storage.local.get('archiveKey')).archiveKey as string | undefined
}
async function http(path: string, key: string, write?: Write) {
  const headers: Record<string, string> = { Authorization: 'Bearer ' + key }
  if (write) headers['X-Content-SHA256'] = write.sha
  return fetch(ARCHIVE_ORIGIN + '/' + path, {
    method: write ? 'PUT' : 'GET',
    headers,
    body: write?.body,
    redirect: 'error',
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(write ? 90000 : 9500),
  })
}
export async function pair(key: string) {
  if (!/^[0-9a-f]{64}$/.test(key) || !(await http('health', key)).ok) throw Error('配对失败，请检查密钥')
  await chrome.storage.local.set({ archiveKey: key })
  await flush(true)
}
export async function remote<T>(path: string): Promise<T | undefined> {
  const key = await secret()
  if (!key) return
  const res = await http(path, key)
  if (res.status === 404) return
  if (!res.ok) throw Error('归档连接失败 ' + res.status)
  return res.json()
}
export async function enqueue(path: string, body: Blob, sha: string) {
  const store = await db
  const tx = store.transaction('outbox', 'readwrite')
  const old = await tx.store.get(path)
  if (!old) await tx.store.add({ key: path, body, sha, created: Date.now(), attempts: 0, retry: 0 }, path)
  await tx.done
  if (old && old.sha !== sha) throw Error('归档记录冲突')
}
export async function record(path: string, value: object) {
  const json = JSON.stringify({ v: 1, ...value })
  await enqueue(path, new Blob([json], { type: 'application/json' }), await sha256(json))
}
let active: Promise<void> | undefined
let again = false
export const archiveHealth = new EventTarget()
export function flush(force = false): Promise<void> {
  if (active) {
    again = true
    return active
  }
  active = drain(force).finally(() => {
    active = undefined
    if (again) {
      again = false
      void flush()
    }
  })
  return active
}
async function drain(force: boolean) {
  const token = await secret()
  if (!token) return
  const store = await db
  const keys = await store.getAllKeys('outbox')
  const started = Date.now()
  let count = 0,
    failed = 0,
    recovered = false
  for (const path of keys) {
    const write = await store.get('outbox', path)
    if (!write || (!force && write.retry > Date.now())) continue
    try {
      const response = await http(path, token, write)
      if (!response.ok) throw Error('HTTP ' + response.status)
      await store.delete('outbox', path)
      if (write.error) recovered = true
      count++
    } catch (e) {
      write.error = message(e).startsWith('HTTP') ? message(e) : '网络不可用'
      write.attempts++
      if (++failed === 1)
        void log({
          event: 'archive_failure',
          attempt: write.attempts,
          http: Number(/^HTTP (\d{3})$/.exec(write.error)?.[1]),
          reason: write.error === '网络不可用' ? 'network' : undefined,
        })
      write.retry = Date.now() + Math.min(3600000, 15000 * 2 ** Math.min(8, write.attempts))
      await store.put('outbox', write, path)
    }
  }
  if (count || failed) void log({ event: 'archive_write', count, failed, ms: Date.now() - started })
  if (failed || recovered) archiveHealth.dispatchEvent(new Event('change'))
}
export async function progress() {
  const store = await db
  const pending = await store.count('outbox')
  const items = await store.getAll('outbox', undefined, 20)
  return { paired: !!(await secret()), pending, failure: items.find((w) => w.error)?.error }
}
