// node worker/restore.mjs [provider [thread-hash new-output-directory]]
import { get, list, readAll, sha } from './read.mjs'
import { reconstruct, render, assetName } from './rebuild.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const [site, id, out] = process.argv.slice(2)
const valid = /^(chatgpt|claude|gemini|deepseek|manus)$/
if ((site && !valid.test(site)) || (id && (!/^[a-f0-9]{64}$/.test(id) || !out)) || process.argv.length > 5)
  throw Error('Usage: node worker/restore.mjs [provider [thread-hash new-directory]]')
const prefix = ['v3', site, id].filter(Boolean).join('/') + '/'
const keys = await list(prefix)
for (const key of keys)
  assert.ok(
    key.startsWith(prefix) && /^v3\/[a-z]+\/[a-f0-9]{64}\/(turns|assets|media)\/[a-f0-9]{64}$/.test(key),
  )
if (!id) {
  const rows = new Map()
  for (const key of keys) {
    const [, provider, thread, kind] = key.split('/')
    const k = provider + '/' + thread
    if (!rows.has(k)) rows.set(k, { provider, thread, snapshots: 0, media: 0, assets: 0 })
    rows.get(k)[kind === 'turns' ? 'snapshots' : kind]++
  }
  for (const info of rows.values()) console.log(JSON.stringify(info))
} else {
  const records = await readAll(keys.filter((k) => !k.includes('/assets/')))
  const conversation = reconstruct(records)
  const { thread, messages } = conversation
  assert.equal(thread.provider, site)
  assert.equal(sha(site + '|' + new URL(thread.url).pathname.replace(/\/$/, '')), id)
  const refs = records.flatMap((r) => r.payload?.files ?? (r.file ? [r.file] : []))
  const assets = new Map(),
    missing = new Set()
  mkdirSync(out, { mode: 0o700 })
  mkdirSync(join(out, 'assets'), { mode: 0o700 })
  const write = (path, bytes) => writeFileSync(join(out, path), bytes, { mode: 0o600, flag: 'wx' })
  const written = new Set()
  for (const ref of refs) {
    const filename = assetName(ref)
    const key = prefix + 'assets/' + ref.sha
    if (!keys.includes(key)) {
      missing.add(ref.sha)
      continue
    }
    if (!written.has(filename)) {
      const bytes = await get(key)
      assert.equal(bytes.length, ref.size)
      write(filename, bytes)
      assets.set(
        ref.sha,
        /\.(?:txt|json|csv|md)$/.test(filename) ? Buffer.from(bytes.subarray(0, 500000)) : Buffer.alloc(0),
      )
    }
    written.add(filename)
  }
  for (const m of messages) for (const f of m.files) if (assets.has(f.sha)) f.path = assetName(f)
  write('conversation.json', JSON.stringify(conversation, null, 2))
  write('revisions.json', JSON.stringify(records, null, 2))
  write('index.html', render(conversation, assets))
  const incomplete = messages.filter((m) => m.incomplete || m.missingAttachments || m.missing?.length).length
  console.log(
    JSON.stringify({
      site,
      turns: messages.length / 2,
      objects: records.length,
      files: assets.size,
      missing: missing.size,
      incomplete,
      orderUncertain: conversation.orderUncertain,
    }),
  )
  if (missing.size || incomplete || conversation.orderUncertain) process.exitCode = 2
}
