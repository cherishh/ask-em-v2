import { locale, t, onLanguageChange } from '../../i18n'
import { maxLimit } from '../../shared/retention'
import { X } from 'lucide'
import { fallbackTitle, relativeTime } from '../../shared/conversations'
import { labels, providers, type Provider } from '../../shared/model'
import { ask, type RecentGroup, type RecentState, type Request } from '../../shared/protocol'
import { button, el, icon, logo } from '../../ui/controls'

export function setupRecent(failure: (message: string) => void) {
  const section = document.getElementById('recent')!
  const list = document.getElementById('recent-list')!
  const toggle = document.querySelector<HTMLButtonElement>('#recent-toggle')!
  const control = document.getElementById('limit-control')!
  const slider = document.querySelector<HTMLInputElement>('#recent-limit')!
  const output = control.querySelector('output')!
  slider.max = String(maxLimit)
  function preview() {
    const ratio = (slider.valueAsNumber - Number(slider.min)) / (maxLimit - Number(slider.min))
    slider.style.setProperty('--progress', ratio * 100 + '%')
    output.value = t('groups', slider.value)
    slider.setAttribute('aria-valuetext', output.value)
  }
  let request = 0
  let previous = ''
  let order = providers
  let recent: RecentGroup[] = []
  let timer = 0

  function row(group: RecentGroup) {
    const name = group.title || fallbackTitle(group.primary, group.at)
    const item = el('li')
    item.dataset.group = group.id
    const heading = el('div', 'row')
    const title = el('span', 'conversation', name)
    title.title = name
    const time = el('time', '', relativeTime(group.at))
    const date = new Date(group.at)
    time.dateTime = date.toISOString()
    time.title = date.toLocaleString(locale)
    heading.append(title, time)
    const destinations = el('div', 'destinations')
    destinations.setAttribute('role', 'group')
    destinations.setAttribute('aria-label', name)
    const sites = [...group.sites].sort((a, b) => order.indexOf(a.provider) - order.indexOf(b.provider))
    for (const { provider, status } of sites) {
      const hint = status && status !== 'confirmed' ? t(status) : ''
      const description = t('openSite', labels[provider]) + (hint ? ' · ' + hint : '')
      const site = button(
        description,
        async () => {
          site.disabled = true
          try {
            await ask({ type: 'openRecent', group: group.id, target: provider })
            window.close()
          } catch {
            site.disabled = false
            failure(t('openError', labels[provider]))
          }
        },
        'destination',
      )
      site.dataset.provider = provider
      if (status && hint) site.dataset.status = status
      site.append(logo(provider))
      destinations.append(site)
    }
    const remove = button(
      t('removeRecent', name),
      () => {
        void refresh({ type: 'removeRecent', group: group.id })
      },
      'remove-recent',
    )
    remove.title = t('removeHint')
    remove.append(icon(X))
    destinations.append(remove)
    item.append(heading, destinations)
    return item
  }

  function render(groups: RecentGroup[]) {
    recent = groups
    const key = locale + JSON.stringify([order, groups])
    if (previous !== key) {
      const focus = list.contains(document.activeElement)
        ? (document.activeElement as HTMLElement)
        : undefined
      const id = focus?.closest('li')?.dataset.group
      const provider = focus?.dataset.provider
      list.replaceChildren(...groups.map(row))
      if (focus) {
        const target = Array.from(list.querySelectorAll<HTMLButtonElement>('button')).find(
          (b) => b.dataset.provider === provider && b.closest('li')?.dataset.group === id,
        )
        target?.focus()
      }
      previous = key
    }
  }

  async function refresh(
    action: Extract<Request, { type: 'recent' | 'setRecent' | 'removeRecent' | 'setRecentLimit' }> = {
      type: 'recent',
    },
  ) {
    const current = ++request
    window.clearTimeout(timer)
    try {
      const { enabled, groups, limit } = await ask<RecentState>(action)
      if (current !== request) return
      control.hidden = !enabled
      if (!slider.matches(':active')) {
        slider.value = String(limit)
        preview()
      }
      toggle.setAttribute('aria-checked', String(enabled))
      toggle.title = enabled ? t('disableRecent') : t('enableRecent')
      toggle.disabled = false
      section.hidden = false
      render(groups)
      if (groups.some((g) => g.sites.some((s) => s.status === 'sending')))
        timer = window.setTimeout(() => void refresh(), 1200)
    } catch {
      if (current === request) failure(t('recentError'))
    }
  }
  slider.oninput = preview
  slider.onchange = () => void refresh({ type: 'setRecentLimit', limit: slider.valueAsNumber })
  toggle.onclick = () =>
    void refresh({ type: 'setRecent', enabled: toggle.getAttribute('aria-checked') !== 'true' })
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'deliveryChanged') void refresh()
  })
  onLanguageChange(() => void refresh())
  void refresh()
  return (next: Provider[]) => {
    if (order.every((p, i) => p === next[i])) return
    order = next
    render(recent)
  }
}
