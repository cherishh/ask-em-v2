import { ChevronDown } from 'lucide'
import type { Position } from '../../shared/placement'
import { icon } from '../../ui/controls'

export async function setupPosition(onError: () => void) {
  const select = document.querySelector<HTMLSelectElement>('#position')!
  const custom = select.querySelector<HTMLOptionElement>('[value=custom]')!
  select.after(icon(ChevronDown))
  select.title = '所有站点共用 · 拖动页面上的胶囊即可自定义'

  function show(position?: Position) {
    custom.disabled = !position?.point
    custom.textContent = position?.point ? '上次拖放' : '拖动胶囊自定义'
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
