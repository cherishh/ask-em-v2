import { setLanguage } from '../i18n'
import { signalGeminiDelivery } from '../providers/gemini-idle'
import { report } from '../content/log'
import { defineContentScript } from 'wxt/utils/define-content-script'
import {
  availableTargets,
  identify,
  initial,
  isChatGPTTransition,
  providerAt,
  siteMatches,
  type Group,
  type Provider,
  type Result,
} from '../shared/model'
import {
  ask,
  type Refresh,
  type Notification,
  type Obstruction,
  type SendCommand,
  type Status,
} from '../shared/protocol'
import { defaultPalette, type Palette } from '../shared/palette'
import type { Position } from '../shared/placement'
import { sites } from '../providers'
import { unsafePage } from '../providers/dom'
import { createBar } from '../content/bar'
import { listen } from '../content/capture'
import { cancelReceipt, recheckReceipt } from '../content/receipt'
import { deliver } from '../content/delivery'
import { history } from '../content/history'
import type { ArchiveView } from '../content/archive-status'

export default defineContentScript({
  matches: siteMatches,
  runAt: 'document_start',
  main(ctx) {
    if (window.top !== window || chrome.extension.inIncognitoContext) return
    const detected = providerAt(location.origin)
    if (!detected) return
    const provider = detected
    const site = sites[provider]
    const pageId = crypto.randomUUID()
    const attemptIds = new Map<Provider, string>()
    let verifying: { id: string; targets: Provider[] } | undefined
    let staging = false
    let cloud: ArchiveView = { phase: 'off' }
    const archive = history((status) => {
      if (
        !ctx.isValid ||
        !loaded ||
        !destination ||
        deferred ||
        privatePage ||
        route !== identify(location.href)?.url
      )
        return
      const outlineChanged = (cloud.phase === 'failed') !== (status.phase === 'failed')
      cloud = status
      if (outlineChanged) draw()
      else bar.updateArchive(status)
    })
    let prefs = initial,
      loaded = false,
      group: Group | undefined,
      notice = '',
      busy = false
    let targets: Provider[] = [],
      results: Partial<Record<Provider, Result>> = {},
      pending: Provider[] = [],
      latest = ''
    let route = '~',
      selected = false,
      queued = false,
      deferred = false,
      privatePage = false
    let lastScan = 0
    const checking = new Set<Provider>()
    const checkTimers = new Map<Provider, number>()
    const blocked = new Set<Provider>()
    const unavailable = new Set<Provider>()
    let palette: Palette = defaultPalette
    let placement: Position = { mode: 'auto' }
    let destination: string | undefined
    const bar = createBar(provider, {
      pin(point) {
        if (notice === '位置保存失败，请重试') notice = ''
        const custom: Position = { mode: 'custom', point }
        const previous = placement
        placement = custom
        void ask({ type: 'pin', point }).catch(() => {
          if (placement !== custom) return
          placement = previous
          notice = '位置保存失败，请重试'
          draw()
        })
      },
      change(next, event) {
        selected = true
        targets = next
        draw()
        // Pointer users can keep typing. Keyboard users can tab to the next recipient.
        if (event.detail > 0) site.composer()?.ed.focus()
      },
      switchTo(target) {
        const thread = identify(location.href)?.thread
        if (thread)
          void ask({
            type: 'switch',
            thread,
            target,
            submitId:
              pending.includes(target) ||
              (results[target] && (!group?.members[target] || results[target]?.outcome !== 'confirmed'))
                ? attemptIds.get(target)
                : undefined,
          }).catch(() => {
            if (identify(location.href)?.url !== thread.url) return
            unavailable.add(target)
            notice = '请在浏览器标签栏查看目标'
            draw()
          })
      },
      moved(slot, avoided, compact) {
        if (prefs.enabled && loaded && !privatePage)
          report({
            event: 'layout',
            slot,
            avoided,
            compact,
          })
      },
      refresh: () => {
        archive.check()
        void refresh(true)
      },
      recheck() {
        if (!allowed() || !destination || !identify(location.href)?.thread || unsafePage()) return
        if (deferred) resume()
        else {
          archive.recheck(true)
          scan()
        }
      },
    })
    function draw() {
      document.dispatchEvent(
        new CustomEvent('askem:archive', {
          detail: !!destination && loaded && prefs.enabled && !privatePage && !deferred,
        }),
      )
      document.dispatchEvent(
        new CustomEvent('askem:scope', {
          detail:
            destination &&
            loaded &&
            prefs.enabled &&
            !privatePage &&
            !deferred &&
            identify(location.href)?.thread
              ? location.pathname
              : '',
        }),
      )
      const available = availableTargets(provider, identify(location.href)?.thread, group)
      targets = targets.filter((p) => available.includes(p))
      bar.render({
        providerOrder: prefs.providerOrder,
        available,
        targets,
        verifying: verifying?.targets,
        group,
        notice,
        archive: cloud,
        position: placement,
        palette,
        results,
        attemptIds,
        pending,
        checking,
        blocked,
        unavailable,
        appearance: prefs.appearance ?? 'auto',
      })
    }
    function v1Running() {
      const old = document
        .querySelector('ask-em-ui')
        ?.shadowRoot?.querySelector<HTMLElement>('.ask-em-sync-pill')?.dataset
      return (
        old?.interactive === 'true' &&
        old.globalSyncEnabled === 'true' &&
        (old.standaloneCreateSetEnabled === 'true' || old.state === 'idle')
      )
    }
    const allowed = () => ctx.isValid && loaded && prefs.enabled && !busy && !privatePage && !v1Running()
    function position() {
      const page = identify(location.href)
      const c = page && loaded && prefs.enabled && !privatePage ? site.composer() : undefined
      bar.anchor(c?.root)
    }
    let refreshing = 0
    function resetChecks() {
      for (const timer of checkTimers.values()) clearTimeout(timer)
      checkTimers.clear()
      checking.clear()
    }
    function scheduleCheck(target: Provider, id: string, at: number) {
      clearTimeout(checkTimers.get(target))
      checking.delete(target)
      const delay = at - Date.now()
      if (delay <= 0) checking.add(target)
      else
        checkTimers.set(
          target,
          ctx.setTimeout(() => {
            checkTimers.delete(target)
            if (attemptIds.get(target) === id && pending.includes(target)) {
              checking.add(target)
              draw()
            }
          }, delay),
        )
    }
    function applyDeliveries(views: NonNullable<Status['deliveries']>) {
      // A context request can race local file staging, before any job exists.
      if (staging && !views.some((v) => v.id === latest)) return
      staging = false
      pending = []
      results = {}
      blocked.clear()
      unavailable.clear()
      attemptIds.clear()
      resetChecks()
      for (const v of views) {
        attemptIds.set(v.provider, v.id)
        if (v.unavailable) unavailable.add(v.provider)
        if (v.result) results[v.provider] = v.result
        else {
          pending.push(v.provider)
          if (v.blocked) blocked.add(v.provider)
          if (v.checkAt) scheduleCheck(v.provider, v.id, v.checkAt)
        }
      }
    }
    async function refresh(recheck = false) {
      const request = ++refreshing
      const page = identify(location.href)
      if (!page || unsafePage()) {
        position()
        return
      }
      try {
        const s = await ask<Status>({
          type: 'context',
          thread: page.thread,
          submission: latest || undefined,
          recheck,
        })
        if (request !== refreshing || page.url !== identify(location.href)?.url || unsafePage()) return
        if (notice === '暂时无法核对本机关联' || notice === '请在浏览器标签栏查看目标') notice = ''
        prefs = s.settings
        setLanguage(prefs.language)
        palette = s.palette ?? defaultPalette
        placement = s.position ?? { mode: 'auto' }
        if (group && !s.group) targets = []
        group = s.group
        if (!s.settings.enabled) {
          staging = false
          cancelReceipt()
        }
        applyDeliveries(s.deliveries ?? [])
        const next = s.automatic && prefs.enabled ? s.destination : undefined
        if (destination !== next) {
          // Pairing must not suddenly sweep previously open background tabs.
          deferred = !!(next && loaded && page.thread)
          archive.clear(next && !deferred ? page.thread : undefined, next)
          cloud = { phase: !next ? 'off' : !page.thread ? 'blank' : 'checking' }
        }
        destination = next
        if (!prefs.enabled) {
          if (provider === 'gemini') signalGeminiDelivery('stop')
          targets = []
          selected = false
        } else if (!selected && !page.thread) targets = prefs.defaults.filter((p) => p !== provider)
        if (!selected && page.thread) targets = []
        if (v1Running()) {
          targets = []
          notice = "请先暂停旧版 ask'em"
        } else if (notice === "请先暂停旧版 ask'em") notice = ''
        loaded = true
      } catch {
        if (request !== refreshing || page.url !== identify(location.href)?.url) return
        notice = '暂时无法核对本机关联'
        loaded = true
        targets = []
      }
      draw()
      position()
      scheduleArchive()
    }
    const resetFiles = listen(site, {
      allowed,
      destination: () => destination,
      targets: () => (bar.visible() && route === identify(location.href)?.url ? targets : []),
      group: () => group,
      verifying(id, list) {
        if (list) verifying = { id, targets: list }
        else if (verifying?.id === id) verifying = undefined
        else return
        draw()
      },
      start(id, list, files) {
        if (verifying?.id === id) verifying = undefined
        selected = true
        targets = []
        notice = ''
        if (!list.length) {
          draw()
          return
        }
        latest = id
        staging = true
        for (const p of list) {
          attemptIds.set(p, id)
          delete results[p]
          blocked.delete(p)
          checking.delete(p)
          unavailable.delete(p)
          if (!pending.includes(p)) pending.push(p)
        }
        if (list.includes('gemini')) scheduleCheck('gemini', id, Date.now() + (files ? 6000 : 12000))
        draw()
      },
      update(issue) {
        staging = false
        if (issue) notice = issue
        void refresh()
      },
    })
    function scan(force = false) {
      if (!ctx.isValid || !loaded || !prefs.enabled || !destination || privatePage || deferred) return
      const page = identify(location.href)
      if (!page?.thread || route !== page.url || unsafePage()) return
      lastScan = Date.now()
      if (archive.sync(destination, page.thread, site.turns(), force)) scheduleArchive(400)
    }
    function scheduleArchive(delay = 250) {
      if (queued || !ctx.isValid || !loaded || !destination || privatePage || deferred) return
      queued = true
      ctx.setTimeout(() => {
        queued = false
        scan()
      }, delay)
    }
    function tick() {
      if (!ctx.isValid) return
      const page = identify(location.href)
      const transitioning = !page && isChatGPTTransition(location.href) && !unsafePage()
      const next = page?.url ?? (transitioning ? location.pathname : '')
      const priv = !page || unsafePage()
      if (route !== next || privatePage !== priv) {
        refreshing++
        route = next
        privatePage = priv
        loaded = false
        selected = false
        group = undefined
        destination = undefined
        cloud = { phase: 'off' }
        deferred = false
        targets = []
        results = {}
        notice = ''
        blocked.clear()
        unavailable.clear()
        latest = ''
        verifying = undefined
        attemptIds.clear()
        staging = false
        pending = []
        resetChecks()
        resetFiles(priv ? undefined : page?.thread, transitioning)
        archive.clear()
        document.dispatchEvent(new CustomEvent('askem:archive', { detail: false }))
        document.dispatchEvent(new CustomEvent('askem:scope', { detail: '' }))
        if (!priv) void refresh()
      }
      position()
      // Fallback for silently loaded images, failed reads, and late page data.
      if (page?.thread && Date.now() - lastScan >= 5000) scheduleArchive()
    }
    chrome.runtime.onMessage.addListener(
      (cmd: SendCommand | Notification | Obstruction | Refresh | { type: 'hello' }, sender, respond) => {
        if (sender.id !== chrome.runtime.id) return
        if (cmd.type === 'hello') {
          respond({ ready: loaded, pageId, url: identify(location.href)?.url })
          return
        }
        if (cmd.type === 'archiveChanged') {
          archive.check()
          respond(true)
          return
        }
        if (cmd.type === 'positionChanged' || cmd.type === 'paletteChanged') {
          if (cmd.type === 'paletteChanged') palette = cmd.palette
          else placement = cmd.position
          if (loaded && prefs.enabled && !privatePage) draw()
          respond(true)
          return
        }
        if (cmd.type === 'recheck') {
          if (cmd.pageId === pageId) recheckReceipt(cmd.id)
          respond(true)
          return
        }
        if (cmd.type === 'activated') {
          if (deferred || loaded) resume()
          respond(true)
          return
        }
        if (cmd.type === 'linked') {
          void refresh()
          respond(true)
          return
        }
        if (cmd.type === 'obstruction' || cmd.type === 'notice') {
          if (attemptIds.get(cmd.target) === cmd.id || latest === cmd.id || group) void refresh()
          respond(true)
          return
        }
        if (cmd.type !== 'deliver') return
        if (!allowed() || cmd.provider !== provider || cmd.pageId !== pageId) {
          respond({ outcome: 'unsent', reason: '目标未启用或正在使用' })
          return
        }
        busy = true
        targets = []
        selected = true
        draw()
        if (provider === 'gemini') signalGeminiDelivery('start')
        void deliver(site, cmd, () => ctx.isValid && prefs.enabled && !v1Running()).then((reply) => {
          if (provider === 'gemini') signalGeminiDelivery(reply.outcome === 'confirmed' ? 'response' : 'stop')
          busy = false
          respond(reply)
        })
        return true
      },
    )
    chrome.storage.onChanged.addListener((changes) => {
      if (changes.settings || changes.archiveKey) void refresh()
    })
    let lastUrl = ''
    const watch = new MutationObserver(() => {
      if (lastUrl !== location.href) {
        lastUrl = location.href
        tick()
      }
      scheduleArchive()
    })
    watch.observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['aria-busy', 'data-is-streaming', 'data-message-streaming', 'src'],
    })
    document.addEventListener('askem:observed', () => scheduleArchive())
    document.addEventListener(
      'load',
      (e) => {
        if (e.target instanceof HTMLImageElement) scheduleArchive()
      },
      true,
    )
    ctx.onInvalidated(() => {
      cancelReceipt()
      archive.clear()
      if (provider === 'gemini') signalGeminiDelivery('stop')
      watch.disconnect()
      bar.remove()
    })
    ctx.setInterval(tick, 1200)
    function resume() {
      if (!ctx.isValid) return
      tick()
      if (deferred) {
        deferred = false
        archive.clear(identify(location.href)?.thread, destination)
      } else archive.recheck()
      void refresh()
    }
    window.addEventListener('focus', (event) => {
      if (event.isTrusted && deferred && !document.hidden) resume()
    })
    document.addEventListener('visibilitychange', (event) => {
      if (!event.isTrusted) return
      if (document.hidden) scan(true)
      else resume()
    })
    window.addEventListener('pagehide', () => scan(true))
    tick()
  },
})
