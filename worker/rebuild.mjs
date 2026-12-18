// Pure reconstruction. No browser, account, local extension DB, or sync state.
import assert from 'node:assert/strict'

const byTime = (a, b) => (a.capturedAt ?? a.at ?? 0) - (b.capturedAt ?? b.at ?? 0)
function chooseAnswer(versions) {
  const settled = versions.filter((x) => !x.turn.busy && x.turn.answer.trim())
  const answers = settled.length ? settled : versions.filter((x) => x.turn.answer.trim())
  // A page snapshot may follow the richer Markdown of the same answer.
  // Keep every revision in the export, including later edits and partial streams.
  return answers.filter((x) => x.source === 'network').at(-1) ?? answers.at(-1) ?? versions.at(-1)
}
export function reconstruct(records) {
  const thread = records[0]?.thread
  assert.ok(thread?.id, 'Empty conversation')
  const turns = new Map()
  for (const r of [...records].sort(byTime)) {
    assert.ok(
      r.v === 2 &&
        r.thread.provider === thread.provider &&
        r.thread.id === thread.id &&
        r.thread.url === thread.url,
      'Mixed conversation',
    )
    const key = typeof r.turn === 'string' ? r.turn : r.turn.key
    assert.ok(typeof key === 'string' && key.length)
    if (!turns.has(key)) turns.set(key, { key, at: r.at ?? r.capturedAt, versions: [], media: [] })
    const entry = turns.get(key)
    if (r.role === 'user') entry.prompt = r
    else if (r.file) entry.media.push(r)
    else entry.versions.push(r)
  }
  const messages = []
  for (const { key, at, prompt, versions, media } of [...turns.values()].sort((a, b) => a.at - b.at)) {
    const cleaned =
      thread.provider === 'gemini'
        ? versions.map((v) => {
            let answer = v.turn.answer
              .replace(/https?:\/\/googleusercontent\.com\/image_generation_content\/[^\s)]+/g, '')
              .trim()
            if (v.turn.parts.some((p) => p.type === 'image') && answer === 'Edit') answer = ''
            return { ...v, turn: { ...v.turn, answer } }
          })
        : versions
    const answer = chooseAnswer(cleaned)
    const files = new Map()
    for (const item of media) {
      const last = files.get(item.slot)
      if (
        item.via === 'pixels' &&
        last?.via === 'blob' &&
        last.width >= item.width &&
        last.height >= item.height
      )
        continue
      files.set(item.slot, item)
    }
    const parts = answer?.turn.parts ?? []
    const offset = (o) => parts.find((p) => p.label === o.file.name)?.offset ?? Infinity
    const outputs = Array.from(files.values()).sort(
      (a, b) => offset(a) - offset(b) || a.slot.localeCompare(b.slot, 'en', { numeric: true }),
    )
    const missing = parts.filter(
      (p) =>
        p.availability === 'reference' &&
        p.type !== 'link' &&
        !outputs.some(
          (o) =>
            o.file.name === p.label ||
            (o.via === 'artifact' && p.label === 'Artifact') ||
            o.slot === (p.slot ?? p.label) ||
            (p.type === 'image' &&
              !p.slot &&
              o.file.mime.startsWith('image/') &&
              !/^image-\d+$/.test(p.label)),
        ),
    )
    messages.push({
      key,
      at,
      role: 'user',
      text: prompt?.payload.text ?? answer?.turn.question ?? '',
      files: prompt?.payload.files ?? [],
      missingAttachments: prompt?.missingAttachments,
    })
    messages.push({
      key,
      at,
      role: 'assistant',
      text: answer?.turn.answer ?? '',
      source: answer?.source,
      capturedAt: answer?.capturedAt,
      parts,
      files: outputs.map((o) => ({ ...o.file, via: o.via, width: o.width, height: o.height, slot: o.slot })),
      missing,
      incomplete: (!answer?.turn.answer.trim() && !outputs.length) || !!answer?.turn.busy,
    })
  }
  return { v: 2, thread, messages }
}
const escape = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const safeExt = /\.(png|webp|jpg|jpeg|avif|gif|pdf|csv|mp3|wav|ogg|mp4|webm|txt|md|json)$/i
export function assetName(file) {
  assert.match(file.sha, /^[a-f0-9]{64}$/)
  return 'assets/' + file.sha + (safeExt.exec(file.name)?.[0].toLowerCase() ?? '.txt')
}
export function render(conversation, assets) {
  function media(f) {
    const path = assetName(f),
      name = escape(f.name)
    const bytes = assets.get(f.sha)
    if (!bytes) return '<p class="warn">Missing file · ' + name + '</p>'
    const link =
      '<a download href="' +
      path +
      '">' +
      name +
      ' ↓</a> <small>' +
      f.size.toLocaleString('en') +
      ' B ' +
      escape(f.via ?? '') +
      '</small>'
    let preview = ''
    if (/\.(?:png|webp|jpeg|jpg|avif|gif)$/.test(path))
      preview = '<img src="' + path + '" alt="' + name + '">'
    if (/\.(?:mp3|wav|ogg)$/.test(path)) preview = '<audio controls src="' + path + '"></audio>'
    if (/\.(?:mp4|webm)$/.test(path)) preview = '<video controls src="' + path + '"></video>'
    if (f.via === 'artifact' || /\.(?:csv|md|json|txt)$/.test(f.name)) {
      const source = escape(bytes.subarray(0, 500000).toString('utf8'))
      preview =
        f.via === 'artifact'
          ? '<details><summary>Source</summary><pre>' + source + '</pre></details>'
          : '<pre>' + source + '</pre>'
    }
    return '<figure>' + preview + link + '</figure>'
  }
  const content = conversation.messages
    .map(
      (m) =>
        '<article><b>' +
        escape(m.role === 'user' ? 'You' : conversation.thread.provider) +
        '</b> <small>' +
        escape(new Date(m.at).toISOString()) +
        '</small><pre>' +
        escape(
          m.text.replace(/\[([^\]]+)\]\(sandbox:[^)]+\)/g, (raw, label) =>
            m.files.some((f) => f.name === label) ? label : raw,
          ),
        ) +
        '</pre>' +
        m.files.map(media).join('') +
        (m.missing ?? [])
          .map((p) => '<p class="warn">Reference only · ' + escape(p.label || p.type) + '</p>')
          .join('') +
        (m.incomplete || m.missingAttachments ? '<p class="warn">Incomplete</p>' : '') +
        '</article>',
    )
    .join('')
  return (
    "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src 'self' file:; media-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>ask'em · " +
    escape(conversation.thread.provider) +
    "</title><style>body{margin:4vh auto;max-width:760px;padding:20px;background:#faf9f6;color:#25272a;font:16px/1.6 system-ui}header{font:28px Georgia;letter-spacing:-1px}article{border-top:1px solid #dad9d4;margin-top:24px;padding-top:24px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:15px/1.7 ui-monospace,monospace}img,video,audio{display:block;max-width:100%;max-height:70vh;border-radius:12px;margin-bottom:10px}figure{margin:20px 0}small{color:#707171;margin-left:10px}a,summary{color:#295e85;cursor:pointer}.warn{color:#ad6114}</style><header>ask'em · " +
    escape(conversation.thread.provider) +
    '</header>' +
    content
  )
}
