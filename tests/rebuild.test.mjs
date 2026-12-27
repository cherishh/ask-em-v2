import { it, expect } from 'vitest'
import { assetName, reconstruct, render } from '../worker/rebuild.mjs'
const thread = { id: 'abc', url: 'https://gemini.google.com/app/abc', provider: 'gemini' }
const base = { v: 3, capturedAt: 123, thread }
const prompt = { ...base, role: 'user', turn: 'x', payload: { text: '<script>bad()</script>', files: [] } }
const answer = {
  ...base,
  role: 'assistant',
  source: 'page',
  turn: { key: 'x', answer: '', parts: [{ type: 'image', label: 'image-0', availability: 'reference' }] },
  capturedAt: 125,
}
const media = {
  ...base,
  role: 'assistant',
  turn: 'x',
  slot: 'image-0',
  via: 'blob',
  file: { name: '../../x.png', sha: '0'.repeat(64), size: 100, mime: 'image/png' },
  capturedAt: 124,
}
it('restores image-only turns without adjacent threads, handles missing files and escapes markup', () => {
  const convo = reconstruct([media, answer, prompt])
  expect(convo.messages[1].incomplete).toBe(false)
  expect(convo.messages[1].missing).toEqual([])
  expect(reconstruct([answer, prompt]).messages[1].missing).toHaveLength(1)
  const page = render(convo, new Map())
  expect(page).toContain('Missing file')
  expect(page).not.toContain('<script>')
  expect(assetName(media.file)).toEqual('assets/' + '0'.repeat(64) + '.png')
  expect(() => reconstruct([media, { ...answer, thread: { ...thread, id: 'other' } }])).toThrow()
})
it('restores ordered primary revisions and retains network Markdown over page controls', () => {
  const version = (source, text, capturedAt, busy = false) => ({
    ...answer,
    source,
    turn: { key: 'x', answer: text, busy, parts: [] },
    capturedAt,
  })
  const c = reconstruct([
    version('page', 'answer', 131),
    version('network', '**answer**', 130),
    version('network', 'partial', 132, true),
    prompt,
  ])
  expect(c.messages[1].text).toBe('**answer**')
})

function turn(key, previous, capturedAt, text = key) {
  return {
    ...base,
    previous,
    capturedAt,
    source: 'page',
    turn: { key, question: 'again', answer: text, parts: [], busy: false },
  }
}
it('reassembles overlapping older pages, retaining one turn per native key', () => {
  const tail = [turn('c', undefined, 1), turn('d', 'c', 2)]
  const head = [turn('a', undefined, 3), turn('b', 'a', 4)]
  expect(reconstruct([...head, ...tail]).orderUncertain).toBe(true)
  expect(reconstruct([turn('b', 'missing', 1)]).orderUncertain).toBe(true)
  const restored = reconstruct([...tail, ...head, turn('c', 'b', 5), turn('b', undefined, 6, 'edited')])
  expect(restored.orderUncertain).toBe(false)
  expect(restored.messages.filter((m) => m.role === 'assistant').map((m) => m.text)).toEqual([
    'a',
    'edited',
    'c',
    'd',
  ])
  expect(restored.messages.every((m) => !m.incomplete)).toBe(true)
  expect(reconstruct([turn('a', 'b', 1), turn('b', 'a', 2)]).orderUncertain).toBe(true)
})
it('keeps unanswered prompts, flags streams and prefers a later page edit to stale Markdown', () => {
  const pending = turn('a', undefined, 1, '')
  expect(reconstruct([pending]).messages[0].text).toBe('again')
  expect(reconstruct([pending]).messages[1].incomplete).toBe(true)
  const streaming = turn('a', undefined, 2, 'writing')
  streaming.turn.busy = true
  expect(reconstruct([pending, streaming]).messages[1].incomplete).toBe(true)
  const old = { ...turn('a', undefined, 3, '**old**'), source: 'network' }
  const final = turn('a', undefined, 4, 'new')
  expect(reconstruct([pending, streaming, old, final]).messages[1]).toMatchObject({
    text: 'new',
    incomplete: false,
  })
})
it('reports a historical upload without recoverable originals', () => {
  const row = turn('a', undefined, 1)
  row.turn.hasUploads = true
  expect(reconstruct([row]).messages[0].missingAttachments).toBe(true)
  expect(
    reconstruct([row, { ...prompt, turn: 'a', payload: { text: 'again', files: [media.file] } }]).messages[0]
      .missingAttachments,
  ).toBe(false)
})

it('fills missing historical uploads without replacing an original captured at submission', () => {
  const original = { ...prompt, payload: { text: 'original', files: [media.file] } }
  const recovered = {
    ...prompt,
    source: 'history',
    capturedAt: 130,
    payload: { text: 'copy', files: [{ ...media.file, name: 'copy.png' }] },
  }
  const missing = { ...prompt, missingAttachments: true }
  expect(reconstruct([missing, recovered]).messages[0]).toMatchObject({
    text: prompt.payload.text,
    files: [{ name: 'copy.png' }],
    missingAttachments: false,
  })
  expect(reconstruct([original, recovered]).messages[0].text).toBe('original')
  expect(reconstruct([recovered, { ...original, capturedAt: 135 }]).messages[0].text).toBe('original')
})

it('combines independent input slots and labels only the previews that remain', () => {
  const image = (slot, preview, at) => ({
    ...base,
    source: 'history',
    role: 'user',
    turn: 'x',
    slot,
    count: 2,
    capturedAt: at,
    payload: {
      text: 'hello',
      files: [{ ...media.file, name: (preview ? 'preview' : 'upload') + slot + '.png', preview }],
    },
  })
  const preview = image(0, true, 124),
    original = image(0, false, 126),
    other = image(1, false, 125)
  const partial = reconstruct([answer, preview, other])
  expect(partial.messages[0].files).toHaveLength(2)
  expect(partial.messages[0].missingAttachments).toBe(true)
  expect(render(partial, new Map([[media.file.sha, Buffer.alloc(0)]]))).toContain('Preview only')
  expect(reconstruct([answer, other]).messages[0].missingAttachments).toBe(true)
  const restored = reconstruct([answer, other, original, preview, image(0, true, 130)])
  expect(restored.messages[0].files.map((f) => f.name)).toEqual(['upload0.png', 'upload1.png'])
  expect(restored.messages[0].missingAttachments).toBe(false)
})
