// Run with node tests/archive-images.mjs. Only synthetic images and intercepted routes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { chromium } from 'playwright'

const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const requests = []
  await page.route('**/*', async (route) => {
    const url = route.request().url()
    requests.push(url)
    if (['https://example.org/src/archive/images', 'https://example.org/src/shared/model'].includes(url)) {
      const path = new URL(url).pathname.slice(1)
      const { outputText } = ts.transpileModule(readFileSync(path + '.ts', 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      })
      return route.fulfill({ contentType: 'text/javascript', body: outputText })
    }
    if (url === 'https://images.example/frame.svg')
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="6"><rect width="8" height="6" fill="red"/></svg>',
      })
    await route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><body>
      <div data-turn-transcript>
        <div data-accepted-prompt-id="first"><img alt="input"></div>
        <div data-response-body>
          <img alt="avatar">
          <button data-testid="generated-image-preview"><img id="answer"></button>
        </div>
      </div>
      <div data-turn-transcript>
        <div data-accepted-prompt-id="second"></div>
        <div data-response-body><button data-testid="generated-image-preview"><img id="second"></button></div>
      </div>
      <div>
        <user-query><img alt="user"></user-query>
        <model-response><img alt="avatar"><generated-image><img id="gemini"></generated-image></model-response>
      </div>`,
    })
  })
  await page.goto('https://example.org/')
  const results = await page.evaluate(async () => {
    const { generatedImages, captureImage } = await import('/src/archive/images')
    const query = document.querySelector('user-query')
    const first = document.querySelector('[data-accepted-prompt-id]')
    const ids = (p, q) => generatedImages(p, q).map((img) => img.id)
    const chatgpt = ids('chatgpt', first)
    const gemini = ids('gemini', query)
    const img = document.getElementById('answer')
    const pixels = document.createElement('canvas')
    pixels.width = 8
    pixels.height = 6
    const ctx = pixels.getContext('2d')
    ctx.fillStyle = '#123456'
    ctx.fillRect(0, 0, 8, 6)
    const file = await new Promise((r) => pixels.toBlob(r))
    const url = URL.createObjectURL(file)
    img.src = url
    await img.decode()
    const raw = await captureImage(img)
    const original = Array.from(new Uint8Array(await file.arrayBuffer()))
    const saved = Array.from(new Uint8Array(await raw.bytes.arrayBuffer()))
    URL.revokeObjectURL(url)
    const fallback = await captureImage(img)
    const bitmap = await createImageBitmap(fallback.bytes)
    ctx.clearRect(0, 0, 8, 6)
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    const pixel = [...ctx.getImageData(0, 0, 1, 1).data]
    const navigation = captureImage(img)
    history.pushState({}, '', '/elsewhere')
    const moved = await navigation
    const pending = captureImage(img)
    img.remove()
    const removed = await pending
    const second = document.getElementById('second')
    const unloaded = await captureImage(second)
    second.src =
      'data:image/svg+xml,' +
      encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="5000" height="4000"/>')
    await second.decode()
    const oversized = await captureImage(second)
    const foreign = document.getElementById('gemini')
    foreign.src = 'https://images.example/frame.svg'
    await foreign.decode()
    const blocked = await captureImage(foreign)
    query.after(query.cloneNode())
    return {
      chatgpt,
      gemini,
      ambiguous: ids('gemini', query),
      raw: raw.source,
      exact: original.join() === saved.join(),
      fallback: fallback.source,
      pixel,
      moved: moved.reason,
      oversized: oversized.reason,
      removed: removed.reason,
      unloaded: unloaded.reason,
      blocked: blocked.reason,
    }
  })
  assert.deepEqual(results, {
    chatgpt: ['answer'],
    gemini: ['gemini'],
    ambiguous: [],
    raw: 'blob',
    exact: true,
    fallback: 'pixels',
    pixel: [18, 52, 86, 255],
    moved: 'changed',
    oversized: 'oversize',
    removed: 'changed',
    unloaded: 'unloaded',
    blocked: 'unreadable',
  })
  assert.deepEqual(
    requests.filter((url) => url.startsWith('https://images.example')),
    ['https://images.example/frame.svg'],
  )
  console.log(
    'PASS image scope, byte equality, revoked blobs, navigation, detached nodes, oversized, unloaded and cross-origin images',
  )
} finally {
  await browser.close()
}
