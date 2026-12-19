import { installGeminiIdleDeadline } from '../providers/gemini-idle'
import { defineContentScript } from 'wxt/utils/define-content-script'
import { claudeFrame, geminiHistory, gptHistory, matchClaude } from '../providers/history'
import { claudeHistory, deepseekHistory, downloads, type Download } from '../providers/outputs'
import { identify, siteMatches } from '../shared/model'
import type { Extract } from '../content/history'

import { bounded, maxBytes } from '../providers/bounded'
export default defineContentScript({
  matches: siteMatches,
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
      const { id, provider } = thread
      const route = url.pathname
      const manus =
        provider === 'manus' &&
        url.origin === 'https://api.manus.im' &&
        route === '/api/chat/getSessionFilesV2'
      if (!manus && url.origin !== location.origin) return
      const file = provider === 'chatgpt' && route.match(/^\/backend-api\/files\/download\/([\w-]+)$/)?.[1]
      const binary = provider === 'claude' && /[/.]ConversationService\/StreamTimeline$/.test(route)
      const target =
        manus ||
        binary ||
        file ||
        (provider === 'chatgpt' && route === '/backend-api/conversations/' + id) ||
        (provider === 'claude' &&
          /^\/api\/organizations\/[^/]+\/chat_conversations\/[^/]+$/.test(route) &&
          route.endsWith('/' + id)) ||
        (provider === 'gemini' && route.endsWith('/data/batchexecute')) ||
        (provider === 'deepseek' &&
          route === '/api/v0/chat/history_messages' &&
          url.searchParams.get('chat_session_id') === id)
      if (!target || Number(res.headers.get('content-length')) > maxBytes) return
      if (binary && !res.headers.get('content-type')?.includes('connect+proto')) return
      // During a cold navigation allow the isolated script to verify the connection and current path.
      const reader = res.clone().body?.getReader()
      if (!reader) return
      if (!enabled || scope !== path) {
        await new Promise((resolve) => setTimeout(resolve, 350))
        if (!enabled || scope !== path || path !== location.pathname) {
          void reader.cancel().catch(() => {})
          return
        }
      }
      const data = await bounded(reader, binary)
      if (!data || path !== location.pathname || scope !== path) return
      let extracts: Extract[] = []
      let files: Download[] = []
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
        if (manus || file) files = downloads(JSON.parse(raw), id, file || undefined)
        else if (provider === 'chatgpt') extracts = gptHistory(JSON.parse(raw), id)
        else if (provider === 'claude') extracts = claudeHistory(JSON.parse(raw), id)
        else if (provider === 'deepseek') extracts = deepseekHistory(JSON.parse(raw), id)
        else extracts = geminiHistory(raw, id)
      }
      emit(path, extracts, files)
    }
    function emit(path: string, extracts: Extract[], files: Download[] = []) {
      if (!enabled || path !== location.pathname || scope !== path || (!extracts.length && !files.length))
        return
      document.dispatchEvent(
        new CustomEvent('askem:observed', { detail: JSON.stringify({ path, extracts, files }) }),
      )
    }
    if (
      typeof XMLHttpRequest !== 'undefined' &&
      (location.hostname === 'chat.deepseek.com' || location.hostname === 'manus.im')
    ) {
      const send = XMLHttpRequest.prototype.send
      XMLHttpRequest.prototype.send = function (body) {
        const path = location.pathname
        this.addEventListener(
          'load',
          () => {
            try {
              if (!this.responseURL || this.status !== 200 || location.pathname !== path) return
              const thread = identify(location.href)?.thread
              if (!thread) return
              const url = new URL(this.responseURL)
              const deep =
                thread.provider === 'deepseek' &&
                url.origin === location.origin &&
                url.pathname === '/api/v0/chat/history_messages' &&
                url.searchParams.get('chat_session_id') === thread.id
              const manus =
                thread.provider === 'manus' &&
                url.origin === 'https://api.manus.im' &&
                url.pathname === '/api/chat/getSessionFilesV2'
              if (!deep && !manus) return
              const raw = this.responseType === 'json' ? JSON.stringify(this.response) : this.responseText
              if (!raw || raw.length > maxBytes) return
              const consume = () => {
                if (!enabled || scope !== path || location.pathname !== path) return
                try {
                  if (deep) emit(path, deepseekHistory(JSON.parse(raw), thread.id))
                  else emit(path, [], downloads(JSON.parse(raw), thread.id))
                } catch {}
              }
              if (scope === path) consume()
              else setTimeout(consume, 500)
            } catch {}
          },
          { once: true },
        )
        return send.call(this, body)
      }
    }
    window.fetch = function (...args) {
      const path = location.pathname
      const result = nativeFetch.apply(this, args)
      if (enabled || identify(location.href)?.thread)
        void result.then((res) => inspect(res, path)).catch(() => {})
      return result
    }
  },
})
