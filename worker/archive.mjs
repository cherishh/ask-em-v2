// Read-only verification directly against the private archive. Never open provider sites.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const config = process.env.ASKEM_READER || new URL('./reader.private.json', import.meta.url)
const { origin, token } = JSON.parse(readFileSync(config, 'utf8'))
assert.equal(new URL(origin).origin, origin)
assert.ok(origin.startsWith('https://') && token, 'Invalid reader configuration')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const [group, option] = process.argv.slice(2)
if ((group && !/^[\da-f-]{36}$/.test(group)) || (option && option !== '--json'))
  throw Error('Usage: node archive.mjs [group-id [--json]]')

async function get(key) {
  const url = new URL(key, origin)
  assert.equal(url.origin, origin)
  const res = await fetch(url, {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
  })
  if (!res.ok) throw Error('Archive returned HTTP ' + res.status + ' on ' + key)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (!key.startsWith('list?'))
    assert.equal(sha(bytes), res.headers.get('X-Content-SHA256'), 'Object checksum mismatch')
  if (key.startsWith('assets/')) {
    assert.equal(key, 'assets/' + sha(bytes))
    return bytes.length
  }
  return JSON.parse(bytes.toString('utf8'))
}
async function list(prefix) {
  const keys = []
  let cursor
  do {
    const page = await get('list?' + new URLSearchParams({ prefix, ...(cursor ? { cursor } : {}) }))
    keys.push(...page.keys)
    cursor = page.cursor
  } while (cursor)
  return keys
}
async function readAll(keys) {
  const result = []
  for (let i = 0; i < keys.length; i += 5) result.push(...(await Promise.all(keys.slice(i, i + 5).map(get))))
  return result
}
async function inspect() {
  const root = 'groups/' + group + '/'
  const keys = await list(root)
  assert.ok(keys.length, 'No objects in this group')
  const items = async (kind) => readAll(keys.filter((k) => k.startsWith(root + kind + '/')))
  const submissions = (await items('broadcasts')).sort((a, b) => a.at - b.at)
  const events = (await items('events')).sort((a, b) => a.at - b.at)
  // Only the offline inspection tool derives participants from backup facts.
  // Old archives can also have explicit links. New clients never need them.
  const legacy = await items('members')
  const bySite = new Map(legacy.map((m) => [m.thread.provider, m]))
  function include(thread, first) {
    if (!thread || !first) return
    if (!bySite.has(thread.provider)) bySite.set(thread.provider, { group, thread, first })
    else assert.equal(bySite.get(thread.provider).thread.id, thread.id)
  }
  for (const s of submissions) {
    include(s.thread, s.turn)
    for (const e of events)
      if (e.submitId === s.payload.id && e.result.outcome === 'confirmed')
        include(e.result.thread, e.result.turn)
  }
  const members = [...bySite.values()]
  const messages = []
  for (const member of members) {
    const path = new URL(member.thread.url).pathname.replace(/\/$/, '')
    const prefix = 'threads/' + sha(member.thread.provider + '|' + path) + '/'
    const versions = await readAll(await list(prefix + 'messages/'))
    for (const version of versions) {
      assert.equal(version.group, group)
      messages.push(version)
    }
  }
  const files = new Map(submissions.flatMap((x) => x.payload.files.map((file) => [file.sha, file.size])))
  for (const [hash, size] of files) assert.equal(await get('assets/' + hash), size)
  const answers = new Set(
    messages.filter((m) => m.turn.answer).map((m) => m.thread.provider + '|' + m.turn.key),
  )
  const missing = []
  for (const x of submissions) {
    if (!answers.has(x.thread.provider + '|' + x.turn)) missing.push([x.payload.id, x.thread.provider])
    for (const target of x.targets) {
      const event = events.find((e) => e.submitId === x.payload.id && e.provider === target)
      if (!event || (event.result.outcome === 'confirmed' && !answers.has(target + '|' + event.result.turn)))
        missing.push([x.payload.id, target])
    }
  }
  const stats = {
    group,
    members: members.map((m) => m.thread.provider),
    submissions: submissions.length,
    events: events.length,
    unsent: events.filter((x) => x.result.outcome === 'unsent').length,
    uncertain: events.filter((x) => x.result.outcome === 'uncertain').length,
    answeredTurns: answers.size,
    revisions: messages.length,
    verifiedFiles: files.size,
    missing,
  }
  console.log(
    JSON.stringify(option === '--json' ? { stats, members, submissions, events, messages } : stats, null, 2),
  )
  if (missing.length) process.exitCode = 2
}
if (group) await inspect()
else {
  const groups = new Map()
  for (const key of await list('groups/')) {
    const id = key.split('/')[1]
    if (id) groups.set(id, (groups.get(id) ?? 0) + 1)
  }
  console.table([...groups.entries()].map(([group, records]) => ({ group, records })))
}
