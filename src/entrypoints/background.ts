import { clearLogs, log, logSize, readLogs } from '../background/log'
import { reasonCode } from '../shared/log'
import { defineBackground } from 'wxt/utils/define-background'
import { db } from '../archive/store'
import { thumbnailPermission, thumbnailURL } from '../shared/thumbnail'
import { bounded, maxBytes } from '../providers/bounded'
import {
  archiveHealth,
  flush,
  pair,
  progress,
  destination,
  disconnect,
  enableArchive,
} from '../archive/cloud'
import { findGroup, linksChanged } from '../background/library'
import { recoverInputs, saveMedia, saveTurn, threadProgress } from '../archive/records'
import { changeRecent, openRecent, recent, refreshTitles, remember, watchTitles } from '../background/recent'
import { deliveries, progressAttempt } from '../background/attempts'
import { finish, receiveEvidence, submit, switchTo } from '../background/delivery'
import { stage, readChunk, cleanup } from '../background/files'
import { showRewriteNote } from '../background/upgrade'
import {
  encode,
  siteMatches,
  identify,
  initial,
  isChatGPTTransition,
  message,
  providers,
  sameThread,
  threadKey,
  type Settings,
} from '../shared/model'
import type { Refresh, Request } from '../shared/protocol'
import { paletteFor } from '../shared/palette'
import { sharedPosition, type Position } from '../shared/placement'

async function settings(): Promise<Settings> {
  return ((await chrome.storage.local.get('settings')).settings as Settings | undefined) ?? initial
}

async function refreshTabs(update: Refresh = { type: 'linked' }) {
  const tabs = await chrome.tabs.query({ url: siteMatches })
  for (const { id } of tabs) if (id) void chrome.tabs.sendMessage(id, update).catch(() => {})
}

async function receive(req: Request, sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id) throw Error('未知来源')
  const trusted = sender.url?.startsWith(chrome.runtime.getURL(''))
  if (trusted) {
    if (req.type === 'recent') return recent()
    if (req.type === 'setRecent' || req.type === 'removeRecent' || req.type === 'setRecentLimit') {
      if (await changeRecent(req)) await refreshTabs()
      return recent()
    }
    if (req.type === 'openRecent') return openRecent(req.group, req.target)
    if (req.type === 'settings') {
      await chrome.storage.local.set({ settings: req.settings })
      void log({ event: 'settings', enabled: req.settings.enabled, targets: req.settings.defaults })
      return refreshTabs()
    }
    if (req.type === 'logs') return readLogs()
    if (req.type === 'clearLogs') return clearLogs()
    if (req.type === 'archiveSettings') {
      const dest = await destination()
      return { ...(await progress()), origin: dest?.origin }
    }
    if (req.type === 'enableArchive') {
      await enableArchive(req.id)
      return refreshTabs()
    }
    if (req.type === 'disconnect') {
      await disconnect(req.id, req.discard)
      return refreshTabs()
    }
    if (req.type === 'pair') {
      await pair(req.origin, req.token)
      void log({ event: 'pair' })
      return refreshTabs()
    }
    if (req.type === 'flush') {
      void log({ event: 'archive_retry' })
      return flush(true)
    }
    if (req.type === 'status')
      return {
        settings: await settings(),
        ...(await progress()),
        logCount: await logSize().catch(() => undefined),
      }
  }
  const tab = sender.tab?.id
  // MessageSender.url can be the document's original URL after history.pushState.
  const current = tab ? await chrome.tabs.get(tab) : undefined
  const raw = current?.url
  if (
    !tab ||
    !raw ||
    !sender.url ||
    new URL(raw).origin !== new URL(sender.url).origin ||
    sender.frameId !== 0 ||
    sender.tab?.incognito
  )
    throw Error('当前页面不支持')
  const page = identify(raw)
  if (!page) {
    // The tab can change URL while a source diagnostic is in transit.
    // Keep the diagnostic without granting any other request on this route.
    if (
      req.type === 'diagnostic' &&
      (req.entry.event === 'submit_intent' || req.entry.event === 'source_failed') &&
      isChatGPTTransition(raw) &&
      (await settings()).enabled
    )
      return log({ ...req.entry, provider: 'chatgpt' })
    throw Error('当前页面不支持')
  }
  const prefs = await settings()
  if (req.type === 'context') {
    let group =
      prefs.enabled && req.thread && sameThread(page.thread, req.thread)
        ? await findGroup(req.thread)
        : undefined
    if (group && current) group = (await remember(current)) ?? group
    const { position, popupTheme } = await chrome.storage.local.get(['position', 'popupTheme'])
    return {
      settings: prefs,
      position,
      palette: paletteFor(popupTheme),
      group,
      deliveries:
        prefs.enabled && req.thread && sameThread(page.thread, req.thread)
          ? await deliveries(group, tab, page.provider, req.submission, req.recheck)
          : [],
      ...(await progress()),
    }
  }
  if (!prefs.enabled) throw Error('已暂停')
  switch (req.type) {
    case 'evidence':
      if (req.thread && !sameThread(req.thread, page.thread)) return false
      return receiveEvidence(req, tab, page.provider)
    case 'obstruction': {
      if (req.target !== page.provider) return
      const attempt = await progressAttempt(req.id, page.provider, tab, req)
      if (!attempt) return
      void log({
        event: req.blocked ? 'modal_wait' : 'modal_cleared',
        provider: page.provider,
        trace: req.id,
      })
      return chrome.tabs.sendMessage(attempt.sourceTab, req).catch(() => {})
    }
    case 'pin': {
      // A drag can only update the shared position, never change other settings.
      const { x, y } = req.point
      if (![x, y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) throw Error('位置无效')
      return chrome.storage.local.set({ position: { mode: 'custom', point: { x, y } } })
    }
    case 'diagnostic':
      return log({ ...req.entry, provider: page.provider })
    case 'stage':
      return stage(tab, req.id, req.sha, req.offset, req.bytes)
    case 'read':
      return readChunk(tab, req.id, req.sha, req.offset)
    case 'submit':
      if (!sameThread(page.thread, req.intent.thread)) throw Error('来源会话已变更')
      return submit(tab, req.intent)
    case 'thumbnail': {
      const url = thumbnailURL(req.id)
      if (!url || page.provider !== 'gemini' || !sameThread(page.thread, req.thread)) return
      const dest = await destination()
      if (
        !dest?.automatic ||
        req.destination !== dest.id ||
        !(await chrome.permissions.contains(thumbnailPermission))
      )
        return
      const res = await fetch(url, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      })
      const mime = res.headers.get('content-type')?.split(';')[0]
      if (
        !res.ok ||
        !res.body ||
        !mime ||
        !/^image\/(jpeg|png|webp|avif|gif)$/i.test(mime) ||
        Number(res.headers.get('content-length')) >= maxBytes
      )
        return
      const bytes = await bounded(res.body.getReader(), false)
      if (bytes?.length && bytes.length < maxBytes) return { bytes: encode(bytes), mime }
      return
    }
    case 'archiveProgress':
      if (!sameThread(page.thread, req.thread)) throw Error('会话已切换')
      return threadProgress(req)
    case 'archiveMedia':
    case 'archiveInputs':
    case 'observed':
      if (!sameThread(page.thread, req.thread)) throw Error('会话已切换')
      if (req.type === 'archiveInputs') return recoverInputs(tab, req)
      return req.type === 'observed' ? saveTurn(req) : saveMedia(tab, req)
    case 'switch':
      void log({ event: 'switch_tab', provider: page.provider, targets: [req.target], trace: req.submitId })
      if (!sameThread(page.thread, req.thread)) throw Error('来源会话已变更')
      return switchTo(req.thread, req.target, tab, req.submitId)
  }
  throw Error('请求不支持')
}
async function maintain() {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  await chrome.storage.local.remove('archiveKey')
  const legacy = providers.map((p) => 'position:' + p)
  const saved = await chrome.storage.local.get(['position', ...legacy])
  if (!saved.position) {
    const positions = legacy.map((key) => saved[key]).filter(Boolean) as Position[]
    await chrome.storage.local.set({ position: sharedPosition(positions) })
  }
  await chrome.alarms.create('archive', { periodInMinutes: 1 })
  await refreshTitles().catch(() => {})
  await recover()
}
async function recover() {
  for (const attempt of await (await db).getAll('attempts')) {
    if (!attempt.result && Date.now() - attempt.started > 300000) {
      void log({ event: 'recovered', provider: attempt.provider, trace: attempt.id })
      await finish(attempt, {
        outcome: attempt.dispatched ? 'uncertain' : 'unsent',
        reason: '任务中断，请核对原页',
      })
    }
  }
  await cleanup()
  await flush()
}
export default defineBackground(() => {
  watchTitles()
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    void chrome.tabs.sendMessage(tabId, { type: 'activated' }).catch(() => {})
  })
  linksChanged.addEventListener('change', () => void refreshTabs())
  archiveHealth.addEventListener('change', async (event) => {
    const changed = (event as CustomEvent<Set<string>>).detail
    const tabs = await chrome.tabs.query({ url: siteMatches })
    for (const { id, url } of tabs) {
      const thread = url && identify(url)?.thread
      if (id && thread && changed.has(await threadKey(thread)))
        void chrome.tabs.sendMessage(id, { type: 'archiveChanged' } satisfies Refresh).catch(() => {})
    }
  })
  chrome.storage.local.onChanged.addListener((changes) => {
    if (changes.popupTheme)
      void refreshTabs({ type: 'paletteChanged', palette: paletteFor(changes.popupTheme.newValue) })
    if (!changes.position) return
    const position = (changes.position.newValue as Position | undefined) ?? { mode: 'auto' }
    void refreshTabs({ type: 'positionChanged', position })
  })
  chrome.runtime.onInstalled.addListener((details) => {
    void log({ event: 'installed' })
    void maintain()
    void showRewriteNote(details).catch(() => {})
  })
  chrome.runtime.onStartup.addListener(() => {
    void log({ event: 'startup' })
    void maintain()
  })
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'archive') void recover()
  })
  chrome.runtime.onMessage.addListener((req: Request, sender, reply) => {
    receive(req, sender).then(
      (value) => reply({ ok: true, value }),
      (err) => {
        if (req.type !== 'diagnostic') void log({ event: 'request_failed', reason: reasonCode(err) })
        reply({ ok: false, error: message(err) })
      },
    )
    return true
  })
})
