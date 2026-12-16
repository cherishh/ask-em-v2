import { clearLogs, log, logSize, readLogs } from '../background/log'
import { reasonCode } from '../shared/log'
import { defineBackground } from 'wxt/utils/define-background'
import { db } from '../archive/store'
import { flush, pair, progress } from '../archive/cloud'
import { findGroup, saveTurn } from '../background/library'
import { finish, submit, switchTo } from '../background/delivery'
import { stage, readChunk, cleanup } from '../background/files'
import { home, identify, initial, message, sameThread, type Settings } from '../shared/model'
import type { Request } from '../shared/protocol'

async function settings(): Promise<Settings> {
  return ((await chrome.storage.local.get('settings')).settings as Settings | undefined) ?? initial
}

async function refreshTabs() {
  const tabs = await chrome.tabs.query({ url: Object.values(home).map((url) => new URL(url).origin + '/*') })
  for (const { id } of tabs) if (id) void chrome.tabs.sendMessage(id, { type: 'linked' }).catch(() => {})
}

async function receive(req: Request, sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id) throw Error('未知来源')
  const trusted = sender.url?.startsWith(chrome.runtime.getURL(''))
  if (trusted) {
    if (req.type === 'settings') {
      await chrome.storage.local.set({ settings: req.settings })
      void log({ event: 'settings', enabled: req.settings.enabled, targets: req.settings.defaults })
      return refreshTabs()
    }
    if (req.type === 'logs') return readLogs()
    if (req.type === 'clearLogs') return clearLogs()
    if (req.type === 'pair') {
      await pair(req.key)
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
  const raw = tab ? (await chrome.tabs.get(tab)).url : undefined
  const page = raw && sender.url && new URL(raw).origin === new URL(sender.url).origin && identify(raw)
  if (!tab || !page || sender.frameId !== 0 || sender.tab?.incognito) throw Error('当前页面不支持')
  const prefs = await settings()
  if (req.type === 'context') {
    const group =
      prefs.enabled && req.thread && sameThread(page.thread, req.thread)
        ? await findGroup(req.thread)
        : undefined
    return { settings: prefs, group, ...(await progress()) }
  }
  if (!prefs.enabled) throw Error('已暂停')
  switch (req.type) {
    case 'diagnostic':
      return log({ ...req.entry, provider: page.provider })
    case 'stage':
      return stage(tab, req.id, req.sha, req.offset, req.bytes)
    case 'read':
      return readChunk(tab, req.id, req.sha, req.offset)
    case 'submit':
      if (!sameThread(page.thread, req.intent.thread)) throw Error('来源会话已变更')
      return submit(tab, req.intent)
    case 'observed':
      if (!sameThread(page.thread, req.thread)) return
      await saveTurn(req.thread, req.turn, req.source)
      void flush()
      return
    case 'switch':
      void log({ event: 'switch_tab', provider: page.provider, targets: [req.target], trace: req.submitId })
      if (sameThread(page.thread, req.thread)) return switchTo(req.thread, req.target, tab, req.submitId)
  }
  throw Error('请求不支持')
}
async function maintain() {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  await chrome.alarms.create('archive', { periodInMinutes: 1 })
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
  chrome.runtime.onInstalled.addListener(() => {
    void log({ event: 'installed' })
    void maintain()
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
