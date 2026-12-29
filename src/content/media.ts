import { captureImage, generatedImages } from '../archive/images'
import { inputImages, matchInput, readInputImage } from '../archive/input-images'
import { bounded } from '../providers/bounded'
import { claudeHistory, type Download } from '../providers/outputs'
import { thumbnailId } from '../shared/thumbnail'
import { decode, fileLimit, sameThread, identify, type Thread, type Turn } from '../shared/model'
import { ask } from '../shared/protocol'
import { turnElement, unsafePage } from '../providers/dom'
import { stageFiles } from './files'
import type { Extract } from './history'

type Material = {
  file: File
  via: 'blob' | 'pixels' | 'download' | 'artifact'
  width?: number
  height?: number
}

// Never give a page-controlled URL to the extension worker. Accept only
// observed site file routes, no redirects, bounded even without Content-Length.
async function download(thread: Thread, item: Download): Promise<Material | undefined> {
  const url = new URL(item.url)
  const gpt =
    thread.provider === 'chatgpt' &&
    url.origin === 'https://chatgpt.com' &&
    url.pathname === '/backend-api/estuary/content' &&
    !!item.id &&
    url.searchParams.get('id') === item.id
  const manus =
    thread.provider === 'manus' &&
    /^https:\/\/private-[a-z0-9-]+\.manuscdn\.com$/.test(url.origin) &&
    url.pathname.includes(thread.id)
  if ((!gpt && !manus) || url.username || url.password || !(item.size > 0 && item.size <= fileLimit)) return
  const res = await fetch(url, {
    redirect: 'error',
    credentials: gpt ? 'same-origin' : 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(25000),
  })
  const reader = res.body?.getReader()
  if (!res.ok || !reader) return
  const parts: BlobPart[] = []
  let length = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.length
      if (length > item.size) return
      parts.push(value)
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
  if (length !== item.size) return
  const type = res.headers.get('content-type')?.split(';')[0] || item.mime || 'application/octet-stream'
  return { file: new File(parts, item.name, { type }), via: 'download' }
}

export function mediaCollector(changed: () => void) {
  const checked = new Map<string, number>()
  type Job = { attempts: number; next: number; version: string; name?: string }
  const expected = new Map<string, number>()
  const jobs = new Map<string, Map<string, Job>>()
  const fetching = new Set<string>()
  const downloads = new Map<string, Download>()
  let generation = 0
  function clear() {
    generation++
    checked.clear()
    jobs.clear()
    expected.clear()
    fetching.clear()
    downloads.clear()
  }
  function observe(files: Download[]) {
    for (const d of files.slice(0, 100)) {
      if (
        typeof d?.url !== 'string' ||
        d.url.length > 16384 ||
        typeof d.name !== 'string' ||
        !d.name ||
        d.name.length > 255 ||
        !Number.isSafeInteger(d.size)
      )
        continue
      downloads.set(d.id || d.url, d)
    }
    while (downloads.size > 150) downloads.delete(downloads.keys().next().value!)
  }
  function scan(destination: string, thread: Thread, turn: Turn, match?: Extract, originalSaved = false) {
    const key = turn.key
    const live = generation
    const current = () =>
      live === generation && sameThread(identify(location.href)?.thread, thread) && !unsafePage()
    const run = (
      slot: string,
      version: string,
      work: (valid: () => boolean) => Promise<string | undefined>,
    ) => {
      const slots = jobs.get(key) ?? new Map<string, Job>()
      jobs.set(key, slots)
      let job = slots.get(slot)
      if (job?.version !== version) job = undefined
      if (job && (job.next > Date.now() || job.attempts >= 4)) return
      job = { next: Infinity, attempts: (job?.attempts ?? 0) + 1, version }
      slots.set(slot, job)
      const attempt = job
      void (async () => {
        const name = await work(() => current() && slots.get(slot) === attempt)
        if (name === undefined) throw Error('unavailable')
        attempt.name = name
      })()
        .catch(() => {
          attempt.next = Date.now() + 3000 * attempt.attempts
        })
        .finally(() => {
          if (current()) changed()
        })
    }
    const submit = (slot: string, version: string, read: () => Promise<Material | undefined>) => {
      run(slot, version, async (valid) => {
        const data = await read()
        if (!data || !valid()) return
        const id = crypto.randomUUID()
        const [file] = await stageFiles(id, [data.file])
        if (!valid() || !file) return
        await ask({
          type: 'archiveMedia',
          destination,
          thread,
          turn: key,
          id,
          file,
          slot,
          via: data.via,
          width: data.width,
          height: data.height,
        })
        return file.name
      })
    }
    const { provider } = thread
    const user = turnElement.get(turn)
    if (user && !originalSaved) {
      const inputs = provider === 'chatgpt' && match?.key === key ? match.inputs : undefined
      const nodes = inputImages(provider, user).slice(0, 100)
      if (inputs?.length || nodes.length) {
        turn.hasUploads = true
        expected.set(key, Math.max(expected.get(key) ?? 0, nodes.length, inputs?.length ?? 0))
      }
      nodes.slice(0, 16).forEach((img, index) => {
        if (!img.complete || !img.naturalWidth || !img.currentSrc) return
        const info = matchInput(nodes, index, inputs)
        const src = img.currentSrc
        run('input-' + info.slot, JSON.stringify([src, info]), async (valid) => {
          const result = await readInputImage(img, info)
          if (!result || !valid()) return
          const id = crypto.randomUUID()
          const [file] = await stageFiles(id, [result.file])
          if (
            !file ||
            !valid() ||
            !user.isConnected ||
            inputImages(provider, user)[index] !== img ||
            img.currentSrc !== src ||
            (provider === 'chatgpt' && user.dataset.acceptedPromptId !== key) ||
            (provider === 'gemini' && user.parentElement?.id !== key) ||
            (provider === 'claude' && user.closest<HTMLElement>('[data-turn-key]')?.dataset.turnKey !== key)
          )
            return
          await ask({
            type: 'archiveInput',
            destination,
            thread,
            turn: key,
            id,
            file,
            text: turn.question,
            slot: info.slot,
            count: info.count,
            preview: result.preview,
          })
          return result.preview ? 'preview' : 'original'
        })
      })
    }
    if (provider === 'gemini' || provider === 'chatgpt') {
      const question = document.querySelector(
        provider === 'gemini'
          ? '#' + CSS.escape(key) + ' > user-query'
          : '[data-accepted-prompt-id="' + CSS.escape(key) + '"]',
      )
      if (question) {
        generatedImages(provider, question)
          .slice(0, 16)
          .forEach((img, index) => {
            const slot = 'image-' + index
            const existing = turn.parts.filter((p) => p.type === 'image')[index]
            if (existing && existing.type === 'image') existing.slot = slot
            else turn.parts.push({ type: 'image', label: slot, slot, availability: 'reference' })
            if (!img.complete || !img.naturalWidth) return
            const src = img.currentSrc
            submit(slot, src, async () => {
              const data = await captureImage(img)
              const sameImage = () =>
                current() && img.currentSrc === src && generatedImages(provider, question)[index] === img
              if (!sameImage()) return
              if (data.source === 'missing') {
                const id = provider === 'gemini' && img.closest('single-image') && thumbnailId(src)
                if (!id || data.reason !== 'unreadable') return
                const result = await ask<{ bytes: string; mime: string } | undefined>({
                  type: 'thumbnail',
                  destination,
                  thread,
                  id,
                })
                if (!result || !sameImage()) return
                const file = new File([decode(result.bytes)], slot + '.' + result.mime.split('/')[1], {
                  type: result.mime,
                })
                const bitmap = await createImageBitmap(file)
                const { width, height } = bitmap
                bitmap.close()
                if (!sameImage() || width !== img.naturalWidth || height !== img.naturalHeight) return
                return { file, width, height, via: 'download' }
              }
              const { width, height, source, bytes } = data
              return {
                file: new File([bytes], slot + '.' + bytes.type.split('/')[1], { type: bytes.type }),
                width,
                height,
                via: source,
              }
            })
          })
      }
      if (provider === 'chatgpt')
        for (const ref of match?.files ?? []) {
          const item = downloads.get(ref.id)
          turn.parts.push({ type: 'unknown', label: ref.name, availability: 'reference', offset: ref.offset })
          if (item?.name === ref.name) submit('file-' + ref.id, item.url, () => download(thread, item))
        }
    }
    if (provider === 'claude') {
      const capture = (row?: Extract) => {
        for (const { name, content } of row?.artifacts ?? []) {
          submit('artifact-' + name, content, async () => ({
            file: new File([content], name, { type: name.endsWith('.html') ? 'text/html' : 'text/plain' }),
            via: 'artifact',
          }))
        }
      }
      capture(match)
      const card = document.querySelector(
        '[data-turn-key="' + CSS.escape(key + '-hub-reply') + '"] [data-testid="frame-card-open"]',
      )
      if (card) {
        turn.parts.push({ type: 'unknown', label: 'Artifact', availability: 'reference' })
        // Some visits only load the compact timeline. Only fetch the current
        // chat when an eligible turn has a published card but no source.
        if (!match?.artifacts?.length && (checked.get(key) ?? 0) < Date.now()) {
          checked.set(key, Infinity)
          fetching.add(key)
          void readPublished(thread, key)
            .then((row) => {
              if (!current()) return
              if (row?.artifacts?.length) capture(row)
              else checked.set(key, Date.now() + 120000)
            })
            .catch(() => {
              if (current()) checked.set(key, Date.now() + 120000)
            })
            .finally(() => {
              if (current()) {
                fetching.delete(key)
                changed()
              }
            })
        }
      }
    }
    if (provider === 'manus') {
      const blocks = Array.from(document.querySelectorAll<HTMLElement>('[data-turn-id]'))
      const block = blocks.find(
        (b) =>
          b.querySelector('[data-chat-question-bubble=true]')?.closest<HTMLElement>('[data-event-id]')
            ?.dataset.eventId === key,
      )
      if (!block) return
      const cards = blocks.flatMap((b) =>
        Array.from(b.querySelectorAll<HTMLElement>('[data-event-id] div.truncate')).filter(
          (n) => !n.closest('[data-chat-question-bubble]') && !n.children.length,
        ),
      )
      for (const card of cards) {
        const name = card.textContent?.trim()
        if (!name || name.length > 255 || !block.contains(card) || !/[.][a-z0-9]{1,10}$/i.test(name)) continue
        turn.parts.push({ type: 'unknown', label: name, availability: 'reference' })
        if (cards.filter((n) => n.textContent?.trim() === name).length !== 1) continue
        const matches = [...downloads.values()].filter((item) => item.name === name)
        const item = matches[0]
        if (item && matches.length === 1) submit('file-' + name, item.url, () => download(thread, item))
      }
    }
  }
  function status(key: string, references: string[]) {
    const slots = jobs.get(key)
    const available = new Set<string>()
    let reading = fetching.has(key),
      previews = 0,
      originals = 0
    for (const [slot, job] of slots ?? []) {
      if (job.name !== undefined) {
        if (slot.startsWith('input-')) {
          if (job.name === 'preview') previews++
          else originals++
          continue
        }
        available.add(slot)
        available.add(job.name)
        if (slot.startsWith('artifact-')) available.add('Artifact')
      } else if (job.next === Infinity) reading = true
    }
    const media = references.filter((ref) => !available.has(ref)).length
    return {
      reading,
      media,
      captured: available.size > 0,
      previews,
      recovered: !!originals && originals === expected.get(key) && !previews,
    }
  }
  return {
    clear,
    scan,
    observe,
    status,
    recheck: () => {
      for (const slots of jobs.values())
        for (const job of slots.values())
          if (job.name !== undefined || job.next !== Infinity) job.version = ''
      for (const key of checked.keys()) if (!fetching.has(key)) checked.delete(key)
    },
  }
}

async function readPublished(thread: Thread, key: string) {
  if (location.origin !== 'https://claude.ai' || !sameThread(identify(location.href)?.thread, thread)) return
  const roots = new Set<string>()
  for (const entry of performance.getEntriesByType('resource')) {
    if (!entry.name.startsWith(location.origin + '/api/organizations/')) continue
    const root = new URL(entry.name).pathname.match(/^\/api\/organizations\/[a-f0-9-]{36}\//i)?.[0]
    if (root) roots.add(root)
  }
  if (roots.size !== 1) return
  const path = [...roots][0] + 'chat_conversations/' + encodeURIComponent(thread.id)
  const res = await fetch(path + '?tree=True&rendering_mode=messages&render_all_tools=true', {
    redirect: 'error',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok || !res.body) return
  const raw = await bounded(res.body.getReader(), false)
  if (!raw) return
  const rows = claudeHistory(JSON.parse(new TextDecoder().decode(raw)), thread.id).filter(
    (row) => row.key === key,
  )
  if (rows.length === 1) return rows[0]
}
