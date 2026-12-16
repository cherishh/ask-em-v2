import { defineContentScript } from 'wxt/utils/define-content-script'

// A background tab can receive the entire answer without Chrome ever delivering
// the virtual list's first resize. Only measure this list on an explicit read.
// Native observations continue normally, including cancellation and disconnect.
export default defineContentScript({
  matches: ['https://chat.deepseek.com/*', 'https://manus.im/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    if (window.top !== window || typeof ResizeObserver !== 'function') return
    const manus = location.hostname === 'manus.im'
    const selector = manus ? '.simplebar-content-wrapper' : '.ds-virtual-list--printable'
    const row = manus ? '[data-turn-id]' : '[data-virtual-list-item-key]'
    const pending = new WeakMap<Element, Map<ResizeObserver, ResizeObserverCallback>>()
    window.ResizeObserver = class extends ResizeObserver {
      #targets = new Set<Element>()
      #notify: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        super((entries, observer) => {
          for (const { target } of entries) pending.get(target)?.delete(observer)
          callback.call(observer, entries, observer)
        })
        this.#notify = callback
      }
      override observe(target: Element, options?: ResizeObserverOptions) {
        super.observe(target, options)
        if (!target.matches(selector)) return
        const listeners = pending.get(target) ?? new Map()
        listeners.set(this, this.#notify)
        pending.set(target, listeners)
        this.#targets.add(target)
      }
      override unobserve(target: Element) {
        super.unobserve(target)
        this.#targets.delete(target)
        pending.get(target)?.delete(this)
      }
      override disconnect() {
        super.disconnect()
        for (const target of this.#targets) pending.get(target)?.delete(this)
        this.#targets.clear()
      }
    }
    document.addEventListener('askem:measure-list', () => {
      if (!document.hidden) return
      const target = manus
        ? document.querySelector('[data-chat-message-list]')?.closest<HTMLElement>(selector)
        : document.querySelector<HTMLElement>(selector)
      if (!target || target.querySelector(row)) return
      const listeners = pending.get(target)
      if (!listeners?.size || !target.clientWidth || !target.clientHeight) return
      const width = target.clientWidth,
        height = target.clientHeight
      const entry: ResizeObserverEntry = {
        target,
        contentRect: new DOMRectReadOnly(0, 0, width, height),
        contentBoxSize: [{ inlineSize: width, blockSize: height }],
        borderBoxSize: [{ inlineSize: target.offsetWidth, blockSize: target.offsetHeight }],
        devicePixelContentBoxSize: [
          {
            inlineSize: Math.round(width * devicePixelRatio),
            blockSize: Math.round(height * devicePixelRatio),
          },
        ],
      }
      for (const [observer, callback] of [...listeners]) {
        if (!listeners.has(observer)) continue
        listeners.delete(observer)
        try {
          callback.call(observer, [entry], observer)
        } catch {
          // Native delivery still runs when the user opens the tab.
        }
      }
      // Manus reads the viewport size on resize and computes its visible
      // range on scroll. Notify the list without changing its scroll position.
      if (manus) target.dispatchEvent(new Event('scroll'))
    })
  },
})
