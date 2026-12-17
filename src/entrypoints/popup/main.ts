import { Download, Monitor, Moon, Sun, Trash2 } from 'lucide'
import { ask, type Status } from '../../shared/protocol'
import { providers, type Appearance, type Settings } from '../../shared/model'
import { logLimit, type LogEntry } from '../../shared/log'
import { followTheme } from '../../ui/appearance'
import { icon, providerGroup } from '../../ui/controls'
import { setupPosition } from './position'
import { setupRecent } from './recent'
import { setupThemes } from './themes'

const get = (id: string) => document.getElementById(id)!
const theme = followTheme(document.documentElement)
const appearance = document.querySelectorAll<HTMLInputElement>('#appearance input')
const icons = { auto: Monitor, light: Sun, dark: Moon }
for (const input of appearance) {
  const mode = input.value as Appearance
  input.after(icon(icons[mode]))
  input.disabled = true
  input.onchange = () => void save({ ...settings, appearance: mode })
}
const version = chrome.runtime.getManifest().version
const state = get('state')
const feedback = get('feedback')
const config = get('config') as HTMLInputElement
const toggle = get('toggle') as HTMLButtonElement
const download = get('export') as HTMLButtonElement
const clear = get('clear') as HTMLButtonElement
const flush = get('flush') as HTMLButtonElement
let settings: Settings
let noticeTimer = 0
let confirmTimer = 0
get('version').textContent = 'v' + version
download.prepend(icon(Download))
clear.append(icon(Trash2))
void setupThemes(() => notify('无法读取或保存弹窗主题，请重试。', true))
void setupPosition(() => notify('无法读取或保存位置，请重试。', true))
setupRecent((message) => notify(message, true))

function notify(text: string, error = false) {
  clearTimeout(noticeTimer)
  feedback.textContent = text
  feedback.classList.toggle('failure', error)
  noticeTimer = window.setTimeout(() => {
    feedback.textContent = ''
    feedback.classList.remove('failure')
  }, 3800)
}

function showCount(n?: number) {
  get('count').textContent = n === undefined ? '不可用' : n + ' 条'
  get('count').title = '最多保留 ' + logLimit + ' 条'
  download.disabled = n === undefined
  clear.disabled = !n
}
function draw() {
  const focus = document.activeElement?.getAttribute('aria-label')
  toggle.disabled = false
  get('enabled').textContent = settings.enabled ? '已启用' : '已暂停'
  toggle.setAttribute('aria-checked', String(settings.enabled))
  get('choices').replaceChildren(
    providerGroup(
      providers,
      settings.defaults,
      (defaults) => void save({ ...settings, defaults }),
      '新对话默认同发给',
    ),
  )
  const mode = settings.appearance ?? 'auto'
  theme.set(mode)
  for (const input of appearance) {
    input.disabled = false
    input.checked = input.value === mode
  }
  if (focus && document.activeElement === document.body)
    Array.from(document.querySelectorAll<HTMLElement>('button'))
      .find((e) => e.getAttribute('aria-label') === focus)
      ?.focus()
}
function cloud(s: Status) {
  const { paired, pending, failure } = s
  state.className = failure || !paired ? 'error' : 'paired'
  state.textContent = [paired ? '已配对' : '未配对', pending ? pending + ' 项待存' : '', failure]
    .filter(Boolean)
    .join(' · ')
  get('pair').hidden = paired
  flush.hidden = !pending || !paired
  showCount(s.logCount)
}
async function refresh() {
  const s = await ask<Status>({ type: 'status' })
  settings = s.settings
  draw()
  cloud(s)
}
async function save(prefs: Settings) {
  settings = prefs
  draw()
  try {
    await ask({ type: 'settings', settings: prefs })
  } catch {
    notify('未能保存设置，请重试。', true)
    await refresh()
  }
}
toggle.onclick = () => void save({ ...settings, enabled: !settings.enabled })
flush.onclick = async () => {
  flush.disabled = true
  state.textContent = '正在重试…'
  try {
    await ask({ type: 'flush' })
    await refresh()
  } catch {
    state.textContent = '未能重试'
    state.className = 'error'
  } finally {
    flush.disabled = false
  }
}
config.onchange = async () => {
  try {
    const file = config.files?.[0]
    if (!file || file.size > 1024) throw Error()
    const key = JSON.parse(await file.text()).ARCHIVE_KEY
    state.textContent = '正在验证…'
    await ask({ type: 'pair', key })
    await refresh()
  } catch {
    state.textContent = '配对失败，请检查文件和网络'
    state.className = 'error'
  } finally {
    config.value = ''
  }
}
download.onclick = async () => {
  download.disabled = true
  try {
    const [entries, status] = await Promise.all([
      ask<LogEntry[]>({ type: 'logs' }),
      ask<Status>({ type: 'status' }),
    ])
    const exportedAt = new Date().toISOString()
    const payload = {
      schema: 1,
      exportedAt,
      version,
      chrome: navigator.userAgent.match(/Chrome\/(\d+)/)?.[1],
      settings: {
        enabled: settings.enabled,
        defaults: settings.defaults,
        appearance: settings.appearance ?? 'auto',
      },
      archive: { paired: status.paired, pending: status.pending },
      entries,
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }))
    a.download = 'askem-logs-' + exportedAt.slice(0, 19).replace(/:/g, '-') + 'Z.json'
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(a.href), 10000)
    showCount(entries.length)
    notify('已请求下载 ' + entries.length + ' 条诊断日志。')
  } catch {
    notify('导出失败，请稍后重试。', true)
  } finally {
    download.disabled = false
  }
}
function resetClear() {
  clearTimeout(confirmTimer)
  confirmTimer = 0
  clear.classList.remove('confirm')
  clear.setAttribute('aria-label', '清空日志')
  clear.replaceChildren(icon(Trash2))
}
clear.onclick = async () => {
  if (!confirmTimer) {
    clear.classList.add('confirm')
    clear.setAttribute('aria-label', '确认清空日志')
    clear.textContent = '确认清空'
    confirmTimer = window.setTimeout(resetClear, 4000)
    return
  }
  resetClear()
  try {
    await ask({ type: 'clearLogs' })
    showCount(0)
    notify('已清空本机诊断日志。')
  } catch {
    notify('清空失败，请重试。', true)
  }
}
void refresh().catch(() => {
  state.textContent = '无法连接扩展后台'
  state.className = 'error'
})
