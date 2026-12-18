import { it, expect } from 'vitest'
import { assetName, reconstruct, render } from '../worker/rebuild.mjs'
const thread = { id: 'abc', url: 'https://gemini.google.com/app/abc', provider: 'gemini' }
const base = { v: 2, at: 123, thread }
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
    version('page', 'copy', 131),
    version('network', '**answer**', 130),
    version('network', 'partial', 132, true),
    prompt,
  ])
  expect(c.messages[1].text).toBe('**answer**')
})
