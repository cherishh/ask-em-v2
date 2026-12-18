import { onLanguageChange, t } from '../../../i18n'
import { ChevronDown } from 'lucide'
import { el, icon } from '../../../ui/controls'
import { defaultPalette, paletteFor, palettes, type Palette } from '../../../shared/palette'
import { glassEffect } from '../../../ui/glass'
import crystal from './glass.svg?raw'
import flight from './flight.svg?raw'
import orbit from './flight-detail.svg?raw'
import sunday from './sunday.svg?raw'
import radio from './radio.svg?raw'
import meter from './radio-detail.svg?raw'
import chat from './chat.svg?raw'
import tennis from './tennis.svg?raw'
import court from './tennis-detail.svg?raw'
import prism from './prism.svg?raw'
import petals from './prism-detail.svg?raw'

const artworkByPalette: Record<Palette, { mark?: string; detail?: string }> = {
  glass: { mark: crystal },
  classic: {},
  flight: { mark: flight, detail: orbit },
  sunday: { mark: sunday },
  radio: { mark: radio, detail: meter },
  chat: { mark: chat },
  tennis: { mark: tennis, detail: court },
  prism: { mark: prism, detail: petals },
}

// Only local, bundled artwork is parsed. Storage contains just the theme ID.
function artwork(svg: string) {
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
  return document.importNode(root, true)
}

export async function setupThemes(onError: () => void) {
  const trigger = document.querySelector<HTMLButtonElement>('#theme-button')!
  const menu = document.getElementById('themes')!
  const brand = document.querySelector<HTMLElement>('.brand')!
  const logo = brand.querySelector('img')!
  const header = document.querySelector('header')!
  const options = palettes.map((id) => {
    const { mark } = artworkByPalette[id]
    const option = el('button')
    option.type = 'button'
    option.dataset.palette = id
    option.append(mark ? artwork(mark) : logo.cloneNode(), t(id))
    option.onclick = async () => {
      menu.hidePopover()
      apply(id)
      try {
        await chrome.storage.local.set({ popupTheme: id })
      } catch {
        await read()
        onError()
      }
    }
    menu.append(option)
    return option
  })

  let active: Palette | undefined
  const setGlass = glassEffect(document.getElementById('choices')!)
  const setAppearanceGlass = glassEffect(document.getElementById('appearance')!)
  function apply(value: unknown) {
    const id = paletteFor(value)
    if (active === id) return
    active = id
    const current = artworkByPalette[id]
    setGlass(id === 'glass')
    setAppearanceGlass(id === 'glass')
    document.documentElement.dataset.palette = id
    header.querySelector('.scenery, .meter')?.remove()
    if (current.detail) header.prepend(artwork(current.detail))
    brand.querySelector('.mark')?.remove()
    logo.hidden = !!current.mark
    if (current.mark) brand.prepend(artwork(current.mark))
    trigger.replaceChildren(current.mark ? artwork(current.mark) : logo.cloneNode(), t(id), icon(ChevronDown))
    trigger.setAttribute('aria-label', t('theme') + ' · ' + t(id))
    for (const option of options) option.setAttribute('aria-pressed', String(option.dataset.palette === id))
  }
  onLanguageChange(() => {
    for (const option of options) option.lastChild!.textContent = t(option.dataset.palette as Palette)
    if (active) {
      const id = active
      active = undefined
      apply(id)
    }
  })
  async function read() {
    try {
      apply((await chrome.storage.local.get('popupTheme')).popupTheme)
    } catch {
      apply(defaultPalette)
      onError()
    }
  }
  await read()
  trigger.disabled = false
  chrome.storage.local.onChanged.addListener(({ popupTheme }) => {
    if (popupTheme) apply(popupTheme.newValue)
  })
}
