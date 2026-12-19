import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const config = process.env.ASKEM_READER || new URL('./reader.private.json', import.meta.url)
const { origin, token } = JSON.parse(readFileSync(config, 'utf8'))
assert.equal(new URL(origin).origin, origin)
assert.ok(origin.startsWith('https://') && token, 'Invalid reader configuration')
export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export async function get(key) {
  const url = new URL(key, origin)
  assert.equal(url.origin, origin)
  const res = await fetch(url, {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
  })
  if (!res.ok) throw Error('Archive returned HTTP ' + res.status + ' on ' + key)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (key.startsWith('list?')) return JSON.parse(bytes.toString('utf8'))
  const digest = sha(bytes)
  assert.equal(digest, res.headers.get('X-Content-SHA256'), 'Object checksum mismatch')
  assert.equal(digest, key.split('/').pop(), 'Archive object does not match key')
  if (key.includes('/assets/')) return bytes
  const capturedAt = Number(res.headers.get('X-Captured-At'))
  assert.ok(Number.isSafeInteger(capturedAt) && capturedAt > 0, 'Missing capture time')
  return { ...JSON.parse(bytes.toString('utf8')), capturedAt }
}
export async function list(prefix) {
  const keys = []
  let cursor
  do {
    const page = await get('list?' + new URLSearchParams({ prefix, ...(cursor ? { cursor } : {}) }))
    keys.push(...page.keys)
    cursor = page.cursor
  } while (cursor)
  return keys
}
export async function readAll(keys) {
  const result = []
  for (let i = 0; i < keys.length; i += 5) result.push(...(await Promise.all(keys.slice(i, i + 5).map(get))))
  return result
}
