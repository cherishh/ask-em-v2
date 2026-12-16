export const slots = [
  'below',
  'above',
  'bottom-right',
  'bottom-left',
  'top-right',
  'top-left',
  'custom',
] as const
export type Box = { left: number; top: number; width: number; height: number }
export type Slot = (typeof slots)[number]
export type Spot = Box & { slot: Slot }
export type Point = { x: number; y: number }
export type Position = { mode: 'auto' | Slot; point?: Point }
// v0.2.5 stored one preference per site. Keep a shared setting when the
// existing choices agree, avoiding a surprise override when they differ.
export function sharedPosition(saved: Position[]): Position {
  const first = saved[0]
  if (!first || saved.some((p) => p.mode !== first.mode)) return { mode: 'auto' }
  const points = saved.flatMap((p) => (p.point ? [p.point] : []))
  const point = points[0]
  if (point && points.every((p) => p.x === point.x && p.y === point.y)) return { mode: first.mode, point }
  return { mode: first.mode === 'custom' ? 'auto' : first.mode }
}
const pad = 10

const clamp = (n: number) => Math.min(1, Math.max(0, n))

// Normalize over the available travel, so a pinned edge stays pinned across resizes.
export function relativePoint(box: Box, screen: Box): Point {
  const x = (box.left - screen.left - pad) / Math.max(1, screen.width - box.width - 2 * pad)
  const y = (box.top - screen.top - pad) / Math.max(1, screen.height - box.height - 2 * pad)
  return { x: clamp(x), y: clamp(y) }
}

export function overlaps(a: Box, b: Box, gap = 0) {
  return (
    a.left < b.left + b.width + gap &&
    b.left < a.left + a.width + gap &&
    a.top < b.top + b.height + gap &&
    b.top < a.top + a.height + gap
  )
}

export function spots(
  anchor: Box,
  bar: Pick<Box, 'width' | 'height'>,
  screen: Box,
  position?: Position,
): Spot[] {
  const { width, height } = bar
  const { mode = 'auto', point } = position ?? {}
  const minX = screen.left + pad,
    maxX = screen.left + screen.width - width - pad
  const minY = screen.top + pad,
    maxY = screen.top + screen.height - height - pad
  if (maxX < minX || maxY < minY) return []
  if (mode === 'custom' && point) {
    const left = minX + clamp(point.x) * (maxX - minX)
    const top = minY + clamp(point.y) * (maxY - minY)
    return [{ slot: mode, left, top, width, height }]
  }
  if (mode === 'top-left' || mode === 'top-right' || mode === 'bottom-left' || mode === 'bottom-right') {
    const left = mode.endsWith('left') ? minX : maxX
    const top = mode.startsWith('top') ? minY : maxY
    return [{ slot: mode, left, top, width, height }]
  }
  const center = Math.max(minX, Math.min(maxX, anchor.left + (anchor.width - width) / 2))
  const candidates: Spot[] = []
  const add = (slot: Slot, x: number, y: number) => {
    const r = { slot, left: Math.floor(x), top: Math.floor(y), width, height }
    if (r.left < minX || r.left > maxX || r.top < minY || r.top > maxY || overlaps(r, anchor, 5)) return
    candidates.push(r)
  }
  if (mode === 'above') add('above', center, anchor.top - height - pad)
  add('below', center, anchor.top + anchor.height + pad)
  if (mode !== 'above') add('above', center, anchor.top - height - pad)
  // At small viewport widths the editor itself can occupy the bottom-right
  // corner. Keep the right edge fixed and clear the editor by the same gap.
  const corner = { left: maxX, top: maxY, width, height }
  add('bottom-right', maxX, overlaps(corner, anchor, 5) ? anchor.top - height - pad : maxY)
  return candidates
}
