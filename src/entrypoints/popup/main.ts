import { issueText, locale, onLanguageChange, setLanguage, t, type Key } from '../../i18n'
import { languages, type Language } from '../../i18n/locale'
import { Globe, Download, Monitor, Moon, Sun, Trash2 } from 'lucide'
import { ask, type Status } from '../../shared/protocol'
import { orderedProviders, type Appearance, type Settings } from '../../shared/model'
import { logLimit, type LogEntry } from '../../shared/log'
import { followTheme } from '../../ui/appearance'
import { icon, providerGroup } from '../../ui/controls'
import { enableReordering } from './reorder'
import { setupPosition } from './position'
import { setupRecent } from './recent'
import { setupThemes } from './themes'

const get = (id: string) => document.getElementById(id)!
const language = get('language') as HTMLSelectElement
language.before(icon(Globe))
for (const [code, label] of Object.entries(languages)) {
  const option = new Option(label, code)
  option.lang = code
  language.add(option)
}
language.onchange = () => void save({ ...settings, language: language.value as Language })
function translatePopup() {
  document.documentElement.lang = locale
  for (const node of document.querySelectorAll<HTMLElement>('[data-label],[data-tip],[data-text]')) {
    const { label, tip, text } = node.dataset
    if (label) node.setAttribute('aria-label', t(label as Key))
    if (tip) node.title = t(tip as Key)
    if (text) node.textContent = t(text as Key)
  }
}
translatePopup()
onLanguageChange(translatePopup)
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
const archiveButton = get('state')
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
void setupThemes(() => notify(t('themeError'), true))
void setupPosition(() => notify(t('positionError'), true))
const orderRecent = setupRecent((message) => notify(message, true))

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
  get('count').textContent = n === undefined ? t('unavailable') : t('logCount', n)
  get('count').title = t('logLimit', logLimit)
  download.disabled = n === undefined
  clear.disabled = !n
}
function draw() {
  const focus = document.activeElement?.getAttribute('aria-label')
  setLanguage(settings.language)
  language.disabled = false
  language.value = settings.language ?? 'auto'
  get('language-picker').title = t('language') + ' · ' + (language.selectedOptions[0]?.text ?? t('browser'))
  toggle.disabled = false
  get('enabled').textContent = settings.enabled ? t('enabled') : t('paused')
  toggle.setAttribute('aria-checked', String(settings.enabled))
  // Keep the glass overlay and its motion intact when the selection changes.
  const choices = get('choices')
  choices.querySelector('.toggle-group')?.remove()
  const order = orderedProviders(settings.providerOrder)
  const group = providerGroup(
    order,
    settings.defaults,
    (defaults) => void save({ ...settings, defaults }),
    t('defaultSites'),
  )
  enableReordering(group, order, (providerOrder) => void save({ ...settings, providerOrder }))
  choices.append(group)
  orderRecent(order)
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
  state.className = failure ? 'error' : paired ? 'paired' : 'off'
  state.textContent = [
    paired ? (s.automatic ? t('paired') : t('enableArchive')) : t('archiveOff'),
    pending ? t('pending', pending) : '',
    failure && issueText(failure),
  ]
    .filter(Boolean)
    .join(' · ')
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
  const changedLanguage = prefs.language !== settings.language
  settings = prefs
  draw()
  try {
    await ask({ type: 'settings', settings: prefs })
    if (changedLanguage) {
      resetClear()
      feedback.textContent = ''
      cloud(await ask<Status>({ type: 'status' }))
    }
  } catch {
    notify(t('saveError'), true)
    await refresh()
  }
}
toggle.onclick = () => void save({ ...settings, enabled: !settings.enabled })
flush.onclick = async () => {
  flush.disabled = true
  state.textContent = t('retrying')
  try {
    await ask({ type: 'flush' })
    await refresh()
  } catch {
    state.textContent = t('retryError')
    state.className = 'error'
  } finally {
    flush.disabled = false
  }
}
window.addEventListener('focus', () => {
  if (settings) void refresh()
})
archiveButton.onclick = () => void chrome.tabs.create({ url: chrome.runtime.getURL('/archive.html') })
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
    notify(t('downloaded', entries.length))
  } catch {
    notify(t('exportError'), true)
  } finally {
    download.disabled = false
  }
}
function resetClear() {
  clearTimeout(confirmTimer)
  confirmTimer = 0
  clear.classList.remove('confirm')
  clear.setAttribute('aria-label', t('clearLogs'))
  clear.replaceChildren(icon(Trash2))
}
clear.onclick = async () => {
  if (!confirmTimer) {
    clear.classList.add('confirm')
    clear.setAttribute('aria-label', t('confirmLogs'))
    clear.textContent = t('confirm')
    confirmTimer = window.setTimeout(resetClear, 4000)
    return
  }
  resetClear()
  try {
    await ask({ type: 'clearLogs' })
    showCount(0)
    notify(t('cleared'))
  } catch {
    notify(t('clearError'), true)
  }
}
void refresh().catch(() => {
  state.textContent = t('offline')
  state.className = 'error'
})
