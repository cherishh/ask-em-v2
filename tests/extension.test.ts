import { it, expect, describe } from 'vitest'
import { gzipSync, strToU8 } from 'fflate'
import {
  availableTargets,
  identify,
  isChatGPTTransition,
  type Group,
  sameThread,
  decode,
  encode,
  chunkSize,
  type Turn,
} from '../src/shared/model'
import { accountPath, newTurn } from '../src/content/evidence'
import { resolveFiles, resolveSourceFiles } from '../src/content/files'
import { orderedTurns } from '../src/content/history'
import { claudeFrame, matchClaude, geminiHistory, gptHistory } from '../src/providers/history'

function row(key: string, question = 'test'): Turn {
  return { key, question, answer: 'ok', parts: [], busy: false }
}

describe('broadcast destinations', () => {
  const source = identify('https://gemini.google.com/app/source')!.thread!
  const peer = identify('https://chatgpt.com/c/linked')!.thread!
  const group: Group = {
    id: 'g',
    last: ['gemini', 'chatgpt', 'claude'],
    members: {
      gemini: { group: 'g', thread: source, first: '1' },
      chatgpt: { group: 'g', thread: peer, first: '2' },
    },
  }
  it('offers all other providers on the first turn only', () => {
    expect(availableTargets('gemini')).toEqual(['chatgpt', 'claude', 'deepseek', 'manus'])
    expect(availableTargets('gemini', source)).toEqual([])
  })
  it('requires a matching membership in either direction, even for previous recipients', () => {
    expect(availableTargets('gemini', source, group)).toEqual(['chatgpt'])
    expect(availableTargets('chatgpt', peer, group)).toEqual(['gemini'])
    const other = identify('https://gemini.google.com/app/other')!.thread!
    expect(availableTargets('gemini', other, group)).toEqual([])
  })
})

describe('native submit evidence', () => {
  it('waits only on ChatGPT local IDs and never resolves them as threads', () => {
    const local = 'https://chatgpt.com/c/local-chatgpt%3A1234-abcd'
    for (const url of [local, local.replace('%3A', ':')]) {
      expect(isChatGPTTransition(url)).toBe(true)
      expect(identify(url)).toBeUndefined()
    }
    for (const url of [
      local + '?temporary-chat=true',
      local + '?incognito',
      local + '#preview',
      local + '/other',
      local.replace('chatgpt.com', 'claude.ai'),
      local.replace('local-chatgpt', 'unrelated'),
      local.replace('%3A', '%2F'),
      'https://chatgpt.com/c/real-id',
    ])
      expect(isChatGPTTransition(url)).toBe(false)
  })
  it('ignores other sites, workspaces, previews and temporary pages', () => {
    for (const url of [
      'https://chatgpt.com.evil.test/c/test',
      'https://chatgpt.com/?temporary-chat=true',
      'https://claude.ai/project/abc',
      'https://gemini.google.com/share/id',
      'https://chat.deepseek.com/share/xyz',
      'https://chat.deepseek.com.evil.test/a/chat/s/abc',
      'https://manus.im/app/settings',
      'https://manus.im/share/9k32ihb627aJk1V31Wugak',
    ]) {
      expect(identify(url)).toBeUndefined()
    }
    expect(identify('https://claude.ai/new')?.thread).toBeUndefined()
    expect(identify('https://chatgpt.com/c/123')?.thread?.id).toBe('123')
  })
  it('identifies native DeepSeek and Manus conversations and removes query data', () => {
    for (const [provider, home, chat] of [
      [
        'deepseek',
        'https://chat.deepseek.com/',
        'https://chat.deepseek.com/a/chat/s/64d1523b-f1fe-482a-801d-d29b19344622',
      ],
      ['manus', 'https://manus.im/app', 'https://manus.im/app/9k32ihb627aJk1V31Wugak'],
    ] as const) {
      expect(identify(home)).toEqual({ provider, url: home })
      expect(identify(chat + '?source=web')?.thread).toEqual({
        provider,
        id: chat.split('/').at(-1),
        url: chat,
      })
    }
  })
  it('keeps Google account slots separate', () => {
    const thread = (n: number) => identify('https://gemini.google.com/u/' + n + '/app/123')?.thread
    expect(sameThread(thread(0), thread(0))).toBe(true)
    expect(sameThread(thread(0), thread(1))).toBe(false)
    expect(accountPath('https://gemini.google.com/u/0/app')).toBe(accountPath(thread(0)!.url))
    expect(accountPath('https://gemini.google.com/app')).not.toBe(accountPath(thread(1)!.url))
  })
  it('requires one new, matching turn', () => {
    const baseline = new Set(['a'])
    expect(newTurn([row('a')], baseline, 'test', 0)).toBeUndefined()
    expect(newTurn([row('b', 'different')], baseline, 'test', 0)).toBeUndefined()
    expect(newTurn([row('b'), row('c')], baseline, 'test', 0)).toBeUndefined()
    expect(newTurn([row('a'), row('b', 'You said: test')], baseline, 'test', 0)?.key).toBe('b')
    expect(newTurn([row('b', 'You saidtest')], baseline, 'test', 0)).toBeUndefined()
    expect(newTurn([row('b', 'book a hotel')], baseline, 'ok', 1)).toBeUndefined()
    expect(
      newTurn([{ ...row('b', 'unrelated question'), hasUploads: true }], baseline, '', 1),
    ).toBeUndefined()
    expect(newTurn([row('b', 'old question')], baseline, '', 1)).toBeUndefined()
    expect(newTurn([{ ...row('b', ''), hasUploads: true }], baseline, '', 1)?.key).toBe('b')
    expect(newTurn([row('b'), row('a')], baseline, 'test', 0)).toBeUndefined()
    expect(newTurn([row('b', 'test.pdf\nPDF\ntest')], baseline, 'test', 1, ['test.pdf'])?.key).toBe('b')
  })
  it('merges overlapping windows by native turn key, including repeated prompts', () => {
    const prior = new Map<string, string>()
    const frame = (...ids: string[]) =>
      orderedTurns(
        ids.map((id) => row(id)),
        prior,
      ).map(({ turn, previous }) => [turn.key, previous])
    expect(frame('b', 'c', 'c')).toEqual([
      ['b', undefined],
      ['c', 'b'],
    ])
    expect(frame('a', 'b')).toEqual([
      ['a', undefined],
      ['b', 'a'],
    ])
    expect(frame('b', 'c')).toEqual([
      ['b', 'a'],
      ['c', 'b'],
    ])
  })
})

describe('original attachment handling', () => {
  const pdf = { name: 'invoice.pdf', mime: 'application/pdf' },
    img = { name: 'sample.png', mime: 'image/png' }
  it('matches visible order after removal', () => {
    expect(resolveFiles([img, pdf], ['Remove invoice.pdf'])).toEqual([pdf])
    expect(resolveFiles([img, pdf], ['PDF\ninvoice', ''])).toEqual([pdf, img])
    const chart = { ...img, name: 'invoice.png' }
    expect(resolveFiles([chart, pdf], ['PDF\ninvoice', ''], true)).toEqual([pdf, chart])
  })
  it('matches a renamed Claude paste to the original bytes even when another screenshot was removed', async () => {
    const a = new File(['one'], 'image.png', { type: 'image/png' })
    const b = new File(['two'], 'image.png', { type: 'image/png' })
    const doc = new File(['PDF'], 'notes.pdf', { type: 'application/pdf' })
    const labels = ['Remove notes.pdf', 'Remove 1797428855744_image.png \ue10f']
    const selected = await resolveSourceFiles([a, doc, b], labels, (i) =>
      i === 1 ? Promise.resolve(new Blob(['two'], { type: 'image/png' })) : undefined,
    )
    expect(selected[0]).toBe(doc)
    expect(selected[1]).toBe(b)
  })
  it('never forwards preview bytes or guesses when the image cannot be verified', async () => {
    const original = new File(['one'], 'image.png', { type: 'image/png' })
    const label = ['Remove 1797428855744_image.png']
    const matching = () => Promise.resolve(new Blob(['one'], { type: 'image/png' }))
    await expect(
      resolveSourceFiles([original], label, () => Promise.resolve(new Blob(['two'], { type: 'image/png' }))),
    ).rejects.toThrow()
    await expect(resolveSourceFiles([], label, matching)).rejects.toThrow()
    await expect(
      resolveSourceFiles([original], label, () => Promise.reject(Error('revoked'))),
    ).rejects.toThrow()
    await expect(resolveSourceFiles([original, original], label, matching)).rejects.toThrow()
    await expect(resolveSourceFiles([original], label)).rejects.toThrow()
  })
  it('refuses ambiguous replacement and partial sets', () => {
    expect(() => resolveFiles([pdf], ['Remove private-invoice.pdf'])).toThrow()
    expect(() => resolveFiles([pdf, { ...pdf }], ['Remove invoice.pdf'])).toThrow()
    expect(() => resolveFiles([img], ['Remove sample.png', 'invoice.pdf'])).toThrow()
    expect(() => resolveFiles([img, { ...img, name: 'other.png' }], ['', ''])).toThrow()
  })
  it('permits auto-suffixed previews only for controlled uploads', () => {
    expect(resolveFiles([img, pdf], ['Remove sample(1).webp', 'Remove invoice(1).pdf'], true)).toEqual([
      img,
      pdf,
    ])
    expect(() => resolveFiles([pdf], ['Remove invoice(1).pdf'])).toThrow()
  })
  it('round trips a full chunk over the JSON messaging boundary', () => {
    const data = Uint8Array.from({ length: chunkSize }, (_, i) => i % 256)
    expect(Buffer.from(decode(encode(data))).equals(data)).toBe(true)
  })
})

describe('provider history contracts', () => {
  it('keeps ChatGPT final answers, excludes tools and temporary threads', () => {
    const msg = (role: string, text: string, channel: string) => ({
      author: { role },
      content: { content_type: 'text', parts: [text] },
      id: 'x',
      channel,
    })
    const root = {
      conversation_id: 'id',
      messages: [
        msg('user', 'Q', 'final'),
        msg('assistant', 'public', 'final'),
        msg('assistant', 'hidden', 'analysis'),
        { ...msg('assistant', 'tool', 'final'), recipient: 'python' },
      ],
    }
    expect(gptHistory(root, 'id')).toEqual([{ key: 'x', question: 'Q', answer: 'public' }])
    expect(gptHistory({ ...root, is_temporary_chat: true }, 'id')).toEqual([])
    expect(gptHistory(root, 'different')).toEqual([])
  })
  it('unwraps Gemini batch responses without forwarding envelope metadata', () => {
    const turn = [['c_123', 'r_abc'], null, [['Question']], [[[null, ['Answer']]]]]
    const raw = ")]}'\n\n" + JSON.stringify([['wrb.fr', 'rpc', JSON.stringify([[turn]])]])
    expect(geminiHistory(raw, '123')).toEqual([{ question: 'Question', answer: 'Answer', key: 'abc' }])
    expect(geminiHistory(raw, '456')).toEqual([])
  })
  it('checks a compressed Claude Connect frame and skips unmatched fragments', () => {
    const field = (n: number, b: Uint8Array) => new Uint8Array([(n << 3) | 2, b.length, ...b])
    const body = new Uint8Array([
      ...field(2, strToU8('id')),
      ...['Q', 'A'].flatMap((t) => [...field(5, field(9, strToU8(t)))]),
    ])
    const compressed = gzipSync(field(1, field(1, body)))
    const frame = new Uint8Array([1, 0, 0, 0, compressed.length, ...compressed])
    expect(matchClaude(claudeFrame(frame, 'id'), ['Q'])).toEqual([{ question: 'Q', answer: 'A' }])
    expect(claudeFrame(frame, 'other')).toEqual([])
    expect(claudeFrame(frame.slice(0, 10), 'id')).toEqual([])
    expect(matchClaude(['Q', 'tool', 'A'], ['Q'])).toEqual([])
    expect(matchClaude(['Q', 'A', 'Q', 'B'], ['Q'])).toEqual([])
  })
})
