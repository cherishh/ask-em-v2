import { t } from '../i18n'
import { createElement, type IconNode } from 'lucide'
import openai from '@lobehub/icons-static-svg/icons/openai.svg?raw'
import claude from '@lobehub/icons-static-svg/icons/claude-color.svg?raw'
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg?raw'
import deepseek from '@lobehub/icons-static-svg/icons/deepseek-color.svg?raw'
import manus from '@lobehub/icons-static-svg/icons/manus.svg?raw'
import { labels, type Provider } from '../shared/model'

const logos = { chatgpt: openai, claude, gemini, deepseek, manus }
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (cls) node.className = cls
  return node
}
export function icon(shape: IconNode) {
  return createElement(shape, {
    'aria-hidden': 'true',
    'data-icon': 'inline-start',
    'stroke-width': 1.8,
    width: 16,
    height: 16,
  })
}
export function logo(provider: Provider) {
  const svg = new DOMParser().parseFromString(logos[provider], 'image/svg+xml').documentElement
  svg.querySelector('title')?.remove()
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'logo')
  svg.setAttribute('data-icon', 'inline-start')
  return document.importNode(svg, true)
}
export function button(title: string, action: (event: MouseEvent) => void, cls = 'ghost') {
  const b = el('button', cls)
  b.type = 'button'
  b.title = title
  b.setAttribute('aria-label', title)
  b.addEventListener('click', (event) => {
    if (event.isTrusted) action(event)
  })
  return b
}
export function providerGroup(
  options: Provider[],
  active: Provider[],
  change: (next: Provider[], event: MouseEvent) => void,
  name: string,
  context?: (p: Provider) => string,
) {
  const group = el('div', 'toggle-group')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', name)
  for (const p of options) {
    const on = active.includes(p)
    const b = button(
      labels[p],
      (event) => change(on ? active.filter((t) => t !== p) : [...active, p], event),
      'toggle',
    )
    b.dataset.provider = p
    b.title = t(on ? 'exclude' : 'alsoSend', labels[p])
    if (!on && context) b.title += ' · ' + context(p)
    b.setAttribute('aria-pressed', String(on))
    const badge = el('span', 'badge')
    badge.append(logo(p))
    b.append(badge)
    group.append(b)
  }
  return group
}
