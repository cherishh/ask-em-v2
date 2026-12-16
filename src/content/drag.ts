import type { Point } from '../shared/placement'

// Preserve normal clicks until the pointer moves deliberately. Only track
// pointer movement during a gesture, including the first frame outside the bar.
export function dragBar(
  strip: HTMLElement,
  signal: AbortSignal,
  preview: (point: Point) => void,
  finish: (save: boolean) => void,
) {
  let moved = false
  let tracking = false
  function start(e: PointerEvent) {
    if (!e.isTrusted || !e.isPrimary || e.button !== 0 || tracking) return
    tracking = true
    moved = false
    const { left, top } = strip.getBoundingClientRect()
    const { pointerId, clientX, clientY } = e
    const gesture = new AbortController()
    const capture = { capture: true, signal: AbortSignal.any([signal, gesture.signal]) }

    function move(event: PointerEvent) {
      if (event.pointerId !== pointerId || !event.isTrusted) return
      const dx = event.clientX - clientX
      const dy = event.clientY - clientY
      if (!moved) {
        if (Math.hypot(dx, dy) < 5) return
        moved = true
        strip.setPointerCapture(pointerId)
      }
      preview({ x: left + dx, y: top + dy })
    }
    function stop(save: boolean) {
      gesture.abort()
      tracking = false
      if (strip.hasPointerCapture(pointerId)) strip.releasePointerCapture(pointerId)
      if (moved) finish(save)
    }
    function end(event: PointerEvent) {
      if (event.isTrusted && event.pointerId === pointerId) stop(event.type === 'pointerup')
    }
    window.addEventListener('pointermove', move, capture)
    window.addEventListener('pointerup', end, capture)
    window.addEventListener('pointercancel', end, capture)
    strip.addEventListener(
      'lostpointercapture',
      (event) => {
        if (event.target === strip) end(event)
      },
      capture,
    )
    window.addEventListener('blur', () => stop(false), { signal: capture.signal })
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') stop(false)
      },
      capture,
    )
  }
  strip.addEventListener('pointerdown', start, { signal })
  strip.addEventListener(
    'click',
    (e) => {
      if (moved && e.detail) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    },
    { capture: true, signal },
  )
}
