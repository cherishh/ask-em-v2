// Run the built main-world script against an idle queue that never gets idle
// time. The provider caches requestIdleCallback before any delivery starts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const script = readFileSync('.output/chrome-mv3/content-scripts/history.js', 'utf8')
for (const hostname of ['gemini.google.com', 'chatgpt.com', 'claude.ai']) {
  const document = Object.assign(new EventTarget(), { hidden: true })
  const queue = new Map()
  let now = 0,
    id = 0
  const window = {
    requestIdleCallback(cb, options) {
      queue.set(++id, { cb, deadline: now + (options?.timeout ?? Infinity) })
      return id
    },
    cancelIdleCallback(id) {
      queue.delete(id)
    },
    fetch() {
      throw Error('unexpected fetch')
    },
  }
  const settings = {
    window,
    document,
    location: { hostname, pathname: '/app' },
    performance: { now: () => now },
    URL,
    TextDecoder,
    CustomEvent,
    Event,
  }
  window.top = window
  await runInNewContext(script, settings)
  const idle = window.requestIdleCallback.bind(window)
  const advance = (ms) => {
    now += ms
    for (const [key, task] of queue)
      if (task.deadline <= now) {
        queue.delete(key)
        task.cb({ didTimeout: true })
      }
  }
  const phase = (detail) => document.dispatchEvent(new CustomEvent('askem:gemini-delivery', { detail }))
  const fired = []
  const schedule = (label, options) => idle(() => fired.push(label), options)
  schedule('before')
  phase('start')
  document.hidden = false
  schedule('foreground')
  document.hidden = true
  schedule('explicit', { timeout: 5000 })
  schedule('preview')
  window.cancelIdleCallback(schedule('canceled'))
  advance(1000)
  if (hostname !== 'gemini.google.com') {
    assert.deepEqual(fired, [])
    continue
  }
  assert.deepEqual(fired, ['preview'], 'hidden Gemini stalled before showing attachment previews')
  schedule('submit')
  advance(1000)
  phase('response')
  schedule('answer')
  advance(1000)
  assert.deepEqual(fired, ['preview', 'submit', 'answer'])
  advance(61000)
  schedule('normal')
  phase('start')
  phase('stop')
  schedule('after-failure')
  phase('start')
  advance(301000)
  schedule('expired')
  advance(2000)
  assert.deepEqual(fired, ['preview', 'submit', 'answer', 'explicit'])
}
console.log(
  'PASS bounded Gemini background scheduling, cancellation, cache, explicit and foreground policies',
)
