import { installGeminiIdleDeadline } from '../providers/gemini-idle'
import { defineContentScript } from 'wxt/utils/define-content-script'
import { claudeFrame, geminiHistory, gptHistory, matchClaude } from '../providers/history'
import { identify } from '../shared/model'
import type { Extract } from '../content/history'

const maxBytes = 6_000_000
async function bounded(reader: ReadableStreamDefaultReader<Uint8Array>, frame: boolean) {
  let size = 0,
    cap = maxBytes
  const chunks: Uint8Array[] = []
  const header = new Uint8Array(5)
  try {
    while (size < cap) {
      const { done, value } = await reader.read()
      if (done) break
      if (size + value.length > maxBytes) return
      if (frame && size < 5) {
        header.set(value.subarray(0, 5 - size), size)
        if (size + value.length >= 5) cap = 5 + new DataView(header.buffer).getUint32(1)
        if (cap > maxBytes) return
      }
      chunks.push(value)
      size += value.length
    }
    const out = new Uint8Array(size)
    let pos = 0
    for (const part of chunks) {
      out.set(part, pos)
      pos += part.length
    }
    return out.subarray(0, cap)
  } finally {
    void reader.cancel().catch(() => {})
  }
}

export default defineContentScript({
  matches: ['https://chatgpt.com/*', 'https://claude.ai/*', 'https://gemini.google.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    if (window.top !== window) return
    if (location.hostname === 'gemini.google.com') installGeminiIdleDeadline()
    // The page never receives archive credentials or a privileged extension API.
    let enabled = false
    document.addEventListener('askem:archive', (e) => {
      enabled = (e as CustomEvent).detail === true
    })
    let scope = ''
    document.addEventListener('askem:scope', (event) => {
      scope = (event as CustomEvent).detail === location.pathname ? location.pathname : ''
    })
    const nativeFetch = window.fetch
    async function inspect(res: Response, path: string) {
      const thread = identify(location.href)?.thread
      if (!thread || !res.ok || path !== location.pathname) return
      const url = new URL(res.url)
      if (url.origin !== location.origin) return
      const { id, provider } = thread
      const route = url.pathname
      const target =
        provider === 'chatgpt'
          ? route === '/backend-api/conversations/' + id
          : provider === 'claude'
            ? route.endsWith('/ConversationService/StreamTimeline') ||
              route.endsWith('.ConversationService/StreamTimeline')
            : route.endsWith('/data/batchexecute')
      if (!target || Number(res.headers.get('content-length')) > maxBytes) return
      const binary = provider === 'claude'
      if (binary && !res.headers.get('content-type')?.includes('connect+proto')) return
      // During a cold navigation allow the isolated script to verify membership.
      const reader = res.clone().body?.getReader()
      if (!reader) return
      if (scope !== path) {
        await new Promise((resolve) => setTimeout(resolve, 350))
        if (scope !== path || path !== location.pathname) {
          void reader.cancel().catch(() => {})
          return
        }
      }
      const data = await bounded(reader, binary)
      if (!data || path !== location.pathname || scope !== path) return
      let extracts: Extract[] = []
      if (binary) {
        const blocks = claudeFrame(data, id)
        for (let i = 0; i < 5 && location.pathname === path; i++) {
          const questions = Array.from(
            document.querySelectorAll<HTMLElement>('[data-testid=user-message]'),
            (e) => e.innerText,
          )
          extracts = matchClaude(blocks, questions)
          if (extracts.length) break
          await new Promise((resolve) => setTimeout(resolve, 600))
        }
      } else {
        const raw = new TextDecoder().decode(data)
        extracts = provider === 'chatgpt' ? gptHistory(JSON.parse(raw), id) : geminiHistory(raw, id)
      }
      if (path !== location.pathname || scope !== path || !extracts.length) return
      document.dispatchEvent(
        new CustomEvent('askem:observed', { detail: JSON.stringify({ path, extracts }) }),
      )
    }
    window.fetch = function (...args) {
      const path = location.pathname
      const result = nativeFetch.apply(this, args)
      if (enabled) void result.then((res) => inspect(res, path)).catch(() => {})
      return result
    }
  },
})
