import { thumbnailPermission } from '../shared/thumbnail'
import { log } from '../background/log'
import { archiveOrigin, permission, validToken } from '../shared/endpoint'
import { message, sha256 } from '../shared/model'
import { db, type Destination, type Write } from './store'

export const archiveHealth = new EventTarget()
const changedThreads = new Set<string>()
let changeTimer: ReturnType<typeof setTimeout> | undefined
function changed(path: string) {
  const hash = path.split('/')[2]
  if (!hash) return
  changedThreads.add(hash)
  if (changeTimer) return
  changeTimer = setTimeout(() => {
    changeTimer = undefined
    archiveHealth.dispatchEvent(new CustomEvent('change', { detail: new Set(changedThreads) }))
    changedThreads.clear()
  }, 180)
}

// Short-lived UI counters only. Queue membership and the destination are
// always checked in IndexedDB, even when this worker has just restarted.
const writes = new Map<string, number>()
export function writtenSince(id: string, prefix: string, since: number) {
  let count = 0
  for (const [key, at] of writes) if (at >= since && key.startsWith(id + ':' + prefix)) count++
  return count
}
export async function destination() {
  return (await db).get('destination', 'active')
}
let controller: AbortController | undefined

async function http(dest: Destination, method: 'GET' | 'HEAD' | 'PUT', write?: Write) {
  if (!(await chrome.permissions.contains(permission(dest.origin)))) throw Error('permission')
  const headers: Record<string, string> = { Authorization: 'Bearer ' + dest.token }
  if (write) {
    headers['X-Content-SHA256'] = write.sha
    headers['X-Captured-At'] = String(write.created)
  }
  const timeout = AbortSignal.timeout(method === 'PUT' ? 90000 : 10000)
  return fetch(dest.origin + '/' + (write?.key ?? 'health'), {
    method,
    headers,
    body: method === 'PUT' ? write?.body : undefined,
    redirect: 'error',
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: write && controller ? AbortSignal.any([timeout, controller.signal]) : timeout,
  })
}

async function checkServer(dest: Destination) {
  const response = await http(dest, 'GET')
  if (response.status !== 204 || response.headers.get('X-Archive-Version') !== '3') throw Error('health')
}

// Earlier connections only authorized broadcasts. Keep the existing write token
// private and require consent before uploading previously unlinked conversations.
export async function enableArchive(id: string) {
  const dest = await destination()
  if (!dest || dest.id !== id) throw Error('changed')
  await checkServer(dest)
  const tx = (await db).transaction('destination', 'readwrite')
  if ((await tx.store.get('active'))?.id !== id) throw Error('changed')
  await tx.store.put({ ...dest, automatic: true }, 'active')
  await tx.done
}

export async function pair(endpoint: string, token: string) {
  const origin = archiveOrigin(endpoint)
  if (!validToken(token)) throw Error('token')
  const dest = { id: crypto.randomUUID(), origin, token, automatic: true }
  await checkServer(dest)
  // Never replace another destination implicitly, even from a stale settings tab.
  await (await db).add('destination', dest, 'active')
}
export async function disconnect(id: string, discard: boolean) {
  const tx = (await db).transaction(['destination', 'outbox'], 'readwrite')
  const current = await tx.objectStore('destination').get('active')
  if (!current || current.id !== id) throw Error('changed')
  if (!discard && (await tx.objectStore('outbox').count())) throw Error('pending')
  controller?.abort()
  await Promise.all([tx.objectStore('destination').clear(), tx.objectStore('outbox').clear()])
  await tx.done
  await chrome.permissions.remove(thumbnailPermission).catch(() => {})
  // Do not revoke required permissions if a user supplied a required site origin.
  if (!chrome.runtime.getManifest().host_permissions?.includes(current.origin + '/*'))
    await chrome.permissions.remove(permission(current.origin)).catch(() => {})
}

export async function enqueue(id: string | undefined, path: string, body: Blob, sha: string) {
  if (!id) return
  const tx = (await db).transaction(['destination', 'outbox'], 'readwrite')
  const active = await tx.objectStore('destination').get('active')
  if (active?.id !== id || !active.automatic) throw Error('归档范围已变更')
  const queue = tx.objectStore('outbox')
  const old = await queue.get(path)
  if (!old)
    await queue.add(
      { destination: id, key: path, body, sha, created: Date.now(), attempts: 0, retry: 0 },
      path,
    )
  await tx.done
  if (old && old.sha !== sha) throw Error('归档记录冲突')
  if (!old) changed(path)
}
export async function record(id: string, directory: string, value: object) {
  const body = new Blob([JSON.stringify({ v: 3, ...value })], { type: 'application/json' })
  if (body.size > 2 * 1024 * 1024) throw Error('归档记录过大')
  const sha = await sha256(await body.arrayBuffer())
  await enqueue(id, directory + '/' + sha, body, sha)
  return sha
}
let active: Promise<void> | undefined
let again = false
let forced = false
export function flush(force = false): Promise<void> {
  forced ||= force
  if (active) {
    again = true
    return active
  }
  active = (async () => {
    try {
      do {
        again = false
        const retryAll = forced
        forced = false
        await drain(retryAll)
      } while (again)
    } finally {
      active = undefined
    }
  })()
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
  // Keep a long conversation from serializing every round trip.
  async function transfer(path: string) {
    if (!dest || abort.signal.aborted) return
    const write = await store.get('outbox', path)
    if (!write || write.destination !== dest.id || (!force && write.retry > Date.now())) return
    let uploaded = false
    try {
      // Recheck on every visit, even after a successful upload. The writer
      // can probe an exact content address, never list or read conversations.
      const probe = write.key.startsWith('v3/') ? await http(dest, 'HEAD', write) : undefined
      if (!probe || probe.status === 404) {
        const response = await http(dest, 'PUT', write)
        if (response.status !== 201 && response.status !== 204) throw Error('HTTP ' + response.status)
        uploaded = response.status === 201
      } else if (probe.status !== 204) throw Error('HTTP ' + probe.status)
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
    if (uploaded) {
      const key = dest.id + ':' + path
      writes.delete(key)
      writes.set(key, Date.now())
      if (writes.size > 4096) writes.delete(writes.keys().next().value!)
    }
    changed(path)
  }
  for (let i = 0; i < keys.length; i += 4) {
    if (abort.signal.aborted || Date.now() - started > 150000) break
    await Promise.all(keys.slice(i, i + 4).map(transfer))
  }
  if (count || failed) {
    void log({ event: 'archive_write', count, failed, ms: Date.now() - started })
  }
}
export async function progress() {
  const tx = (await db).transaction(['destination', 'outbox'])
  const dest = await tx.objectStore('destination').get('active')
  const queue = tx.objectStore('outbox')
  const pending = await queue.count()
  const failure = (await queue.index('errors').openKeyCursor())?.key
  return { automatic: !!dest?.automatic, paired: !!dest, destination: dest?.id, pending, failure }
}
