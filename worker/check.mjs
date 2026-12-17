import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const read = (name) => JSON.parse(readFileSync(new URL(name + '.private.json', import.meta.url)))
const local = process.env.LOCAL_TEST_PORT
const origin = local ? 'http://127.0.0.1:' + Number(local) : read('writer').origin
const writer = local ? 'w'.repeat(64) : read('writer').token
const reader = local ? 'r'.repeat(64) : read('reader').token
if (!local) {
  assert.equal(origin, read('reader').origin)
  assert.equal(new URL(origin).protocol, 'https:')
}
const sha = (body) => createHash('sha256').update(body).digest('hex')
const data = Buffer.from("ask'em archive smoke test\n")
const hash = sha(data)
const path = '/assets/' + hash
const request = (key, token, body, contentHash) =>
  fetch(origin + key, {
    redirect: 'error',
    method: body ? 'PUT' : 'GET',
    body,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body ? { 'X-Content-SHA256': contentHash ?? sha(body) } : {}),
    },
  })
assert.equal((await fetch(origin + '/health')).status, 401)
assert.equal((await request('/health', writer)).status, 204)
assert.equal((await request('/health', reader)).status, 401)
assert.equal((await request(path, reader, data)).status, 401)
assert.equal((await request('/assets/' + '0'.repeat(64), writer, data, '0'.repeat(64))).status, 422)
const write = await request(path, writer, data)
assert.ok([201, 204].includes(write.status), String(write.status))
assert.equal((await request(path, writer, data)).status, 204)
assert.equal((await request(path, writer)).status, 401)
assert.equal(sha(Buffer.from(await (await request(path, reader)).arrayBuffer())), hash)
assert.equal((await request('/list?prefix=assets/', writer)).status, 401)
assert.equal((await request('/list?prefix=assets/', reader)).status, 200)
console.log('PASS separate read and write tokens, integrity, idempotency, GET, LIST')
