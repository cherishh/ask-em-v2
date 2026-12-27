import { matchInput, readInputImage } from '../src/archive/input-images'
import { expect, it, vi } from 'vitest'
import { gptHistory } from '../src/providers/history'
import { captureImage, generatedImages } from '../src/archive/images'

const attachment = {
  source: 'local',
  id: 'file_123',
  name: 'image.webp',
  mime_type: 'image/webp',
  size: 55628,
  width: 690,
  height: 1496,
}
const pointer = {
  content_type: 'image_asset_pointer',
  asset_pointer: 'sediment://file_123',
  size_bytes: 55628,
  width: 690,
  height: 1496,
}
function extract(attachments: unknown[], parts: unknown[]) {
  return gptHistory(
    {
      conversation_id: 'chat',
      messages: [
        {
          id: 'turn',
          author: { role: 'user' },
          metadata: { attachments },
          content: { parts: ['question', ...parts] },
        },
        { author: { role: 'assistant' }, content: { content_type: 'text', parts: ['answer'] } },
      ],
    },
    'chat',
  )[0]
}
it('matches historical ChatGPT uploads to the native message’s image pointers', () => {
  const row = extract([attachment], [pointer])
  expect(row?.inputs).toEqual([
    { name: 'image.webp', mime: 'image/webp', size: 55628, width: 690, height: 1496 },
  ])
  expect(row?.files).toBeUndefined()
  expect(
    extract([attachment], [{ ...pointer, asset_pointer: 'sediment://file_456' }])?.inputs,
  ).toBeUndefined()
  expect(extract([attachment], [{ ...pointer, size_bytes: 42 }])?.inputs).toBeUndefined()
  expect(extract([{ ...attachment, source: 'drive' }], [pointer])?.inputs).toBeUndefined()
  expect(extract([attachment, attachment], [pointer, pointer])?.inputs).toBeUndefined()
  expect(extract([attachment, { name: 'paper.pdf' }], [pointer])?.inputs).toEqual([row?.inputs?.[0], null])
})

it('includes the inline browser first frame within its own ChatGPT answer', () => {
  const image = { closest: () => turn }
  const turn = {
    querySelectorAll: (s: string) =>
      s === '[data-accepted-prompt-id]' ? [question] : s.includes('img[data-first-frame') ? [image] : [],
  }
  const question = { closest: () => turn, matches: () => true, contains: () => false }
  expect(generatedImages('chatgpt', question as unknown as Element)).toEqual([image])
})

it('keeps a matching original next to a missing document and labels lower quality copies', async () => {
  vi.stubGlobal('location', new URL('https://chatgpt.com/c/example'))
  vi.stubGlobal('createImageBitmap', async () => ({ width: 690, height: 1496, close() {} }))
  const meta = extract([{ name: 'paper.pdf' }, attachment], [pointer])!.inputs!
  const bytes = new Uint8Array(attachment.size)
  const request = vi.fn(async () => new Response(bytes, { headers: { 'content-type': 'image/webp' } }))
  vi.stubGlobal('fetch', request)
  const img = {
    alt: attachment.name,
    complete: true,
    isConnected: true,
    dataset: {},
    naturalWidth: 690,
    naturalHeight: 1496,
    currentSrc: 'blob:https://chatgpt.com/1',
  } as HTMLImageElement
  try {
    const info = matchInput([img], 0, meta)
    expect(info).toMatchObject({ slot: 1, count: 2 })
    expect(await readInputImage(img, info)).toMatchObject({
      preview: false,
      file: { name: attachment.name, size: attachment.size, type: 'image/webp' },
    })
    request.mockResolvedValueOnce(new Response(bytes.slice(1), { headers: { 'content-type': 'image/webp' } }))
    expect(await readInputImage(img, info)).toMatchObject({ preview: true, file: { name: 'preview-2.webp' } })
    expect(await readInputImage(img, matchInput([img], 0))).toMatchObject({ preview: true })
    expect(matchInput([img, img], 0, meta).ref).toBeUndefined()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('preserves JPEG bytes in an inline browser preview without a network request', async () => {
  vi.stubGlobal('location', new URL('https://chatgpt.com/c/example'))
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  try {
    const img = {
      dataset: { firstFrame: 'true' },
      isConnected: true,
      naturalWidth: 100,
      naturalHeight: 70,
      complete: true,
      currentSrc: 'data:image/jpg;base64,/9j/2Q==',
    } as unknown as HTMLImageElement
    const image = await captureImage(img)
    expect(image.source).toBe('blob')
    if (image.source !== 'blob') throw Error('not archived')
    expect(image.bytes.type).toBe('image/jpeg')
    expect([...new Uint8Array(await image.bytes.arrayBuffer())]).toEqual([255, 216, 255, 217])
    expect(request).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})
