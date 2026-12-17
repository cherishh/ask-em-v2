export const palettes = ['glass', 'classic', 'flight', 'sunday', 'radio', 'chat', 'tennis', 'prism'] as const
export type Palette = (typeof palettes)[number]
export const defaultPalette: Palette = 'glass'
export function paletteFor(value: unknown): Palette {
  return palettes.find((id) => id === value) ?? defaultPalette
}
