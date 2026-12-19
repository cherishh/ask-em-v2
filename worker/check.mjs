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
const prefix = '/v3/chatgpt/' + sha('askem-check') + '/'
const path = prefix + 'assets/' + hash
const request = (key, token, body, contentHash, method) =>
  fetch(origin + key, {
    redirect: 'error',
    method: method ?? (body ? 'PUT' : 'GET'),
    body,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body || contentHash ? { 'X-Content-SHA256': contentHash ?? sha(body) } : {}),
    },
  })
assert.equal((await fetch(origin + '/health')).status, 401)
const health = await request('/health', writer)
assert.equal(health.status, 204)
assert.equal(health.headers.get('X-Archive-Version'), '3')
const head = (token, key, digest) => request(key, token, undefined, digest, 'HEAD')
const missing = sha('missing')
assert.equal((await head(writer, prefix + 'turns/' + missing, missing)).status, 404)
assert.equal((await head(writer, path, missing)).status, 400)
assert.equal((await head(reader, path, hash)).status, 401)
assert.equal((await request('/health', reader)).status, 401)
if (local) {
  assert.equal((await request(path, reader, data)).status, 401)
  assert.equal((await request(prefix + 'assets/' + '0'.repeat(64), writer, data, '0'.repeat(64))).status, 422)
  const write = await request(path, writer, data)
  assert.ok([201, 204].includes(write.status), String(write.status))
  assert.equal((await request(path, writer, data)).status, 204)
  assert.equal((await head(writer, path, hash)).status, 204)
  assert.equal(sha(Buffer.from(await (await request(path, reader)).arrayBuffer())), hash)
  console.log('PASS local checksum, immutable PUT, HEAD and GET')
}
assert.equal((await request(path, writer)).status, 401)
assert.equal((await request('/list?prefix=v3/', writer)).status, 401)
assert.equal((await request('/list?prefix=v3/', reader)).status, 200)
console.log('PASS v3 health, exact HEAD and reader/writer isolation')
