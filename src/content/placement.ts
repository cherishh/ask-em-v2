import {
  overlaps,
  relativePoint,
  spots,
  type Box,
  type Point,
  type Position,
  type Spot,
} from '../shared/placement'
import { dragBar } from './drag'

function viewport(): Box {
  const v = window.visualViewport
  return {
    left: v?.offsetLeft ?? 0,
    top: v?.offsetTop ?? 0,
    width: v?.width ?? innerWidth,
    height: v?.height ?? innerHeight,
  }
}

const control =
  'button,a[href],input,select,textarea,summary,video,audio,iframe,[role="button"],[role="tab"],[role="switch"],[role="menu"],[role="textbox"],[role="dialog"],[contenteditable=true],[tabindex="0"]'

// Hit-test through our own shadow host. Native controls may be nested under icons,
// ripple layers or text. Check actual painted lines, not full-width text wrappers.
function obstructed(host: HTMLElement, box: Box) {
  const checked = new Set<Element>()
  const columns = Math.max(2, Math.ceil(box.width / 24))
  for (const y of [box.top + box.height / 2, box.top + 4, box.top + box.height - 4]) {
    for (let i = 0; i <= columns; i++) {
      const x = box.left + 4 + (i * (box.width - 8)) / columns
      const el = document.elementsFromPoint(x, y).find((item) => item !== host)
      if (!el || checked.has(el) || el === document.documentElement || el === document.body) continue
      checked.add(el)
      if (el.closest(control) || el.matches('img,svg,canvas')) return true
      for (const child of el.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(child)
        if (Array.from(range.getClientRects()).some((rect) => overlaps(rect, box, 2))) return true
      }
    }
  }
  return false
}

export function placeBar(
  host: HTMLElement,
  bar: HTMLElement,
  panel: HTMLElement,
  onMove: (spot: Spot, avoided: boolean, compact: boolean) => void,
  pin: (point: Point) => void,
  close: () => void,
) {
  let anchor: HTMLElement | undefined
  let position: Position = { mode: 'auto' }
  let dragging: Point | undefined
  let frame = 0,
    last = '',
    lastScan = 0,
    previous = ''
  const listeners = new AbortController()
  const { signal } = listeners
  const resize = new ResizeObserver(() => schedule())
  resize.observe(bar)
  function dropPoint({ x, y }: Point, screen = viewport()) {
    return relativePoint({ left: x, top: y, width: bar.offsetWidth, height: bar.offsetHeight }, screen)
  }
  function schedule() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        layout()
      })
  }
  function layout(force = false) {
    const screen = viewport()
    const a = anchor?.getBoundingClientRect()
    if (!anchor?.isConnected || !a?.width || !a.height || !overlaps(screen, a)) {
      host.hidden = true
      if (!panel.hidden) close()
      last = ''
      return
    }
    host.hidden = false
    if (dragging) {
      const size = { width: bar.offsetWidth, height: bar.offsetHeight }
      const point = dropPoint(dragging, screen)
      const [pos] = spots(a, size, screen, { mode: 'custom', point })
      if (pos) {
        host.style.left = pos.left + 'px'
        host.style.top = pos.top + 'px'
      }
      return
    }
    const key = [
      a.x,
      a.y,
      a.width,
      a.height,
      screen.left,
      screen.top,
      screen.width,
      screen.height,
      bar.offsetWidth,
      bar.offsetHeight,
    ].join(',')
    // Allow late suggestions and native switches to settle without moving a click target mid-hover.
    if (
      !force &&
      last === key &&
      (performance.now() - lastScan < 950 || host.matches(':hover') || !panel.hidden)
    )
      return
    lastScan = performance.now()
    let chosen: Spot | undefined,
      avoided = false
    for (const compact of [false, true]) {
      host.toggleAttribute('data-compact', compact)
      const size = { width: bar.offsetWidth, height: bar.offsetHeight }
      for (const r of spots(a, size, screen, position)) {
        if (position.mode !== 'auto' || r.slot === 'bottom-right' || !obstructed(host, r)) {
          chosen = r
          break
        }
        avoided = true
      }
      if (chosen) break
    }
    const pos = chosen
    if (!pos) {
      host.hidden = true
      last = ''
      return
    }
    last = key
    host.dataset.slot = pos.slot
    const above = pos.top - screen.top - 18,
      below = screen.top + screen.height - pos.top - pos.height - 18
    host.toggleAttribute('data-tip-below', pos.slot === 'below' ? below >= 26 : above < 26 && below > above)
    host.style.left = pos.left + 'px'
    host.style.top = pos.top + 'px'
    const compact = host.hasAttribute('data-compact')
    const state = [pos.slot, compact, avoided].join()
    if (state !== previous) {
      previous = state
      onMove(pos, avoided, compact)
    }
    if (!panel.hidden) {
      // Keep the popover away from the editor whenever the opposite side fits.
      const up =
        pos.slot === 'above' && above >= panel.scrollHeight
          ? true
          : pos.slot === 'below' && below >= panel.scrollHeight
            ? false
            : above > below
      panel.style.maxHeight = Math.max(60, up ? above : below) + 'px'
      panel.style.top = up ? 'auto' : 'calc(100% + 7px)'
      panel.style.bottom = up ? 'calc(100% + 7px)' : 'auto'
      const x = Math.max(
        screen.left + 8,
        Math.min(
          pos.left + pos.width - panel.offsetWidth,
          screen.left + screen.width - panel.offsetWidth - 8,
        ),
      )
      panel.style.left = x - pos.left + 'px'
    }
  }
  dragBar(
    bar,
    signal,
    (next) => {
      if (!dragging) {
        close()
        host.setAttribute('data-dragging', '')
      }
      dragging = next
      schedule()
    },
    (save) => {
      const lastPoint = dragging
      dragging = undefined
      host.removeAttribute('data-dragging')
      if (save && lastPoint && !host.hidden) {
        const point = dropPoint(lastPoint)
        position = { mode: 'custom', point }
        pin(point)
      }
      layout(true)
    },
  )
  window.addEventListener('resize', schedule, { signal })
  document.addEventListener('scroll', schedule, { capture: true, passive: true, signal })
  window.visualViewport?.addEventListener('resize', schedule, { signal })
  window.visualViewport?.addEventListener('scroll', schedule, { signal })
  return {
    anchor(next?: HTMLElement) {
      if (anchor !== next) {
        if (anchor) resize.unobserve(anchor)
        anchor = next
        if (anchor) resize.observe(anchor)
        last = ''
      }
      layout()
    },
    update(next: Position = position) {
      position = next
      layout(true)
    },
    remove() {
      listeners.abort()
      resize.disconnect()
      cancelAnimationFrame(frame)
    },
  }
}
