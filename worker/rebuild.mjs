// Pure reconstruction. No browser, account, local extension DB, or sync state.
import assert from 'node:assert/strict'

function chooseAnswer(versions) {
  const settled = versions.filter((x) => !x.turn.busy && (x.turn.answer.trim() || x.turn.parts.length))
  const candidates = settled.length ? settled : versions
  const page = candidates.filter((x) => x.source === 'page').at(-1)
  const rich = candidates.filter((x) => x.source === 'network' && x.turn.answer.trim()).at(-1)
  if (!page?.turn.answer.trim()) return rich ?? page ?? candidates.at(-1)
  // A historical network answer must not hide a later page edit.
  const plain = (s) => s.replace(/[^\p{L}\p{N}]/gu, '')
  return rich && plain(rich.turn.answer).includes(plain(page.turn.answer)) ? rich : page
}

// Older turns may first appear after newer ones. Use observed order, not
// upload time. If fragments never overlap, report the ambiguity on export.
function orderTurns(turns) {
  const remaining = new Map(turns)
  const ordered = []
  let uncertain = false
  for (const row of remaining.values()) {
    if (row.previous && !remaining.has(row.previous)) uncertain = true
  }
  while (remaining.size) {
    const ready = [...remaining.values()].filter((row) => !remaining.has(row.previous))
    if (ready.length !== 1) uncertain = true
    const next = ready[0] ?? remaining.values().next().value
    ordered.push(next)
    remaining.delete(next.key)
  }
  return { ordered, uncertain }
}

export function reconstruct(records) {
  const thread = records[0]?.thread
  assert.ok(thread?.id, 'Empty conversation')
  const turns = new Map()
  for (const r of [...records].sort((a, b) => a.capturedAt - b.capturedAt)) {
    assert.ok(
      r.v === 3 &&
        r.thread.provider === thread.provider &&
        r.thread.id === thread.id &&
        r.thread.url === thread.url,
      'Mixed conversation',
    )
    const key = typeof r.turn === 'string' ? r.turn : r.turn.key
    assert.ok(typeof key === 'string' && key.length)
    if (!turns.has(key)) turns.set(key, { key, at: r.capturedAt, versions: [], media: [] })
    const entry = turns.get(key)
    if (r.previous) entry.previous = r.previous
    if (r.role === 'user' && r.source === 'history') {
      entry.inputs ??= new Map()
      entry.expected = Math.max(entry.expected ?? 0, r.count ?? r.payload.files.length)
      entry.inputText = r.payload.text
      for (const [index, file] of r.payload.files.entries()) {
        const slot = r.slot ?? index
        const saved = entry.inputs.get(slot)
        if (!saved || saved.preview || !file.preview) entry.inputs.set(slot, file)
      }
    } else if (r.role === 'user') {
      if (!entry.prompt?.payload.files.length || r.payload.files.length) entry.prompt = r
    } else if (r.file) entry.media.push(r)
    else entry.versions.push(r)
  }
  const messages = []
  const { ordered, uncertain } = orderTurns(turns)
  for (const { key, at, prompt, versions, media, inputs, expected, inputText } of ordered) {
    // Prefer a complete native submission. Otherwise combine independent
    // recoveries by position, letting a full file supersede its preview.
    const recovered = [...(inputs ?? [])].sort(([a], [b]) => a - b).map(([, file]) => file)
    const uploads = prompt?.payload.files.length ? prompt.payload.files : recovered
    const incompleteInputs =
      !prompt?.payload.files.length && (uploads.some((f) => f.preview) || uploads.length < (expected ?? 0))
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
    const question = cleaned.filter((v) => v.turn.question?.trim()).at(-1)?.turn.question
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
            o.slot === (p.slot ?? p.label),
        ),
    )
    messages.push({
      key,
      at,
      role: 'user',
      text: prompt?.payload.text ?? question ?? inputText ?? '',
      incomplete: !uploads.length && !prompt?.payload.text && !question && !inputText,
      files: uploads,
      missingAttachments:
        incompleteInputs ||
        (!uploads.length && (!!prompt?.missingAttachments || versions.some((v) => v.turn.hasUploads))),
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
      incomplete:
        !answer ||
        (!answer.turn.answer.trim() && !outputs.length) ||
        !!answer.turn.busy ||
        missing.length > 0,
    })
  }
  return { v: 3, thread, messages, orderUncertain: uncertain }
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
    const notice = f.preview
      ? '<p class="warn">Preview only · The original may be higher resolution.</p>'
      : ''
    return '<figure>' + notice + preview + link + '</figure>'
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
    (conversation.orderUncertain ? '<p class="warn">Some turns could not be ordered reliably.</p>' : '') +
    content
  )
}
