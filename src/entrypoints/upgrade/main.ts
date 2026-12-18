import { resolveLocale } from '../../i18n/locale'
import type { Settings } from '../../shared/model'
import { paletteFor } from '../../shared/palette'
import { followTheme } from '../../ui/appearance'
import { notes } from './notes'

async function render() {
  const saved = await chrome.storage.local.get(['settings', 'popupTheme']).catch(() => undefined)
  const prefs = saved?.settings as Settings | undefined
  const root = document.documentElement
  const language = resolveLocale(prefs?.language, chrome.i18n.getUILanguage())
  root.lang = language
  root.dataset.palette = paletteFor(saved?.popupTheme)
  followTheme(root).set(prefs?.appearance ?? 'auto')

  const note = notes[language]
  document.title = note.title
  document.querySelector('h1')!.textContent = note.title
  const footer = document.querySelector('footer')!
  for (const text of note.paragraphs) {
    const paragraph = document.createElement('p')
    paragraph.textContent = text
    footer.before(paragraph)
  }
  const close = document.querySelector('button')!
  close.textContent = note.close
  close.onclick = () => window.close()
  document.querySelector('main')!.hidden = false
}

void render()
