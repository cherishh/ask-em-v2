import { relativeTime } from '../../shared/conversations'
import { labels } from '../../shared/model'
import { ask, type RecentGroup } from '../../shared/protocol'
import { button, el, logo } from '../../ui/controls'

const hints = { unsent: '未发送', uncertain: '待确认', sending: '发送中', confirmed: '' }
export function setupRecent(failure: (message: string) => void) {
  const section = document.getElementById('recent')!
  const list = document.getElementById('recent-list')!
  let previous = ''
  let timer = 0

  function row(group: RecentGroup) {
    const item = el('li')
    item.dataset.group = group.id
    const heading = el('div', 'row')
    const title = el('span', 'conversation', group.title)
    title.title = group.title
    const time = el('time', '', relativeTime(group.at))
    const date = new Date(group.at)
    time.dateTime = date.toISOString()
    time.title = date.toLocaleString()
    heading.append(title, time)
    const destinations = el('div', 'destinations')
    destinations.setAttribute('role', 'group')
    destinations.setAttribute('aria-label', group.title)
    for (const { provider, status } of group.sites) {
      const hint = status && hints[status]
      const description = '打开 ' + labels[provider] + (hint ? ' · ' + hint : '')
      const site = button(
        description,
        async () => {
          site.disabled = true
          try {
            await ask({ type: 'openRecent', group: group.id, target: provider })
            window.close()
          } catch {
            site.disabled = false
            failure('暂时无法定位 ' + labels[provider] + ' 的原会话，请检查标签页。')
          }
        },
        'destination',
      )
      site.dataset.provider = provider
      if (status && hint) site.dataset.status = status
      site.append(logo(provider))
      destinations.append(site)
    }
    item.append(heading, destinations)
    return item
  }

  async function refresh() {
    window.clearTimeout(timer)
    try {
      const groups = await ask<RecentGroup[]>({ type: 'recent' })
      const key = JSON.stringify(groups)
      if (previous !== key) {
        const focus = list.contains(document.activeElement)
          ? (document.activeElement as HTMLElement)
          : undefined
        const id = focus?.closest('li')?.dataset.group
        const provider = focus?.dataset.provider
        list.replaceChildren(...groups.map(row))
        section.hidden = groups.length === 0
        if (focus)
          Array.from(list.querySelectorAll<HTMLButtonElement>('button'))
            .find((b) => b.dataset.provider === provider && b.closest('li')?.dataset.group === id)
            ?.focus()
        previous = key
      }
      if (groups.some((g) => g.sites.some((s) => s.status === 'sending')))
        timer = window.setTimeout(refresh, 1200)
    } catch {
      failure('无法读取最近对话，请重新打开扩展。')
    }
  }
  void refresh()
}
