import { issueText, locale, setLanguage, t, type Key } from '../../i18n'
import { thumbnailPermission } from '../../shared/thumbnail'
import { archiveOrigin, permission, validToken } from '../../shared/endpoint'
import { ask, type Status, type ArchiveStatus } from '../../shared/protocol'
import { paletteFor } from '../../shared/palette'
import { followTheme } from '../../ui/appearance'
import { Cloud, ArrowUpRight, FileUp } from 'lucide'
import { icon } from '../../ui/controls'

type Connection = ArchiveStatus & { origin?: string }
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const form = get<HTMLFormElement>('connect')
const file = get<HTMLInputElement>('config')
const endpoint = get<HTMLInputElement>('endpoint')
const token = get<HTMLInputElement>('token')
const error = get('error')
const thumbnail = get<HTMLInputElement>('thumbnail')
const theme = followTheme(document.documentElement)
let current: Connection
let busy = false
document.querySelector('h1')!.before(icon(Cloud))
file.before(icon(FileUp))
function pending(value: boolean) {
  busy = value
  for (const control of document.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button,input'))
    control.disabled = value
}
async function refresh() {
  const [s, settings, style] = await Promise.all([
    ask<Connection>({ type: 'archiveSettings' }),
    ask<Status>({ type: 'status' }),
    chrome.storage.local.get('popupTheme'),
  ])
  current = s
  setLanguage(settings.settings.language)
  theme.set(settings.settings.appearance ?? 'auto')
  const root = document.documentElement
  root.lang = locale
  root.dataset.palette = paletteFor(style.popupTheme)
  document.title = t('archive') + " · ask'em"
  for (const node of document.querySelectorAll<HTMLElement>('[data-text]')) {
    node.textContent = t(node.dataset.text as Key)
    if (node.matches('a')) node.append(icon(ArrowUpRight))
  }
  form.hidden = s.paired
  get('connected').hidden = !s.paired
  get('server').textContent = s.origin ?? ''
  get('badge').textContent = t(s.paired ? 'paired' : 'archiveOff')
  get('badge').classList.toggle('online', s.paired)
  get('queue').textContent = [
    s.pending ? t('pending', s.pending) : t('queueEmpty'),
    s.failure && issueText(s.failure),
    s.failure === 'HTTP 404' && t('archiveUpgrade'),
  ]
    .filter(Boolean)
    .join(' · ')
  get('enable').hidden = s.automatic
  get('thumbnails').hidden = !s.automatic
  thumbnail.checked = await chrome.permissions.contains(thumbnailPermission)
  get('retry').hidden = !s.pending
  document.querySelector('main')!.hidden = false
}
file.onchange = async () => {
  error.textContent = ''
  const input = file.files?.[0]
  if (!input) return
  try {
    if (input.size > 4096) throw Error()
    const data = JSON.parse(await input.text())
    if (
      typeof data.origin !== 'string' ||
      !validToken(data.token) ||
      data.role === 'read' ||
      input.name === 'reader.private.json'
    )
      throw Error()
    endpoint.value = archiveOrigin(data.origin)
    token.value = data.token
  } catch {
    endpoint.value = token.value = ''
    error.textContent = t('writerError')
  }
  file.value = ''
}
form.onsubmit = async (e) => {
  e.preventDefault()
  if (busy) return
  error.textContent = ''
  let origin: string
  try {
    origin = archiveOrigin(endpoint.value)
  } catch {
    error.textContent = t('endpointError')
    return
  }
  const value = token.value.trim()
  if (!validToken(value)) {
    error.textContent = t('writerError')
    return
  }
  endpoint.value = origin
  pending(true)
  try {
    const granted = await chrome.permissions.request(permission(origin))
    if (!granted) {
      error.textContent = t('permissionError')
      return
    }
    await ask({ type: 'pair', origin, token: value })
    form.reset()
    await refresh()
  } catch {
    error.textContent = t('connectionError')
    const state = await ask<Connection>({ type: 'archiveSettings' })
    if (state.origin !== origin && !chrome.runtime.getManifest().host_permissions?.includes(origin + '/*'))
      await chrome.permissions.remove(permission(origin)).catch(() => {})
    if (state.paired) await refresh()
  } finally {
    pending(false)
  }
}
thumbnail.onchange = async () => {
  error.textContent = ''
  pending(true)
  try {
    if (thumbnail.checked) await chrome.permissions.request(thumbnailPermission)
    else await chrome.permissions.remove(thumbnailPermission)
  } catch {
    error.textContent = t('permissionError')
  } finally {
    pending(false)
    await refresh()
  }
}
get('enable').onclick = async () => {
  if (!current.destination || busy) return
  pending(true)
  error.textContent = ''
  try {
    await ask({ type: 'enableArchive', id: current.destination })
  } catch {
    error.textContent = t('archiveUpgrade')
  } finally {
    pending(false)
    await refresh()
  }
}
get('disconnect').onclick = async () => {
  if (!current.destination || busy) return
  const discard = !!current.pending
  if (!confirm(discard ? t('discard', current.pending) : t('disconnectHint'))) return
  pending(true)
  error.textContent = ''
  try {
    await ask({ type: 'disconnect', id: current.destination, discard })
  } catch {
    error.textContent = t('saveError')
  } finally {
    pending(false)
    await refresh()
  }
}
get('retry').onclick = async () => {
  pending(true)
  try {
    await ask({ type: 'flush' })
  } finally {
    pending(false)
    await refresh()
  }
}
window.addEventListener('focus', () => {
  if (!busy) void refresh()
})
void refresh()
