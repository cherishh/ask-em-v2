import { ArrowUpRight, BookmarkCheck, CheckCheck, Cloud, Ellipsis, X } from 'lucide'
import { labels, providers, type Appearance, type Group, type Provider, type Result } from '../shared/model'
import { groupTitle } from '../shared/conversations'
import { followTheme } from '../ui/appearance'
import type { Point, Position, Slot } from '../shared/placement'
import { button, el, icon, logo, providerGroup } from '../ui/controls'
import theme from '../ui/theme.css?inline'
import styles from './bar.css?inline'
import { glass } from './glass'
import { placeBar } from './placement'

interface BarState {
  available: Provider[]
  targets: Provider[]
  group?: Group
  results: Partial<Record<Provider, Result>>
  pending: Provider[]
  hint?: Provider
  blocked: ReadonlySet<Provider>
  notice: string
  archive: string
  archiveIssue?: 'unpaired' | 'failure'
  position: Position
  appearance: Appearance
}

function deliveryState(s: BarState) {
  const results = Object.values(s.results)
  if (s.notice || results.some((r) => r?.outcome === 'unsent')) return { state: 'error', tip: '请检查投递' }
  if (results.some((r) => r?.outcome === 'uncertain')) return { state: 'waiting', tip: '请确认投递结果' }
  for (const p of s.blocked) return { state: 'waiting', tip: labels[p] + ' 有弹窗，请处理' }
  if (s.hint) return { state: 'waiting', tip: '查看 ' + labels[s.hint] + ' 进度' }
  if (s.pending.length) return { state: 'sending', tip: '发送中' }
  if (s.archiveIssue === 'failure') return { state: 'error', tip: '归档失败，等待重试' }
  if (s.archiveIssue === 'unpaired') return { state: 'waiting', tip: '云端归档尚未配对' }
  return { state: 'idle', tip: '投递和归档' }
}

export function createBar(
  provider: Provider,
  actions: {
    change: (targets: Provider[], event: MouseEvent) => void
    switchTo: (provider: Provider) => void
    refresh: () => void
    pin: (point: Point) => void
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
  panel.id = 'askem-details'
  panel.hidden = true
  panel.setAttribute('aria-label', '投递和归档')
  root.append(el('style', '', theme + '\n' + styles), strip, panel)
  document.documentElement.append(host)
  const others = providers.filter((p) => p !== provider)
  const appearance = followTheme(host)
  const more = button(
    '投递和归档',
    () => {
      setOpen(panel.hidden)
      if (!panel.hidden) actions.refresh()
    },
    'more',
  )
  more.setAttribute('aria-expanded', 'false')
  more.setAttribute('aria-controls', panel.id)
  more.append(icon(Ellipsis))
  const controls = el('div', 'controls')
  const rim = el('span', 'rim')
  rim.setAttribute('aria-hidden', 'true')
  strip.append(controls, more, rim)
  let successTimer = 0
  let hadPending = false
  function updateStatus(s: BarState) {
    const { state, tip } = deliveryState(s)
    more.title = tip
    // Only completing a delivery can show green. Restoring the archive
    // connection or reopening the menu cannot replay the confirmation.
    const confirmed = Object.values(s.results).some((r) => r?.outcome === 'confirmed')
    const justDelivered = hadPending && state === 'idle' && confirmed
    hadPending = s.pending.length > 0
    if (state === 'idle' && confirmed && strip.dataset.state === 'success') return
    clearTimeout(successTimer)
    if (justDelivered) {
      strip.dataset.state = 'success'
      successTimer = window.setTimeout(() => {
        strip.dataset.state = 'idle'
      }, 1800)
    } else strip.dataset.state = state
  }
  const placement = placeBar(
    host,
    strip,
    panel,
    (spot, avoided, compact) => actions.moved(spot.slot, avoided, compact),
    actions.pin,
    () => setOpen(false),
  )
  function setOpen(open: boolean) {
    panel.hidden = !open
    more.setAttribute('aria-expanded', String(open))
    if (open) placement.update()
  }
  const listeners = new AbortController()
  const { signal } = listeners
  glass(strip, signal)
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
    const focused = root.activeElement
    const focus = focused?.getAttribute('aria-label')
    const active = s.targets.length > 0
    strip.setAttribute(
      'aria-label',
      active ? '同时发给 ' + s.targets.map((p) => labels[p]).join('、') : '仅当前页',
    )
    const options = providerGroup(others, s.targets, actions.change, '本条同时发给', (p) =>
      s.group?.members[p] ? '原对话' : '新对话',
    )
    const last = s.group?.last.filter((p) => s.available.includes(p))
    const shortcut = active
      ? { name: '仅当前页', shape: X, targets: [] }
      : last?.length
        ? { name: '上次组合', shape: BookmarkCheck, targets: last }
        : { name: '全选', shape: CheckCheck, targets: s.available }
    const quick = button(shortcut.name, (event) => actions.change(shortcut.targets, event), 'quick')
    quick.append(icon(shortcut.shape))
    quick.disabled = !shortcut.targets.length && !active
    if (quick.disabled) quick.title = '没有可同发的关联对话'
    else if (active) quick.title = '取消同发，仅发当前页'
    else if (last?.length) quick.title = '上次 · ' + last.map((p) => labels[p]).join('、')
    updateStatus(s)
    for (const b of options.querySelectorAll('button')) {
      const p = b.dataset.provider as Provider
      b.disabled = !s.available.includes(p)
      if (b.disabled)
        b.title = labels[p] + (s.pending.includes(p) ? ' · 正在建立关联' : ' · 未关联，无法同发')
      const outcome = s.results[p]?.outcome
      if (s.blocked.has(p)) {
        b.dataset.issue = 'waiting'
        b.title = labels[p] + ' · 等待关闭弹窗'
      } else if (outcome === 'unsent' || outcome === 'uncertain' || s.hint === p) {
        b.dataset.issue = outcome === 'unsent' ? 'error' : 'waiting'
        b.title = labels[p] + ' · ' + (outcome === 'unsent' ? '未发送' : s.hint === p ? '等待确认' : '待确认')
      }
    }
    controls.replaceChildren(options, el('span', 'separator'), quick)
    // Use one tooltip per action. The popup and destination rows keep native titles.
    for (const b of strip.querySelectorAll('button')) {
      b.setAttribute('aria-description', b.title)
      b.removeAttribute('title')
    }

    panel.replaceChildren()
    if (s.group) {
      const heading = el('div', 'group-title', groupTitle(s.group))
      heading.title = heading.textContent!
      panel.append(heading)
    }
    if (s.notice) panel.append(el('div', 'warn', s.notice))
    for (const p of others) {
      const result = s.results[p]
      const pending = s.pending.includes(p)
      if (!s.group?.members[p] && !pending && !result) continue
      const line = s.blocked.has(p)
        ? '等待关闭弹窗'
        : s.hint === p
          ? '等待页面确认'
          : pending
            ? '发送中'
            : result
              ? { confirmed: '原页已出现', uncertain: '待确认', unsent: '未发送' }[result.outcome]
              : '已关联'
      const row = button(
        '切换到 ' + labels[p],
        () => {
          setOpen(false)
          actions.switchTo(p)
        },
        'row',
      )
      row.setAttribute('aria-description', line)
      row.append(logo(p), el('span', 'status ' + (result?.outcome ?? ''), line), icon(ArrowUpRight))
      panel.append(row)
      if (s.blocked.has(p)) panel.append(el('div', 'warn', '切到目标页处理弹窗。关闭后将继续投递。'))
      if (result?.reason) panel.append(el('div', 'warn', result.reason))
    }
    if (!s.group && !panel.childElementCount) {
      const recipients = el('div', 'recipients')
      recipients.append(el('span', '', active ? '本条发送至' : '仅当前页'))
      for (const p of [provider, ...s.targets]) {
        const recipient = el('span')
        recipient.title = labels[p]
        recipient.append(logo(p))
        recipients.append(recipient)
      }
      panel.append(recipients)
    }
    if (s.hint) panel.append(el('div', 'warn', '仍在核对，请勿重复发送。'))
    if (!s.available.length && !s.pending.length && !s.notice)
      panel.append(el('div', 'muted', '没有可同发的关联对话。请在新对话中选择站点。'))
    const cloud = el('div', 'archive')
    cloud.append(icon(Cloud), s.archive)
    panel.append(cloud)
    placement.update(s.position)
    if (focused?.classList.contains('quick')) quick.focus({ preventScroll: true })
    else if (focus && !root.activeElement)
      Array.from(root.querySelectorAll<HTMLElement>('[aria-label]'))
        .find((e) => e.getAttribute('aria-label') === focus && e.tabIndex >= 0)
        ?.focus({ preventScroll: true })
  }
  return {
    render,
    remove() {
      clearTimeout(successTimer)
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
