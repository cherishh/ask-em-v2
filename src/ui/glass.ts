import { el } from './controls'

// Only the outer 4.5 CSS pixels refract. The two channels encode how far
// to sample inward from the rounded edge, with 50% gray meaning no shift.
function displacement(width: number, height: number, corner: number) {
  const canvas = el('canvas')
  const w = (canvas.width = 2 * width)
  const h = (canvas.height = 2 * height)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const pixels = ctx.createImageData(w, h)
  const radius = Math.min(w / 2, h / 2, corner * 2)
  for (let y = 0; y < h; y++) {
    const dy = y + 0.5 - Math.min(h - radius, Math.max(radius, y + 0.5))
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - Math.min(w - radius, Math.max(radius, x + 0.5))
      const distance = Math.hypot(dx, dy)
      const strength = Math.max(0, 1 - (radius - distance) / 9) ** 2
      const scale = distance ? (126 * strength) / distance : 0
      const index = (y * w + x) * 4
      pixels.data[index] = 127.5 - dx * scale
      pixels.data[index + 1] = 127.5 - dy * scale
      pixels.data[index + 3] = 255
    }
  }
  ctx.putImageData(pixels, 0, 0)
  return canvas.toDataURL()
}

function bevel(surface: HTMLElement, signal: AbortSignal, id = 'askem-bevel') {
  const svg = new DOMParser().parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" aria-hidden="true" style="position:absolute">
      <filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
        <feImage preserveAspectRatio="none" result="field"/>
        <feDisplacementMap in="SourceGraphic" in2="field" scale="14" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
    </svg>`,
    'image/svg+xml',
  ).documentElement
  const filter = document.importNode(svg, true)
  const field = filter.querySelector('feImage')!
  surface.before(filter)
  // No animation loop. Regenerate only when the visible surface changes size.
  const resize = new ResizeObserver(() => {
    const { offsetWidth: width, offsetHeight: height } = surface
    if (
      !width ||
      !height ||
      (field.getAttribute('width') === String(width) && field.getAttribute('height') === String(height))
    )
      return
    const map = displacement(width, height, parseFloat(getComputedStyle(surface).borderTopLeftRadius))
    if (!map) return
    field.setAttribute('width', String(width))
    field.setAttribute('height', String(height))
    field.setAttribute('href', map)
    surface.style.setProperty('--bevel', `url(#${id})`)
  })
  resize.observe(surface)
  signal.addEventListener('abort', () => {
    resize.disconnect()
    surface.style.removeProperty('--bevel')
    filter.remove()
  })
}

export function glass(strip: HTMLElement, signal: AbortSignal) {
  const radios = strip.role === 'radiogroup'
  const item = radios ? 'label:has(input:enabled)' : 'button:enabled'
  if (!radios) {
    strip.classList.add('glass-strip')
    bevel(strip, signal)
    signal.addEventListener('abort', () => strip.classList.remove('glass-strip'))
  }
  const light = el('span', 'light')
  const glint = el('span')
  const lens = el('span', 'lens')
  const bubble = el('span')
  light.append(glint)
  lens.append(bubble)
  light.ariaHidden = lens.ariaHidden = 'true'
  strip.prepend(light, lens)
  signal.addEventListener('abort', () => {
    light.remove()
    lens.remove()
  })

  // Keep the lens alive when a selection redraws the buttons. Read positions
  // from the actual layout so the same motion works in compact mode.
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let previous: number | undefined
  function aim(button: HTMLElement) {
    const x = button.offsetLeft
    if (x === previous) return
    lens.classList.toggle('arrive', previous === undefined)
    lens.style.transform = 'translateX(' + x + 'px)'
    if (!reduced.matches && previous !== undefined) {
      const stretch = Math.min(1.65, 1.29 + Math.abs(x - previous) / 350)
      bubble.animate(
        ['scale(1)', 'scale(' + stretch + ', .84)', 'scale(.93, 1.06)', 'scale(1)'].map((transform, i) => ({
          transform,
          offset: [0, 0.22, 0.6, 1][i],
        })),
        { duration: 320, easing: 'ease-out' },
      )
    }
    previous = x
  }
  function center() {
    const button =
      strip.querySelector<HTMLElement>(item + ':hover') ??
      strip.querySelector<HTMLElement>(radios ? 'label:has(:focus-visible)' : 'button:focus-visible')
    if (!button) {
      previous = undefined
      return
    }
    aim(button)
    glint.style.transform = 'translateX(' + (button.offsetLeft + button.offsetWidth / 2) + 'px)'
  }
  strip.addEventListener(
    'pointermove',
    (e) => {
      if (e.buttons || e.pointerType === 'touch') return
      const button = (e.target as Element).closest<HTMLElement>(item)
      if (!button) return
      aim(button)
      glint.style.transform = 'translateX(' + (e.clientX - strip.getBoundingClientRect().left) + 'px)'
    },
    { signal },
  )
  strip.addEventListener('pointerleave', center, { signal })
  strip.addEventListener('focusin', center, { signal })
  strip.addEventListener('focusout', center, { signal })
  if (radios) return

  // A drop can move a button under a stationary pointer.
  strip.addEventListener(
    'pointerup',
    (e) => {
      if (!(e.target as Element).isConnected) center()
    },
    { signal },
  )
  strip.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted || reduced.matches) return
      const target = (event.target as Element).closest('button')
      if (!target) return
      // The trusted click handler may already have replaced the provider or shortcut.
      const current = target.isConnected
        ? target
        : strip.querySelector(
            target.dataset.provider ? '[data-provider="' + target.dataset.provider + '"]' : '.quick',
          )
      current
        ?.querySelector('svg')
        ?.animate(
          [
            { transform: 'scale(.86)' },
            { transform: 'translateY(-1.5px) scale(1.21)', offset: 0.4 },
            { transform: 'scale(1.02)', offset: 0.73 },
            { transform: 'translateY(-1px) scale(1.09)' },
          ],
          { duration: 320, easing: 'ease-out' },
        )
    },
    { signal },
  )
}

// Dispose of the refraction filter and pointer listeners when leaving Liquid Glass.
export function glassEffect(strip: HTMLElement, panel?: HTMLElement) {
  let active: AbortController | undefined
  return (enabled: boolean) => {
    if (enabled === !!active) return
    if (enabled) {
      active = new AbortController()
      glass(strip, active.signal)
      if (panel) bevel(panel, active.signal, 'askem-panel-bevel')
    } else {
      active?.abort()
      active = undefined
    }
  }
}
