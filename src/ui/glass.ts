import { el } from './controls'

// R/G encode the sampling offset. A stationary rim leaves its center alone.
// Keep the icon sharp in the center and bend it as the lens passes over it.
function displacement(width: number, height: number, corner: number, lens: boolean) {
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
      const edge = Math.max(0, 1 - (radius - distance) / (lens ? 13 : 9))
      const strength = lens ? 0.68 * edge ** 2 : edge ** 2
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

function bevel(surface: HTMLElement, signal: AbortSignal, id = 'askem-bevel', lensHost?: HTMLElement) {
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
  // Keep SVG definitions outside the group of interactive controls.
  const anchor = lensHost ?? surface
  anchor.before(filter)
  // No animation loop. Regenerate only when the visible surface changes size.
  const resize = new ResizeObserver(() => {
    const { offsetWidth: width, offsetHeight: height } = surface
    if (
      !width ||
      !height ||
      (field.getAttribute('width') === String(width) && field.getAttribute('height') === String(height))
    )
      return
    const map = displacement(
      width,
      height,
      parseFloat(getComputedStyle(surface).borderTopLeftRadius),
      !!lensHost,
    )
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

// Critically damped spring, evaluated exactly between frames. Retargeting
// changes only the destination, so quick reversals keep their momentum.
function slide(lens: HTMLElement, bubble: HTMLElement, signal: AbortSignal) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let x = 0
  let velocity = 0
  let target = 0
  let last = 0
  let frame = 0
  function paint() {
    lens.style.transform = 'translateX(' + x + 'px)'
    const stretch = Math.min(Math.abs(velocity) / 5400, 0.24)
    bubble.style.transform = 'scale(' + (1 + stretch) + ', ' + (1 - 0.46 * stretch) + ')'
  }
  function settle() {
    cancelAnimationFrame(frame)
    frame = velocity = 0
    x = target
    paint()
  }
  function step(now: number) {
    const dt = Math.max(0, (now - last) / 1000)
    last = now
    const omega = 32
    const decay = Math.exp(-omega * dt)
    const offset = x - target
    const slope = velocity + omega * offset
    x = target + (offset + slope * dt) * decay
    velocity = (velocity - omega * slope * dt) * decay
    if (Math.abs(x - target) < 0.05 && Math.abs(velocity) < 2) return settle()
    paint()
    frame = requestAnimationFrame(step)
  }
  signal.addEventListener('abort', () => cancelAnimationFrame(frame))
  reduced.addEventListener('change', settle, { signal })
  return (left: number, animate: boolean) => {
    target = left
    if (!animate || reduced.matches) return settle()
    if (!frame) {
      last = performance.now()
      frame = requestAnimationFrame(step)
    }
  }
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

  bevel(bubble, signal, radios ? 'askem-mode-lens' : 'askem-button-lens', strip)
  const move = slide(lens, bubble, signal)
  let previous: number | undefined
  function aim(button: HTMLElement, animate = true) {
    const x = button.offsetLeft
    if (x === previous) return
    move(x, animate && previous !== undefined)
    previous = x
  }
  function center() {
    const focused = strip.querySelector<HTMLElement>(
      radios ? 'label:has(:focus-visible)' : 'button:focus-visible',
    )
    const button = focused ?? strip.querySelector<HTMLElement>(item + ':hover')
    if (!button) {
      previous = undefined
      return
    }
    aim(button, !focused)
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
  // A short tap still lifts the glass. :active keeps it up for longer presses.
  let release = 0
  strip.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0 || !(e.target as Element).closest(item)) return
      lens.classList.add('lifted')
      clearTimeout(release)
      release = window.setTimeout(() => lens.classList.remove('lifted'), 220)
    },
    { signal },
  )
  signal.addEventListener('abort', () => clearTimeout(release))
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
