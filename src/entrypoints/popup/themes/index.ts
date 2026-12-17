import { ChevronDown } from 'lucide'
import { el, icon } from '../../../ui/controls'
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

interface Theme {
  id: string
  name: string
  mark?: string
  detail?: string
}

const graphite: Theme = { id: 'graphite', name: '石墨灰' }
const themes: Theme[] = [
  graphite,
  { id: 'classic', name: '经典' },
  { id: 'flight', name: '夜航', mark: flight, detail: orbit },
  { id: 'sunday', name: '星期日刊', mark: sunday },
  { id: 'radio', name: '调频电台', mark: radio, detail: meter },
  { id: 'chat', name: '七嘴八舌', mark: chat },
  { id: 'tennis', name: '发球局', mark: tennis, detail: court },
  { id: 'prism', name: '万花筒', mark: prism, detail: petals },
]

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
  const options = themes.map(({ id, name, mark }) => {
    const option = el('button')
    option.type = 'button'
    option.dataset.palette = id
    option.append(mark ? artwork(mark) : logo.cloneNode(), name)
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

  let active: Theme | undefined
  function apply(value: unknown) {
    const current = themes.find((t) => t.id === value) ?? graphite
    if (active === current) return
    active = current
    document.documentElement.dataset.palette = current.id
    header.querySelector('.scenery, .meter')?.remove()
    if (current.detail) header.prepend(artwork(current.detail))
    brand.querySelector('.mark')?.remove()
    logo.hidden = !!current.mark
    if (current.mark) brand.prepend(artwork(current.mark))
    trigger.replaceChildren(
      current.mark ? artwork(current.mark) : logo.cloneNode(),
      current.name,
      icon(ChevronDown),
    )
    trigger.setAttribute('aria-label', '弹窗主题 · ' + current.name)
    for (const option of options)
      option.setAttribute('aria-pressed', String(option.dataset.palette === current.id))
  }
  async function read() {
    try {
      apply((await chrome.storage.local.get('popupTheme')).popupTheme)
    } catch {
      apply(graphite.id)
      onError()
    }
  }
  await read()
  trigger.disabled = false
  chrome.storage.local.onChanged.addListener(({ popupTheme }) => {
    if (popupTheme) apply(popupTheme.newValue)
  })
}
