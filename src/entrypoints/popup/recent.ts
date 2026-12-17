import { maxLimit } from '../../shared/retention'
import { X } from 'lucide'
import { relativeTime } from '../../shared/conversations'
import { labels } from '../../shared/model'
import { ask, type RecentGroup, type RecentState, type Request } from '../../shared/protocol'
import { button, el, icon, logo } from '../../ui/controls'

const hints = { unsent: '未发送', uncertain: '待确认', sending: '发送中', confirmed: '' }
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
    output.value = slider.value + ' 组'
    slider.setAttribute('aria-valuetext', output.value)
  }
  let request = 0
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
    const remove = button(
      '从最近对话移除「' + group.title + '」',
      () => {
        void refresh({ type: 'removeRecent', group: group.id })
      },
      'remove-recent',
    )
    remove.title = '移除并解除同发关联，保留云端备份'
    remove.append(icon(X))
    destinations.append(remove)
    item.append(heading, destinations)
    return item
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
      toggle.title = enabled ? '关闭并解除所有本机同发关联，保留云端备份' : '开启后仅保留新的同发对话'
      toggle.disabled = false
      section.hidden = false
      const key = JSON.stringify(groups)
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
      if (groups.some((g) => g.sites.some((s) => s.status === 'sending')))
        timer = window.setTimeout(() => void refresh(), 1200)
    } catch {
      if (current === request) failure('无法更新最近对话，请重新打开扩展。')
    }
  }
  slider.oninput = preview
  slider.onchange = () => void refresh({ type: 'setRecentLimit', limit: slider.valueAsNumber })
  toggle.onclick = () =>
    void refresh({ type: 'setRecent', enabled: toggle.getAttribute('aria-checked') !== 'true' })
  void refresh()
}
