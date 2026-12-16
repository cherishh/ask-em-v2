import { Check, createElement, type IconNode } from 'lucide'
import openai from '@lobehub/icons-static-svg/icons/openai.svg?raw'
import claude from '@lobehub/icons-static-svg/icons/claude-color.svg?raw'
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg?raw'
import { labels, type Provider } from '../shared/model'

const logos = { chatgpt: openai, claude, gemini }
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
export function button(title: string, action: () => void, cls = 'ghost') {
  const b = el('button', cls)
  b.type = 'button'
  b.title = title
  b.setAttribute('aria-label', title)
  b.addEventListener('click', (event) => {
    if (event.isTrusted) action()
  })
  return b
}
export function providerGroup(
  options: Provider[],
  active: Provider[],
  change: (next: Provider[]) => void,
  name: string,
  context?: (p: Provider) => string,
) {
  const group = el('div', 'toggle-group')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', name)
  for (const p of options) {
    const on = active.includes(p)
    const b = button(labels[p], () => change(on ? active.filter((t) => t !== p) : [...active, p]), 'toggle')
    b.dataset.provider = p
    b.title = (on ? '取消同发给 ' : '同发给 ') + labels[p] + (context ? ' · ' + context(p) : '')
    b.setAttribute('aria-pressed', String(on))
    b.append(logo(p), el('span', 'provider-name', labels[p]))
    const mark = icon(Check)
    mark.classList.add('selected-mark')
    b.append(mark)
    group.append(b)
  }
  return group
}
