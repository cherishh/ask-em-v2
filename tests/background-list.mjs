// Headless Chromium may paint all tabs. Exercise the built main-world code
// deterministically with no initial native resize notification.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const script = readFileSync('.output/chrome-mv3/content-scripts/background-list.js', 'utf8')
for (const hostname of ['manus.im', 'chat.deepseek.com']) {
  const manus = hostname === 'manus.im'
  const selector = manus ? '.simplebar-content-wrapper' : '.ds-virtual-list--printable'
  const row = manus ? '[data-turn-id]' : '[data-virtual-list-item-key]'
  const target = new EventTarget()
  let filled = false,
    scrolls = 0
  Object.assign(target, {
    matches: (s) => s === selector,
    closest: (s) => (s === selector ? target : null),
    querySelector: (s) => (s === row && filled ? {} : null),
    clientWidth: 600,
    clientHeight: 400,
    offsetWidth: 602,
    offsetHeight: 402,
  })
  target.addEventListener('scroll', () => scrolls++)
  const document = Object.assign(new EventTarget(), {
    hidden: false,
    querySelector: (s) => (s === (manus ? '[data-chat-message-list]' : selector) ? target : null),
  })
  class ResizeObserver {
    constructor(cb) {
      this.callback = cb
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  class DOMRectReadOnly {
    constructor(x, y, width, height) {
      Object.assign(this, { x, y, width, height })
    }
  }
  const window = { ResizeObserver }
  window.top = window
  await runInNewContext(script, {
    window,
    location: { hostname },
    document,
    ResizeObserver,
    DOMRectReadOnly,
    Event,
    devicePixelRatio: 2,
  })
  const read = () => document.dispatchEvent(new Event('askem:measure-list'))
  let calls = 0
  const observer = new window.ResizeObserver(([entry], self) => {
    assert.equal(self, observer)
    assert.equal(entry.target, target)
    assert.equal(entry.contentRect.height, 400)
    calls++
  })
  observer.observe(target)
  read()
  assert.equal(calls, 0)
  document.hidden = true
  filled = true
  read()
  assert.equal(calls, 0)
  filled = false
  read()
  read()
  assert.equal(calls, 1)
  assert.equal(scrolls, manus ? 1 : 0)
  observer.observe(target)
  observer.unobserve(target)
  read()
  observer.observe(target)
  observer.disconnect()
  read()
  assert.equal(calls, 1)
  observer.observe(target)
  observer.callback([{ target, contentRect: { height: 400 } }], observer)
  read()
  assert.equal(calls, 2)
}
console.log('PASS hidden list measurement, visible or populated lists, cancellation and native resize')
