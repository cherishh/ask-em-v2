import { issueText, locale, t } from '../i18n'
import { ArrowUpRight, BookmarkCheck, CheckCheck, Ellipsis, X } from 'lucide'
import { archivePanel } from './archive-panel'
import type { ArchiveView } from './archive-status'
import {
  labels,
  orderedProviders,
  type Appearance,
  type Group,
  type Provider,
  type Result,
} from '../shared/model'
import { groupTitle } from '../shared/conversations'
import { followTheme } from '../ui/appearance'
import type { Point, Position, Slot } from '../shared/placement'
import { button, el, icon, logo, providerGroup } from '../ui/controls'
import theme from '../ui/theme.css?inline'
import styles from './bar.css?inline'
import type { Palette } from '../shared/palette'
import { glassEffect } from '../ui/glass'
import { placeBar } from './placement'

interface BarState {
  providerOrder?: Provider[]
  available: Provider[]
  targets: Provider[]
  verifying?: Provider[]
  group?: Group
  results: Partial<Record<Provider, Result>>
  attemptIds: ReadonlyMap<Provider, string>
  pending: Provider[]
  checking: ReadonlySet<Provider>
  blocked: ReadonlySet<Provider>
  unavailable: ReadonlySet<Provider>
  notice: string
  archive: ArchiveView
  position: Position
  palette: Palette
  appearance: Appearance
}

function list(sites: Provider[]) {
  return new Intl.ListFormat(locale, { style: 'short', type: 'unit' }).format(sites.map((p) => labels[p]))
}
function deliveryState(s: BarState) {
  if (s.verifying) return { state: 'waiting', tip: t('sourcePending', list(s.verifying)) }
  const results = Object.values(s.results)
  if (s.notice || results.some((r) => r?.outcome === 'unsent'))
    return { state: 'error', tip: t('checkDelivery') }
  if (results.some((r) => r?.outcome === 'uncertain')) return { state: 'waiting', tip: t('verifyDelivery') }
  for (const p of s.blocked) return { state: 'waiting', tip: t('modalSite', labels[p]) }
  for (const p of s.checking) return { state: 'waiting', tip: t('progress', labels[p]) }
  if (s.pending.length) return { state: 'sending', tip: t('sending') }
  if (s.archive.phase === 'failed') return { state: 'error', tip: t('archiveError') }
  return { state: 'idle', tip: t('details') }
}

export function createBar(
  provider: Provider,
  actions: {
    change: (targets: Provider[], event: MouseEvent) => void
    switchTo: (provider: Provider) => void
    refresh: () => void
    recheck: () => void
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
  root.append(el('style', '', theme + '\n' + styles), strip, panel)
  document.documentElement.append(host)
  const appearance = followTheme(host)
  function togglePanel() {
    setOpen(panel.hidden)
    if (!panel.hidden) actions.refresh()
  }
  const more = button(t('details'), togglePanel, 'more')
  const cloud = button(t('archive'), togglePanel, 'cloud')
  cloud.hidden = true
  for (const b of [more, cloud]) {
    b.setAttribute('aria-expanded', 'false')
    b.setAttribute('aria-controls', panel.id)
  }
  more.append(icon(Ellipsis))
  const controls = el('div', 'controls')
  const rim = el('span', 'rim')
  rim.setAttribute('aria-hidden', 'true')
  strip.append(controls, cloud, more, rim)
  let successTimer = 0
  const awaiting = new Map<Provider, string>()
  let successId: string | undefined
  function updateStatus(s: BarState) {
    const { state, tip } = deliveryState(s)
    more.title = tip
    // Only completing a delivery can show green. Restoring the archive
    // connection or reopening the menu cannot replay the confirmation.
    let delivered: string | undefined
    for (const [target, id] of awaiting) {
      if (s.attemptIds.get(target) === id && s.results[target]?.outcome === 'confirmed') delivered = id
    }
    awaiting.clear()
    for (const [target, id] of s.attemptIds) {
      if (s.pending.includes(target) || s.results[target]?.outcome === 'uncertain') awaiting.set(target, id)
    }
    if (state === 'idle' && successId && [...s.attemptIds.values()].includes(successId)) return
    clearTimeout(successTimer)
    successId = state === 'idle' ? delivered : undefined
    if (successId) {
      strip.dataset.state = 'success'
      successTimer = window.setTimeout(() => {
        successId = undefined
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
    cloud.setAttribute('aria-expanded', String(open))
    if (open) placement.update()
  }
  const listeners = new AbortController()
  const { signal } = listeners
  const setGlass = glassEffect(strip, panel)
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
    host.lang = locale
    panel.setAttribute('aria-label', t('details'))
    more.setAttribute('aria-label', t('details'))
    appearance.set(s.appearance)
    if (host.dataset.palette !== s.palette) {
      host.dataset.palette = s.palette
      setGlass(s.palette === 'glass')
    }
    const focused = root.activeElement
    const focus = focused?.getAttribute('aria-label')
    const others = orderedProviders(s.providerOrder).filter((p) => p !== provider)
    const targets = others.filter((p) => s.targets.includes(p))
    const active = targets.length > 0
    strip.setAttribute('aria-label', active ? t('recipients', list(targets)) : t('onlyHere'))
    const options = providerGroup(others, s.targets, actions.change, t('targets'), (p) =>
      s.group?.members[p] ? t('existing') : t('newChat'),
    )
    const last = s.group?.last.filter((p) => s.available.includes(p))
    const shortcut = active
      ? { name: t('onlyHere'), shape: X, targets: [] }
      : last?.length
        ? { name: t('previous'), shape: BookmarkCheck, targets: last }
        : { name: t('all'), shape: CheckCheck, targets: s.available }
    const quick = button(shortcut.name, (event) => actions.change(shortcut.targets, event), 'quick')
    quick.append(icon(shortcut.shape))
    quick.disabled = !shortcut.targets.length && !active
    if (quick.disabled) quick.title = t('noTargets')
    else if (active) quick.title = t('clearSelection')
    else if (last?.length) quick.title = t('lastSites', list(others.filter((p) => last.includes(p))))
    updateStatus(s)
    for (const b of options.querySelectorAll('button')) {
      const p = b.dataset.provider as Provider
      b.disabled = !s.available.includes(p)
      if (b.disabled) b.title = labels[p] + ' · ' + t(s.pending.includes(p) ? 'linking' : 'notLinked')
      const outcome = s.results[p]?.outcome
      if (s.blocked.has(p)) {
        b.dataset.issue = 'waiting'
        b.title = labels[p] + ' · ' + t('modal')
      } else if (outcome === 'unsent' || outcome === 'uncertain' || s.checking.has(p)) {
        b.dataset.issue = outcome === 'unsent' ? 'error' : 'waiting'
        b.title =
          labels[p] +
          ' · ' +
          (outcome === 'unsent' ? t('unsent') : s.checking.has(p) ? t('waiting') : t('uncertain'))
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
    if (s.notice) panel.append(el('div', 'warn', issueText(s.notice)))
    if (s.verifying) panel.append(el('div', 'warn', t('sourcePending', list(s.verifying))))
    for (const p of others) {
      const result = s.results[p]
      const pending = s.pending.includes(p)
      if (!s.group?.members[p] && !pending && !result) continue
      const line = s.blocked.has(p)
        ? t('modal')
        : s.checking.has(p)
          ? t('checking')
          : pending
            ? t('sending')
            : result
              ? { confirmed: t('confirmed'), uncertain: t('uncertain'), unsent: t('unsent') }[result.outcome]
              : t('synced')
      const row = button(
        t('switchTo', labels[p]),
        () => {
          setOpen(false)
          actions.switchTo(p)
        },
        'row',
      )
      row.disabled = s.unavailable.has(p)
      row.setAttribute('aria-description', row.disabled ? t('findTab') : line)
      row.append(logo(p), el('span', 'status ' + (result?.outcome ?? ''), line))
      if (!row.disabled) row.append(icon(ArrowUpRight))
      panel.append(row)
      if (row.disabled) panel.append(el('div', 'warn', t('findTab')))
      if (s.blocked.has(p)) panel.append(el('div', 'warn', t('modalHint')))
      if (result?.reason) panel.append(el('div', 'warn', issueText(result.reason)))
    }
    if (!s.group && !panel.childElementCount) {
      const recipients = el('div', 'recipients')
      recipients.append(el('span', '', active ? t('sendTo') : t('onlyHere')))
      for (const p of [provider, ...targets]) {
        const recipient = el('span')
        recipient.title = labels[p]
        recipient.append(logo(p))
        recipients.append(recipient)
      }
      panel.append(recipients)
    }
    if (s.checking.size) panel.append(el('div', 'warn', t('waitHint')))
    if (!s.available.length && !s.pending.length && !s.notice)
      panel.append(el('div', 'muted', t('noTargetsHint')))
    panel.append(archivePanel(cloud, s.archive, actions.recheck))
    placement.update(s.position)
    if (focused?.classList.contains('quick')) quick.focus({ preventScroll: true })
    else if (focus && !root.activeElement)
      Array.from(root.querySelectorAll<HTMLElement>('[aria-label]'))
        .find((e) => e.getAttribute('aria-label') === focus && e.tabIndex >= 0)
        ?.focus({ preventScroll: true })
  }
  return {
    render,
    updateArchive(view: ArchiveView) {
      // Leave the recipient buttons in place during pointer and keyboard input.
      const previous = panel.querySelector('.archive')
      if (!previous) return
      const focused = previous.contains(root.activeElement)
      const section = archivePanel(cloud, view, actions.recheck)
      previous.replaceWith(section)
      if (focused)
        (section.querySelector<HTMLButtonElement>('button:enabled') ?? cloud).focus({ preventScroll: true })
      if (!panel.hidden) placement.update()
    },
    remove() {
      clearTimeout(successTimer)
      setGlass(false)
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
