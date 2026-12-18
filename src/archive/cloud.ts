import { log } from '../background/log'
import { archiveOrigin, permission, validToken } from '../shared/endpoint'
import { message, sha256 } from '../shared/model'
import { db, type Destination, type Write } from './store'

export const archiveHealth = new EventTarget()
export async function destination() {
  return (await db).get('destination', 'active')
}
let controller: AbortController | undefined

async function http(dest: Destination, write?: Write) {
  if (!(await chrome.permissions.contains(permission(dest.origin)))) throw Error('permission')
  const headers: Record<string, string> = { Authorization: 'Bearer ' + dest.token }
  if (write) headers['X-Content-SHA256'] = write.sha
  const timeout = AbortSignal.timeout(write ? 90000 : 10000)
  return fetch(dest.origin + '/' + (write?.key ?? 'health'), {
    method: write ? 'PUT' : 'GET',
    headers,
    body: write?.body,
    redirect: 'error',
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: write && controller ? AbortSignal.any([timeout, controller.signal]) : timeout,
  })
}

export async function pair(endpoint: string, token: string) {
  const origin = archiveOrigin(endpoint)
  if (!validToken(token)) throw Error('token')
  const dest = { id: crypto.randomUUID(), origin, token }
  const response = await http(dest)
  if (response.status !== 204) throw Error('health')
  // Never replace another destination implicitly, even from a stale settings tab.
  await (await db).add('destination', dest, 'active')
}
export async function disconnect(id: string, discard: boolean) {
  const tx = (await db).transaction(['destination', 'outbox', 'captures'], 'readwrite')
  const current = await tx.objectStore('destination').get('active')
  if (!current || current.id !== id) throw Error('changed')
  if (!discard && (await tx.objectStore('outbox').count())) throw Error('pending')
  controller?.abort()
  await Promise.all([
    tx.objectStore('destination').clear(),
    tx.objectStore('outbox').clear(),
    tx.objectStore('captures').clear(),
  ])
  await tx.done
  // Do not revoke required permissions if a user supplied a required site origin.
  if (!chrome.runtime.getManifest().host_permissions?.includes(current.origin + '/*'))
    await chrome.permissions.remove(permission(current.origin)).catch(() => {})
}

export async function enqueue(id: string | undefined, path: string, body: Blob, sha: string) {
  if (!id) return
  const tx = (await db).transaction(['destination', 'outbox'], 'readwrite')
  if ((await tx.objectStore('destination').get('active'))?.id !== id) return
  const queue = tx.objectStore('outbox')
  const old = await queue.get(path)
  if (!old)
    await queue.add(
      { destination: id, key: path, body, sha, created: Date.now(), attempts: 0, retry: 0 },
      path,
    )
  await tx.done
  if (old && old.sha !== sha) throw Error('归档记录冲突')
}
export async function record(id: string, directory: string, value: object) {
  const body = new Blob([JSON.stringify({ v: 2, ...value })], { type: 'application/json' })
  if (body.size > 2 * 1024 * 1024) throw Error('归档记录过大')
  const sha = await sha256(await body.arrayBuffer())
  await enqueue(id, directory + '/' + sha, body, sha)
}
let active: Promise<void> | undefined
let again = false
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
  const dest = await destination()
  if (!dest) return
  const store = await db
  const abort = new AbortController()
  controller = abort
  const keys = await store.getAllKeys('outbox')
  const started = Date.now()
  let count = 0,
    failed = 0
  for (const path of keys) {
    if (abort.signal.aborted || Date.now() - started > 150000) break
    const write = await store.get('outbox', path)
    if (!write || write.destination !== dest.id || (!force && write.retry > Date.now())) continue
    try {
      const response = await http(dest, write)
      if (!response.ok) throw Error('HTTP ' + response.status)
      delete write.error
      count++
    } catch (e) {
      if (abort.signal.aborted) return
      write.error = /^HTTP \d{3}$/.test(message(e)) ? message(e) : '网络不可用'
      write.attempts++
      if (++failed === 1)
        void log({
          event: 'archive_failure',
          attempt: write.attempts,
          http: Number(/^HTTP (\d{3})$/.exec(write.error)?.[1]),
          reason: write.error === '网络不可用' ? 'network' : undefined,
        })
      write.retry = Date.now() + Math.min(3600000, 15000 * 2 ** Math.min(8, write.attempts))
    }
    // A late completion must not delete or restore an object in a replacement queue.
    const tx = store.transaction(['destination', 'outbox'], 'readwrite')
    if ((await tx.objectStore('destination').get('active'))?.id !== dest.id) return
    const queue = tx.objectStore('outbox')
    if (write.error) await queue.put(write, path)
    else await queue.delete(path)
    await tx.done
  }
  if (count || failed) {
    void log({ event: 'archive_write', count, failed, ms: Date.now() - started })
    archiveHealth.dispatchEvent(new Event('change'))
  }
}
export async function progress() {
  const tx = (await db).transaction(['destination', 'outbox'])
  const dest = await tx.objectStore('destination').get('active')
  const queue = tx.objectStore('outbox')
  const pending = await queue.count()
  const items = await queue.getAll(undefined, 20)
  return { paired: !!dest, destination: dest?.id, pending, failure: items.find((w) => w.error)?.error }
}
