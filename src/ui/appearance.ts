import type { Appearance } from '../shared/model'

// ChatGPT marks <html>, Gemini marks <body> and Claude uses data-mode.
// Respect the page's own choice even when it differs from the OS.
function pageTheme() {
  for (const node of [document.body, document.documentElement]) {
    if (!node) continue
    for (const scheme of ['light', 'dark'] as const) {
      if (
        node.classList.contains(scheme) ||
        node.classList.contains(scheme + '-theme') ||
        node.dataset.mode === scheme ||
        node.dataset.theme === scheme
      )
        return scheme
    }
  }
  const scheme = getComputedStyle(document.body ?? document.documentElement).colorScheme
  if (scheme === 'light' || scheme === 'dark') return scheme
}

export function followTheme(host: HTMLElement) {
  const system = window.matchMedia('(prefers-color-scheme: dark)')
  const embedded = host !== document.documentElement
  let preference: Appearance = 'auto'
  function apply() {
    const resolved =
      preference === 'auto'
        ? ((embedded ? pageTheme() : undefined) ?? (system.matches ? 'dark' : 'light'))
        : preference
    if (host.dataset.appearance !== resolved) host.dataset.appearance = resolved
  }
  const observer = new MutationObserver(apply)
  const filters = { attributeFilter: ['class', 'data-mode', 'data-theme', 'style'] }
  function watchBody() {
    if (document.body) observer.observe(document.body, filters)
    apply()
  }
  if (embedded) {
    observer.observe(document.documentElement, filters)
    if (!document.body) document.addEventListener('DOMContentLoaded', watchBody, { once: true })
    else watchBody()
  }
  system.addEventListener('change', apply)
  apply()
  return {
    set(mode: Appearance) {
      if (preference === mode) return
      preference = mode
      apply()
    },
    remove() {
      system.removeEventListener('change', apply)
      document.removeEventListener('DOMContentLoaded', watchBody)
      observer.disconnect()
    },
  }
}
