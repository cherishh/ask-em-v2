export const slots = ['below', 'above', 'bottom-right'] as const
export type Box = { left: number; top: number; width: number; height: number }
export type Slot = (typeof slots)[number]
export type Spot = Box & { slot: Slot }

export function overlaps(a: Box, b: Box, gap = 0) {
  return (
    a.left < b.left + b.width + gap &&
    b.left < a.left + a.width + gap &&
    a.top < b.top + b.height + gap &&
    b.top < a.top + a.height + gap
  )
}

export function spots(anchor: Box, bar: Pick<Box, 'width' | 'height'>, screen: Box): Spot[] {
  const { width, height } = bar
  const pad = 10
  const minX = screen.left + pad,
    maxX = screen.left + screen.width - width - pad
  const minY = screen.top + pad,
    maxY = screen.top + screen.height - height - pad
  const center = Math.max(minX, Math.min(maxX, anchor.left + (anchor.width - width) / 2))
  const candidates: Spot[] = []
  const add = (slot: Slot, x: number, y: number) => {
    const r = { slot, left: Math.floor(x), top: Math.floor(y), width, height }
    if (r.left < minX || r.left > maxX || r.top < minY || r.top > maxY || overlaps(r, anchor, 5)) return
    candidates.push(r)
  }
  add('below', center, anchor.top + anchor.height + pad)
  add('above', center, anchor.top - height - pad)
  // At small viewport widths the editor itself can occupy the bottom-right
  // corner. Keep the right edge fixed and clear the editor by the same gap.
  const corner = { left: maxX, top: maxY, width, height }
  add('bottom-right', maxX, overlaps(corner, anchor, 5) ? anchor.top - height - pad : maxY)
  return candidates
}
