import { ArrowUpRight, Cloud, Ellipsis, GitFork, LoaderCircle, TriangleAlert } from 'lucide'
import { labels, providers, type Appearance, type Group, type Provider, type Result } from '../shared/model'
import { followTheme } from '../ui/appearance'
import type { Slot } from '../shared/placement'
import { button, el, icon, logo, providerGroup } from '../ui/controls'
import theme from '../ui/theme.css?inline'
import styles from './bar.css?inline'
import { placeBar } from './placement'

interface BarState {
  targets: Provider[]
  group?: Group
  results: Partial<Record<Provider, Result>>
  pending: Provider[]
  hint?: Provider
  notice: string
  archive: string
  appearance: Appearance
}

export function createBar(
  provider: Provider,
  actions: {
    change: (targets: Provider[]) => void
    switchTo: (provider: Provider) => void
    refresh: () => void
    moved: (slot: Slot, avoided: boolean, compact: boolean) => void
  },
) {
  const host = document.createElement('askem-host')
  host.id = 'askem-2'
  host.hidden = true
  const root = host.attachShadow({ mode: 'open' })
  const strip = el('div', 'bar'),
    panel = el('section', 'panel')
  strip.setAttribute('role', 'group')
  strip.setAttribute('aria-label', 'AskEm 收件人')
  panel.id = 'askem-details'
  panel.hidden = true
  panel.setAttribute('aria-label', '投递和归档')
  root.append(el('style', '', theme + '\n' + styles), strip, panel)
  document.documentElement.append(host)
  const placement = placeBar(host, strip, panel, (spot, avoided, compact) =>
    actions.moved(spot.slot, avoided, compact),
  )
  const others = providers.filter((p) => p !== provider)
  const appearance = followTheme(host)
  const more = button(
    '查看上次投递和归档',
    () => {
      setOpen(panel.hidden)
      if (!panel.hidden) actions.refresh()
    },
    'more',
  )
  more.setAttribute('aria-expanded', 'false')
  more.setAttribute('aria-controls', panel.id)
  function setOpen(open: boolean) {
    panel.hidden = !open
    more.setAttribute('aria-expanded', String(open))
    if (open) placement.update()
  }
  const listeners = new AbortController()
  const { signal } = listeners
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !panel.hidden) {
        const inside = !!root.activeElement
        setOpen(false)
        if (inside) more.focus({ preventScroll: true })
      }
    },
    { signal },
  )
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!panel.hidden && !e.composedPath().includes(host)) setOpen(false)
    },
    { capture: true, signal },
  )
  strip.addEventListener('mousedown', (e) => e.preventDefault())
  function render(s: BarState) {
    appearance.set(s.appearance)
    const focus = root.activeElement?.getAttribute('aria-label')
    const active = !!s.targets.length
    const title = active ? '同时发给' : '仅当前页'
    const summary = el('span', 'mode' + (active ? ' active' : ''))
    summary.title = title
    summary.setAttribute('aria-label', title)
    summary.append(icon(GitFork), el('span', '', title))
    const options = providerGroup(others, s.targets, actions.change, '本条同时发给', (p) =>
      s.group?.members[p] ? '继续原对话' : '新建对话',
    )
    const last = s.group?.last.filter((p) => p !== provider)
    const text = active ? '仅当前页' : last?.length ? '上次组合' : '全选'
    const quick = button(text, () => actions.change(active ? [] : last?.length ? last : others), 'quick')
    quick.textContent = text
    strip.replaceChildren(summary, options, quick)
    if (s.hint) {
      const target = s.hint
      const jump = button('查看 ' + labels[target] + ' ↗', () => actions.switchTo(target), 'warn')
      jump.textContent = '查看 ' + labels[target] + ' ↗'
      jump.title = '切到目标页查看进度，请勿重复发送'
      strip.append(jump)
    }
    const warning = s.notice || Object.values(s.results).some((x) => x?.outcome !== 'confirmed')
    const waiting = s.pending.length && !s.hint
    more.classList.toggle('warn', !!warning)
    const statusIcon = icon(warning ? TriangleAlert : waiting ? LoaderCircle : Ellipsis)
    if (!warning && waiting) statusIcon.classList.add('spin')
    more.replaceChildren(statusIcon)
    more.title = warning ? '有投递需要检查' : waiting ? '发送中' : '查看投递和归档'
    strip.append(el('span', 'separator'), more)

    const header = el('header')
    header.append(logo(provider), labels[provider], el('span', 'current', '当前页'))
    panel.replaceChildren(header)
    if (s.notice) panel.append(el('div', 'warn', s.notice))
    for (const p of others) {
      const row = el('div', 'row')
      const dest = s.group?.members[p],
        result = s.results[p]
      const linked = dest || s.pending.includes(p) || (result && result.outcome !== 'confirmed')
      const link = linked
        ? button(
            '切换到 ' + labels[p],
            () => {
              setOpen(false)
              actions.switchTo(p)
            },
            'destination',
          )
        : el('span', 'destination')
      link.append(logo(p), labels[p])
      if (linked) link.append(icon(ArrowUpRight))
      const line =
        s.hint === p
          ? '等待页面确认'
          : s.pending.includes(p)
            ? '发送中'
            : result
              ? { confirmed: '原页已出现', uncertain: '待确认', unsent: '未发送' }[result.outcome]
              : dest
                ? '已关联'
                : '未关联'
      row.append(link, el('span', 'status ' + (result?.outcome ?? ''), line))
      panel.append(row)
      if (result?.reason) panel.append(el('div', 'warn', result.reason))
    }
    if (s.hint) panel.append(el('div', 'warn', '可切到 Gemini 查看进度。扩展会继续核对，请勿重复发送。'))
    const cloud = el('div', 'archive')
    cloud.append(icon(Cloud), s.archive)
    panel.append(cloud)
    placement.update()
    if (focus && !root.activeElement)
      Array.from(root.querySelectorAll<HTMLElement>('[aria-label]'))
        .find((e) => e.getAttribute('aria-label') === focus && e.tabIndex >= 0)
        ?.focus({ preventScroll: true })
  }
  return {
    render,
    remove() {
      listeners.abort()
      placement.remove()
      appearance.remove()
      host.remove()
    },
    anchor(node?: HTMLElement) {
      if (!node) setOpen(false)
      placement.anchor(node)
    },
    visible() {
      if (host.hidden || !host.offsetWidth || getComputedStyle(host).visibility === 'hidden') return false
      const r = strip.getBoundingClientRect()
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === host
    },
  }
}
