import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const { ARCHIVE_KEY } = JSON.parse(readFileSync('worker.private.json', 'utf8'))
import { ARCHIVE_ORIGIN as url } from '../src/shared/endpoint.ts'
const sha = (body) => createHash('sha256').update(body).digest('hex')
const data = Buffer.from('AskEm v2 archive smoke test\n')
const hash = sha(data)
const path = '/assets/' + hash
const request = (key, body, contentHash) =>
  fetch(url + key, {
    redirect: 'error',
    method: body ? 'PUT' : 'GET',
    body,
    headers: {
      Authorization: 'Bearer ' + ARCHIVE_KEY,
      ...(body ? { 'X-Content-SHA256': contentHash ?? sha(body) } : {}),
    },
  })
assert.equal((await fetch(url + '/health')).status, 401)
assert.equal((await request('/health')).status, 204)
assert.equal((await request('/assets/' + '0'.repeat(64), data, '0'.repeat(64))).status, 422)
const write = await request(path, data)
assert.ok([201, 204].includes(write.status), String(write.status))
assert.equal((await request(path, data)).status, 204)
assert.equal(sha(Buffer.from(await (await request(path)).arrayBuffer())), hash)
assert.equal((await fetch(url + path)).status, 401)
assert.ok((await (await request('/list?prefix=assets/')).json()).keys.includes(path.slice(1)))
console.log('PASS auth, integrity, PUT, idempotency, GET, LIST', hash)
