import { onLanguageChange, t } from '../../i18n'
import { ChevronDown } from 'lucide'
import type { Position } from '../../shared/placement'
import { icon } from '../../ui/controls'

export async function setupPosition(onError: () => void) {
  const select = document.querySelector<HTMLSelectElement>('#position')!
  const custom = select.querySelector<HTMLOptionElement>('[value=custom]')!
  select.after(icon(ChevronDown))
  function localize() {
    select.title = t('positionHint')
    custom.textContent = t(custom.disabled ? 'drag' : 'custom')
  }
  onLanguageChange(localize)

  function show(position?: Position) {
    custom.disabled = !position?.point
    localize()
    select.value = position?.mode ?? 'auto'
  }
  async function read() {
    return (await chrome.storage.local.get('position')).position as Position | undefined
  }
  try {
    show(await read())
    select.disabled = false
  } catch {
    onError()
    return
  }
  chrome.storage.local.onChanged.addListener(({ position }) => {
    if (position) show(position.newValue as Position | undefined)
  })
  select.onchange = async () => {
    const mode = select.value as Position['mode']
    try {
      const position: Position = { ...(await read()), mode }
      await chrome.storage.local.set({ position })
    } catch {
      onError()
      show(await read().catch(() => undefined))
    }
  }
}
