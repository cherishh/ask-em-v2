import { t } from '../../i18n'
import type { Provider } from '../../shared/model'

export function enableReordering(group: HTMLElement, order: Provider[], save: (next: Provider[]) => void) {
  const buttons = Array.from(group.querySelectorAll('button'))
  // Chrome also emits a click after a cancelled drag or a drop in the starting slot.
  let suppressClick = false
  group.addEventListener(
    'click',
    (event) => {
      if (suppressClick && event.detail) event.stopImmediatePropagation()
    },
    true,
  )

  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= order.length) return
    const next = order.slice()
    next.splice(from, 1)
    next.splice(to, 0, order[from]!)
    save(next)
  }

  for (const [from, button] of buttons.entries()) {
    button.title += '\n' + t('reorderSites')
    button.setAttribute('aria-description', t('reorderSites'))
    button.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight')
    button.onkeydown = (e) => {
      if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
      e.preventDefault()
      if (!group.hasAttribute('data-reordering')) move(from, from + (e.key === 'ArrowRight' ? 1 : -1))
    }
    button.onpointerdown = (start) => {
      if (start.button !== 0 || !start.isPrimary) return
      suppressClick = false
      const { pointerId } = start
      button.setPointerCapture(pointerId)
      const drag = new AbortController()
      const { signal } = drag
      const positions = buttons.map((b) => b.offsetLeft)
      const origin = positions[from]!
      let dragging = false
      let to = from

      function finish(commit = false) {
        drag.abort()
        if (!dragging) return
        delete group.dataset.reordering
        delete button.dataset.moving
        for (const b of buttons) b.style.removeProperty('translate')
        if (commit) move(from, to)
      }

      button.addEventListener(
        'pointermove',
        (e) => {
          if (e.pointerId !== pointerId) return
          const dx = e.clientX - start.clientX
          if (!dragging) {
            if (Math.hypot(dx, e.clientY - start.clientY) < 5) return
            dragging = true
            suppressClick = true
            group.dataset.reordering = ''
            button.dataset.moving = ''
          }
          const x = Math.max(positions[0]!, Math.min(positions.at(-1)!, origin + dx))
          button.style.translate = x - origin + 'px'
          const nearest = positions.reduce(
            (best, left, i) => (Math.abs(left - x) < Math.abs(positions[best]! - x) ? i : best),
            from,
          )
          if (to === nearest) return
          to = nearest
          // Slide neighbors into the gap without moving the captured button in the DOM.
          for (const [i, other] of buttons.entries()) {
            if (i === from) continue
            const slot = i > from && i <= to ? i - 1 : i < from && i >= to ? i + 1 : i
            other.style.translate = positions[slot]! - positions[i]! + 'px'
          }
        },
        { signal },
      )
      button.addEventListener(
        'pointerup',
        (e) => {
          if (e.pointerId !== pointerId) return
          finish(true)
        },
        { signal },
      )
      button.addEventListener(
        'lostpointercapture',
        (e) => {
          if (e.pointerId === pointerId) finish()
        },
        { signal },
      )
      window.addEventListener('blur', () => finish(), { signal })
      window.addEventListener(
        'keydown',
        (e) => {
          if (e.key !== 'Escape') return
          e.preventDefault()
          suppressClick = true
          finish()
        },
        { signal },
      )
    }
  }
}
