import { chromium } from 'playwright'
import { resolve } from 'node:path'
import { cpSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'

import { createServer } from 'node:https'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { X509Certificate, createHash } from 'node:crypto'

mkdirSync('tmp/e2e-files', { recursive: true })
execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-subj',
    '/CN=askem.test',
    '-days',
    '1',
    '-keyout',
    'tmp/e2e-files/local.key',
    '-out',
    'tmp/e2e-files/local.crt',
  ],
  { stdio: 'ignore' },
)
const cert = readFileSync('tmp/e2e-files/local.crt')
const spki = createHash('sha256')
  .update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' }))
  .digest('base64')
// Fake archive in the hermetic HTTPS server. No production key or account is used.
const archive = new Map()
const probes = []
const writes = []
const routingReads = []
const credential = '7'.repeat(64)
let blocked = true
async function cloud(req, res) {
  const url = new URL(req.url, 'https://localhost')
  const key = url.pathname.slice(1)
  if (req.method === 'GET' && key !== 'health') routingReads.push(key)
  if (req.headers.authorization !== 'Bearer ' + credential) {
    res.writeHead(401)
    res.end()
    return
  }
  if (key === 'health') {
    res.writeHead(204, { 'X-Archive-Version': '3' })
    res.end()
    return
  }
  if (req.method === 'HEAD') {
    assert.match(key, /^v3\/[a-z]+\/[a-f0-9]{64}\/(turns|assets|media)\/[a-f0-9]{64}$/)
    assert.equal(req.headers['x-content-sha256'], key.split('/').at(-1))
    probes.push(key)
    res.writeHead(archive.has(key) ? 204 : 404)
    res.end()
    return
  }
  if (key === 'list') {
    res.end(
      JSON.stringify({
        keys: [...archive.keys()].filter((k) => k.startsWith(url.searchParams.get('prefix'))),
      }),
    )
    return
  }
  if (req.method === 'PUT') {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    if (createHash('sha256').update(body).digest('hex') !== req.headers['x-content-sha256'])
      throw Error('checksum')
    if (blocked) {
      res.writeHead(503)
      res.end()
      return
    }
    assert.equal(key.split('/').at(-1), req.headers['x-content-sha256'])
    assert.match(req.headers['x-captured-at'], /^\d{13}$/)
    writes.push(key)
    archive.set(key, body)
    res.writeHead(201)
    res.end()
    return
  }
  if (!archive.has(key)) {
    res.writeHead(404)
    res.end()
    return
  }
  res.end(archive.get(key))
}
const mapPNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)
let simulateColdGemini = false
const server = createServer({ key: readFileSync('tmp/e2e-files/local.key'), cert }, (req, res) => {
  if (req.headers.host?.includes('workers.dev')) return cloud(req, res)
  if (req.headers.host === 'encrypted-tbn0.gstatic.com') {
    assert.equal(req.url, '/images?q=tbn:ANd9GcTestImage1234&s')
    assert.ok(!req.headers.authorization && !req.headers.cookie)
    res.setHeader('Content-Type', 'image/png')
    res.end(mapPNG)
    return
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (req.headers.host === 'chat.deepseek.com' || req.headers.host === 'manus.im') {
    res.end(readFileSync('tests/extended.html', 'utf8'))
    return
  }
  const fixture = readFileSync('tests/site.html', 'utf8')
  res.end(
    simulateColdGemini && req.headers.host === 'gemini.google.com'
      ? fixture.replace('<script>', '<script>window.coldGemini=true;')
      : fixture,
  )
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const port = server.address().port
// Headless Chromium cannot accept the browser's native host permission prompt.
const path = resolve('tmp/e2e-files/extension')
cpSync('.output/chrome-mv3', path, { recursive: true })
const manifest = JSON.parse(readFileSync(path + '/manifest.json', 'utf8'))
assert.deepEqual(manifest.optional_host_permissions, ['https://*/*'])
assert.ok(manifest.host_permissions.every((p) => !p.includes('workers.dev')))
assert.ok(manifest.host_permissions.every((p) => !p.includes('gstatic.com')))
manifest.host_permissions.push(
  'https://fixture.workers.dev/*',
  'https://second.workers.dev/*',
  'https://encrypted-tbn0.gstatic.com/*',
)
writeFileSync(path + '/manifest.json', JSON.stringify(manifest))
const ctx = await chromium.launchPersistentContext('', {
  headless: true,
  channel: 'chromium',
  args: [
    '--no-proxy-server',
    '--ignore-certificate-errors-spki-list=' + spki,
    '--host-resolver-rules=MAP * 127.0.0.1:' + port,
    '--disable-extensions-except=' + path,
    '--load-extension=' + path,
  ],
})
const errors = []
ctx.on('page', (p) => {
  p.on('pageerror', (err) => {
    errors.push(String(err))
    console.log(String(err))
  })
  p.on('console', (msg) => {
    if (msg.type() === 'error') console.log(msg.text().slice(0, 200))
  })
})
const pages = () => ctx.pages().filter((p) => p.url().startsWith('https://'))

const sent = (p) => p.evaluate(() => window.sent)
const button = (p, provider) => p.locator('#askem-2 [data-provider=' + provider + ']')
const action = (p, name) => p.locator('#askem-2').getByRole('button', { name, exact: true })
async function providerOrdering(popup) {
  const site = await ctx.newPage()
  await site.goto('https://gemini.google.com/app')
  await button(site, 'deepseek').click()
  await popup.bringToFront()
  const choices = popup.locator('#choices')
  const ids = (root) => root.locator('.toggle').evaluateAll((items) => items.map((b) => b.dataset.provider))
  const original = await ids(choices)
  const claude = choices.locator('[data-provider=claude]')
  const manus = choices.locator('[data-provider=manus]')
  const first = choices.locator('[data-provider=chatgpt]')
  async function drag(start, end, mode) {
    const a = await start.boundingBox()
    const b = await end.boundingBox()
    const x = a.x + a.width / 2,
      y = a.y + a.height / 2
    await popup.mouse.move(x, y)
    await popup.mouse.down()
    await popup.mouse.move(b.x + b.width / 2, y, { steps: 8 })
    assert.equal(await start.getAttribute('data-moving'), '')
    if (mode === 'cancel') await popup.keyboard.press('Escape')
    if (mode === 'return') await popup.mouse.move(x, y, { steps: 4 })
    await popup.mouse.up()
    assert.equal(await choices.locator('[data-moving]').count(), 0)
  }
  await drag(claude, manus, 'return')
  await drag(claude, manus, 'cancel')
  assert.deepEqual(await ids(choices), original)
  assert.equal(await claude.getAttribute('aria-pressed'), 'true')
  await drag(manus, first)
  const expected = ['manus', ...original.slice(0, -1)]
  assert.deepEqual(await ids(choices), expected)
  const bar = site.locator('#askem-2 .bar')
  await check(async () => (await ids(bar))[0] === 'manus', 'reordering failed in existing tab', 4000)
  const expectedBar = expected.filter((id) => id !== 'gemini')
  assert.deepEqual(await ids(bar), expectedBar)
  assert.equal(await button(site, 'deepseek').getAttribute('aria-pressed'), 'true')
  await site.reload()
  await button(site, 'manus').waitFor({ timeout: 4000 })
  assert.deepEqual(await ids(bar), expectedBar)
  await popup.reload()
  await claude.waitFor()
  assert.deepEqual(await ids(choices), expected)
  assert.equal(await claude.getAttribute('aria-pressed'), 'true')
  assert.equal(await manus.getAttribute('aria-pressed'), 'false')
  await manus.press('Alt+ArrowRight')
  assert.deepEqual((await ids(choices)).slice(0, 2), ['chatgpt', 'manus'])
  assert.equal(await popup.evaluate(() => document.activeElement.dataset.provider), 'manus')
  await drag(manus, choices.locator('[data-provider=deepseek]'))
  assert.deepEqual(await ids(choices), original)
  await site.close()
  console.log('PASS drag, cancel, click isolation, keyboard, persistence and live/reloaded tab order')
}

async function positionControls(popup) {
  const p = await ctx.newPage()
  await p.goto('https://gemini.google.com/app')
  const bar = p.locator('#askem-2 .bar')
  const more = bar.locator('.more')
  const slot = () => p.locator('#askem-2').getAttribute('data-slot')
  const position = popup.locator('#position')
  const pick = async (mode, expected = mode) => {
    await position.selectOption(mode)
    await check(async () => (await slot()) === expected, 'popup did not apply ' + mode, 3500)
  }
  await more.waitFor({ timeout: 5000 })
  assert.equal(await bar.getAttribute('data-state'), 'idle')
  assert.equal(await more.locator('svg circle').count(), 3)
  assert.equal(await popup.locator('#sites').count(), 0)
  assert.equal(await position.inputValue(), 'auto')
  await pick('above')
  await pick('below')
  await pick('bottom-right')
  await more.click()
  const panel = p.locator('#askem-2 .panel')
  const box = await panel.boundingBox()
  assert.ok(box.x + box.width <= p.viewportSize().width && box.y + box.height < (await bar.boundingBox()).y)
  await p.keyboard.press('Escape')
  await pick('top-left')
  const peers = []
  for (const url of ['https://chatgpt.com/', 'https://claude.ai/new']) {
    const peer = await ctx.newPage()
    peers.push(peer)
    await peer.goto(url)
    await peer.locator('#askem-2[data-slot="top-left"]').waitFor({ timeout: 4000 })
  }
  await p.bringToFront()
  const drag = async (handle, dx, dy, cancel = false) => {
    const r = await handle.boundingBox()
    const x = r.x + r.width / 2,
      y = r.y + r.height / 2
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x + dx, y + dy, { steps: 5 })
    if (cancel) await p.keyboard.press('Escape')
    await p.mouse.up()
  }
  await drag(more, 180, 120)
  await check(async () => (await position.inputValue()) === 'custom', 'custom drag not saved', 4000)
  assert.equal(await panel.isVisible(), false)
  const moved = await bar.boundingBox()
  assert.ok(Math.abs(moved.x - 190) < 1 && Math.abs(moved.y - 130) < 1)
  for (const peer of peers) {
    await peer.locator('#askem-2[data-slot="custom"]').waitFor({ timeout: 4000 })
    assert.deepEqual(await peer.locator('#askem-2 .bar').boundingBox(), moved)
  }
  await drag(button(p, 'chatgpt'), 150, 90, true)
  assert.deepEqual(await bar.boundingBox(), moved)
  assert.equal(await button(p, 'chatgpt').getAttribute('aria-pressed'), 'false')
  await p.reload()
  await more.waitFor({ timeout: 4000 })
  assert.deepEqual(await bar.boundingBox(), moved)
  await popup.reload()
  await check(async () => (await position.inputValue()) === 'custom', 'popup lost shared position')
  await pick('auto', 'below')
  for (const peer of peers) {
    await peer.locator('#askem-2[data-slot="below"]').waitFor({ timeout: 4000 })
    await peer.close()
  }
  await pick('custom')
  assert.deepEqual(await bar.boundingBox(), moved)
  const original = p.viewportSize()
  await p.setViewportSize({ width: 410, height: 465 })
  await check(async () => (await bar.boundingBox()).x < 100, 'custom position did not scale')
  await p.setViewportSize(original)
  await pick('auto', 'below')
  await p.close()
  console.log('PASS shared three-site positioning, drag, cancel, reload, resize and reset')
}
async function iconBar(p) {
  const bar = p.locator('#askem-2 .bar')
  const width = async () => (await bar.boundingBox()).width
  const initial = await width()
  assert.ok(initial <= 200)
  assert.equal(await bar.textContent(), '')
  assert.equal(await bar.getByRole('button').count(), 7)
  assert.equal(await bar.locator('.logo').count(), 4)
  assert.ok((await bar.locator('.more').boundingBox()).x > (await bar.locator('.quick').boundingBox()).x)
  assert.equal(await bar.getByRole('button', { pressed: true }).count(), 0)
  assert.equal(await bar.getAttribute('aria-label'), '仅当前页')
  const gpt = action(p, 'ChatGPT')
  assert.equal(await gpt.getAttribute('aria-description'), '同发给 ChatGPT · 新对话')
  const lens = bar.locator('.lens')
  const aligned = async (target) => {
    const rect = await lens.boundingBox()
    const btn = await target.boundingBox()
    return Math.abs(rect.x - btn.x) < 0.1 && Math.abs(rect.y - btn.y) < 0.1
  }
  await check(
    () => bar.evaluate((el) => getComputedStyle(el).backdropFilter.includes('#askem-bevel')),
    'missing glass filter',
  )
  await gpt.hover()
  await check(() => aligned(gpt), 'hover lens missed the first icon')
  await bar.locator('.more').hover()
  await check(() => aligned(bar.locator('.more')), 'hover lens missed the menu')
  await p.mouse.move(0, 0)
  await p.emulateMedia({ reducedMotion: 'reduce' })
  await gpt.focus()
  await p.keyboard.press('Space')
  assert.equal(await gpt.getAttribute('aria-pressed'), 'true')
  assert.equal(await gpt.locator('svg').count(), 1)
  assert.equal(await gpt.locator('.logo').evaluate((e) => getComputedStyle(e).opacity), '1')
  assert.equal(await gpt.evaluate((e) => e === e.getRootNode().activeElement), true)
  assert.equal(await width(), initial)
  assert.ok(await aligned(gpt))
  assert.equal(await bar.evaluate((el) => el.getAnimations({ subtree: true }).length), 0)
  await p.emulateMedia({ reducedMotion: 'no-preference' })
  await action(p, '仅当前页').click()
  assert.ok(await p.locator('[role=textbox]').evaluate((e) => e === document.activeElement))
  await action(p, '全选').click()
  assert.equal(await bar.getByRole('button', { pressed: true }).count(), 4)
  assert.equal(await width(), initial)
  await action(p, '投递和归档').click()
  assert.equal(await p.locator('#askem-2 .panel .recipients .logo').count(), 5)
  await p.keyboard.press('Escape')
  assert.equal(await p.locator('#askem-2 .panel').isVisible(), false)
  await action(p, '仅当前页').click()
  assert.equal(await bar.getByRole('button', { pressed: true }).count(), 0)
  console.log('PASS fixed-width icon controls, keyboard focus, select all, clear, recipient summary')
}
async function check(test, reason, timeout = 12000) {
  const end = Date.now() + timeout
  do {
    if (await test()) return
    await wait(150)
  } while (Date.now() < end)
  throw Error(reason)
}
async function send(p, text, files = false) {
  await p.bringToFront()
  const ed = p.locator('[role=textbox]')
  if (files) {
    mkdirSync('tmp/e2e-files', { recursive: true })
    writeFileSync('tmp/e2e-files/photo.png', Buffer.alloc(400000, 12))
    writeFileSync('tmp/e2e-files/document.pdf', 'test-pdf')
    await p
      .locator('input[type=file]')
      .setInputFiles(['tmp/e2e-files/photo.png', 'tmp/e2e-files/document.pdf'])
  }
  await ed.fill(text)
  await ed.press('Enter')
}
async function languages(popup) {
  const site = await ctx.newPage()
  await site.goto('https://gemini.google.com/app')
  const picker = popup.locator('#language')
  await popup.locator('#language:enabled').waitFor()
  assert.equal(await picker.inputValue(), 'auto')
  const browserLang = await popup.evaluate(() => chrome.i18n.getUILanguage())
  const initial = await popup.locator('html').getAttribute('lang')
  const labels = {
    en: 'Delivery and archive',
    'zh-TW': '傳送與封存',
    ko: '전송 및 보관',
    ja: '送信と保存',
    es: 'Envío y archivo',
    'zh-CN': '投递和归档',
  }
  for (const [locale, label] of Object.entries(labels)) {
    await picker.selectOption(locale)
    await site.locator(`#askem-2[lang="${locale}"] .more[aria-label="${label}"]`).waitFor({ timeout: 5000 })
    assert.equal(await popup.locator('html').getAttribute('lang'), locale)
    assert.ok(
      await popup
        .locator('.row')
        .evaluateAll((rows) => rows.every((r) => r.scrollWidth <= r.clientWidth + 1)),
      locale,
    )
  }
  await picker.selectOption('auto')
  await site.locator(`#askem-2[lang="${initial}"] .more`).waitFor({ timeout: 5000 })
  await picker.selectOption('zh-CN')
  await site.locator('#askem-2[lang="zh-CN"] .more').waitFor({ timeout: 5000 })
  console.log('PASS automatic language, all six UI languages, live updates and popup layout', browserLang)
  await site.close()
  await popup.reload()
  await popup.locator('#language:enabled').waitFor()
  assert.equal(await picker.inputValue(), 'zh-CN')
}

async function popupThemes(popup, page) {
  const trigger = popup.locator('#theme-button')
  const picker = popup.getByRole('group', { name: '界面主题' })
  const choose = async (name) => {
    await trigger.click()
    assert.equal(await picker.getByRole('button').count(), 8)
    await picker.getByRole('button', { name, exact: true }).click()
    assert.equal(await trigger.innerText(), name)
    assert.equal(await picker.isVisible(), false)
    const palette = await popup.locator('html').getAttribute('data-palette')
    const host = page.locator('#askem-2')
    await check(
      async () => (await host.getAttribute('data-palette')) === palette,
      'indicator palette mismatch',
    )
    assert.equal(await host.locator('.lens, .light, #askem-bevel').count(), palette === 'glass' ? 3 : 0)
    assert.equal((await host.locator('.bar').boundingBox()).width, 200)
  }
  assert.equal(await trigger.innerText(), '液态玻璃')
  const settings = () => popup.evaluate(async () => (await chrome.storage.local.get('settings')).settings)
  const before = await settings()
  await popup.evaluate(() => chrome.storage.local.set({ popupTheme: 'graphite' }))
  await popup.reload()
  await popup.getByRole('button', { name: '界面主题 · 液态玻璃' }).waitFor({ timeout: 4000 })
  for (const name of ['液态玻璃', '夜航', '星期日刊', '调频电台', '七嘴八舌', '发球局', '万花筒']) {
    await choose(name)
    assert.equal(await popup.locator('.brand .mark').count(), 1)
    assert.equal(
      await popup.locator('#recent-list').evaluate((el) => el.scrollWidth === el.clientWidth),
      true,
    )
  }
  await popup.reload()
  await popup.getByRole('button', { name: '界面主题 · 万花筒' }).waitFor({ timeout: 4000 })
  assert.deepEqual(await settings(), before)
  await choose('液态玻璃')
  const strip = popup.locator('#choices')
  await check(
    () => strip.evaluate((el) => getComputedStyle(el).backdropFilter.includes('#askem-bevel')),
    'popup bevel missing',
  )
  const lens = strip.locator('.lens')
  const target = strip.getByRole('button', { name: 'Gemini' })
  await target.hover()
  await check(async () => {
    const a = await lens.boundingBox()
    const b = await target.boundingBox()
    return Math.abs(a.x - b.x) < 0.1 && Math.abs(a.y - b.y) < 0.1
  }, 'popup lens misaligned')
  await check(
    () =>
      lens.locator('span').evaluate((e) => getComputedStyle(e).backdropFilter.includes('#askem-button-lens')),
    'missing refraction on moving lens',
  )
  const pressed = await target.getAttribute('aria-pressed')
  await target.click()
  assert.notEqual(await target.getAttribute('aria-pressed'), pressed)
  await target.click()
  assert.equal(await target.getAttribute('aria-pressed'), pressed)
  assert.equal(await lens.count(), 1)
  const appearance = popup.locator('#appearance')
  const hover = appearance.locator('.lens')
  const selected = await appearance.locator(':checked').inputValue()
  for (const mode of ['auto', 'light', 'dark']) {
    const input = appearance.locator('input[value=' + mode + ']')
    await input.hover()
    await check(async () => {
      const visible = await hover.evaluate((el) => getComputedStyle(el).opacity === '1')
      return visible && Math.abs((await hover.boundingBox()).x - (await input.boundingBox()).x) < 0.1
    }, 'appearance lens missed ' + mode)
    assert.equal(await appearance.locator(':checked').inputValue(), selected)
  }
  await popup.emulateMedia({ reducedMotion: 'reduce' })
  await appearance.locator('input[value=auto]').hover()
  assert.equal((await hover.boundingBox()).x, (await appearance.locator('input[value=auto]').boundingBox()).x)
  assert.equal(await hover.evaluate((el) => el.getAnimations({ subtree: true }).length), 0)
  await popup.emulateMedia({ reducedMotion: 'no-preference' })
  await trigger.hover()
  await check(() => hover.evaluate((el) => getComputedStyle(el).opacity === '0'), 'appearance lens stuck')
  await choose('经典')
  assert.equal(
    await popup
      .locator('header svg, #askem-bevel, #askem-mode-lens, #askem-button-lens, .lens, .light')
      .count(),
    0,
  )
  assert.equal(await strip.evaluate((el) => getComputedStyle(el).backdropFilter), 'none')
  await choose('液态玻璃')
  console.log('PASS eight synchronized themes, shared glass lens, cleanup and persistence')
}
async function recentConversations(popup) {
  simulateColdGemini = false
  async function create(url, title, text) {
    const source = await ctx.newPage()
    await source.goto(url)
    await button(source, 'gemini').click()
    const tabs = new Set(ctx.pages())
    await send(source, text)
    await source.locator('#askem-2 .panel .confirmed').waitFor({ state: 'attached', timeout: 10000 })
    // Most sites generate the title only after the first answer.
    await source.evaluate((name) => (document.title = name), title)
    const gemini = ctx
      .pages()
      .find((p) => !tabs.has(p) && p.url().startsWith('https://gemini.google.com/app/'))
    assert.ok(gemini)
    return { source, gemini }
  }
  const art = await create('https://chatgpt.com/', '生图 - ChatGPT', 'first group')
  const song = await create('https://claude.ai/new', '关于一首歌 - Claude', 'second group')
  const tab = song.gemini
  const songURL = tab.url()
  const artURL = art.gemini.url()
  const title = tab.locator('#askem-2 .group-title')
  await tab.bringToFront()
  await action(tab, '投递和归档').click()
  await check(async () => (await title.textContent()) === '关于一首歌', 'wrong title on recipient')
  assert.equal(await tab.locator('#askem-2 .panel .status').first().textContent(), '已同步')
  await tab.keyboard.press('Escape')
  await tab.evaluate((next) => {
    // Navigate inside the same document while waiting for an unsynced local follow-up.
    const send = document.querySelector('form button[type=submit]')
    const normal = send.onclick
    send.onclick = () => {
      send.onclick = normal
      document.querySelector('[role=textbox]').textContent = ''
      history.pushState({}, '', next)
      document.querySelector('#chat').replaceChildren()
    }
  }, artURL)
  await send(tab, 'pending before sidebar click')
  await check(
    async () => tab.url() === artURL && (await title.textContent()) === '生图',
    'wrong group after navigation',
  )
  await check(async () => {
    const { value } = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'logs' }))
    return value.some((e) => e.event === 'source_failed' && e.reason === 'source_changed')
  }, 'missing navigation diagnostic')
  assert.equal(await button(tab, 'claude').isDisabled(), true)
  assert.equal(await button(tab, 'chatgpt').isEnabled(), true)
  assert.equal(await tab.locator('#askem-2 .warn').count(), 0, 'stale error')
  assert.equal(await tab.locator('#askem-2 .bar').getAttribute('data-state'), 'idle')
  assert.equal((await sent(art.source)).length, 1)
  assert.equal((await sent(song.source)).length, 1)
  const panel = async () => {
    const page = await ctx.newPage()
    await page.goto(popup.url())
    await page.locator('#recent-list li').first().waitFor({ timeout: 4500 })
    return page
  }
  const first = await panel()
  const items = first.locator('#recent-list li')
  assert.equal(await items.count(), 3)
  assert.deepEqual((await items.locator('.conversation').allTextContents()).slice(0, 2), [
    '关于一首歌',
    '生图',
  ])
  assert.equal(await items.first().locator('.destination').count(), 2)
  assert.equal(
    await first.locator('body').evaluate((e) => e.offsetHeight <= 600 && e.scrollWidth <= e.offsetWidth),
    true,
  )
  const count = pages().length
  await items.first().getByRole('button', { name: '打开 Claude' }).click()
  await check(async () => !(await song.source.evaluate(() => document.hidden)), 'failed to focus original')
  assert.equal(pages().length, count)
  const second = await panel()
  await second.locator('#recent-list li').first().getByRole('button', { name: '打开 Gemini' }).click()
  await check(() => pages().some((p) => p.url() === songURL), 'missing reopened conversation')
  assert.equal(pages().length, count + 1)
  assert.equal(tab.url(), artURL)
  assert.equal(art.gemini.url(), artURL)
  const reopened = pages().find((p) => p.url() === songURL)
  await reopened.locator('#askem-2 .group-title').waitFor({ state: 'attached', timeout: 5000 })
  assert.equal((await sent(reopened)).length, 0, 'navigation must never submit')
  await send(art.source, 'follow up only here')
  await check(async () => {
    const { value } = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'recent' }))
    return value.groups[0]?.title === '生图'
  }, 'solo follow-up did not move group to top')
  console.log(
    'PASS group titles, sidebar switch during capture, recent order, focus and reopen by native URL',
  )
  await recentPrivacy(popup, art.source, song.source)
}
async function recentPrivacy(popup, art, song) {
  const rows = popup.locator('#recent-list li')
  const toggle = popup.getByRole('switch', { name: '记录最近对话' })
  const read = () =>
    popup.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const req = indexedDB.open('askem-2')
        req.onsuccess = () => resolve(req.result)
      })
      const groups = await new Promise((resolve) => {
        const req = db.transaction('groups').objectStore('groups').getAll()
        req.onsuccess = () => resolve(req.result)
      })
      db.close()
      return {
        members: groups.flatMap((g) => Object.values(g.members).map((m) => m.thread.id)).sort(),
        total: groups.length,
        saved: groups
          .filter((g) => g.activeAt || g.title || g.titleFrom)
          .map((g) => g.id)
          .sort(),
      }
    })
  await popup.reload()
  await toggle.waitFor({ timeout: 4000 })
  const initial = await read()
  assert.equal(initial.saved.length, 3)
  const ids = await rows.evaluateAll((els) => els.map((el) => el.dataset.group))
  await rows.nth(1).locator('.remove-recent').click()
  await check(async () => (await rows.count()) === 2, 'older history filled removed row')
  await song.evaluate(() => (document.title = 'changed after removal - Claude'))
  await song.bringToFront()
  await action(song, '投递和归档').click()
  await song.keyboard.press('Escape')
  await popup.reload()
  await toggle.waitFor({ timeout: 4000 })
  assert.deepEqual(await rows.evaluateAll((els) => els.map((el) => el.dataset.group)), [ids[0], ids[2]])
  const removed = await read()
  assert.equal(removed.total, 2)
  assert.equal(removed.members.length, initial.members.length - 2)
  assert.deepEqual(removed.saved, [ids[0], ids[2]].sort())
  await check(() => button(song, 'gemini').isDisabled(), 'open tab kept removed destinations')
  const slider = popup.getByRole('slider', { name: '最近对话保留组数' })
  assert.equal(await slider.inputValue(), '3')
  await slider.press('Home')
  await check(async () => (await rows.count()) === 1, 'shrinking the limit kept older rows')
  await slider.press('End')
  await check(
    async () =>
      (await popup.evaluate(
        async () => (await chrome.runtime.sendMessage({ type: 'recent' })).value.limit,
      )) === 99,
    'maximum not persisted',
  )
  await popup.reload()
  await slider.waitFor()
  assert.equal(await slider.inputValue(), '99')
  assert.equal(await rows.count(), 1, 'increasing limit resurrected groups')
  await toggle.click()
  await check(async () => (await rows.count()) === 0, 'recent list was not cleared')
  await popup.reload()
  await toggle.waitFor({ timeout: 4000 })
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await check(() => button(art, 'gemini').isDisabled(), 'disable did not unlink current tab')
  await send(art, 'private after unlink')
  const source = await ctx.newPage()
  await source.goto('https://chatgpt.com/')
  await button(source, 'claude').click()
  await send(source, 'one shot while disabled')
  const answers = (q) =>
    [...archive].filter(([k, v]) => k.includes('/turns/') && JSON.parse(v).turn.question === q)
  await check(() => answers('one shot while disabled').length === 2, 'one-shot answers not saved')
  await check(() => answers('private after unlink').length === 1, 'unlink incorrectly stopped archiving')
  assert.deepEqual(await read(), { members: [], saved: [], total: 0 })
  assert.equal(await button(source, 'claude').isDisabled(), true)
  await toggle.click()
  await check(async () => (await toggle.getAttribute('aria-checked')) === 'true', 'cannot restart recording')
  assert.equal(await rows.count(), 0)
  await send(art, 'old thread after re-enable')
  await check(
    async () => (await sent(art)).some((t) => t.q === 'old thread after re-enable'),
    'native submit failed',
  )
  assert.equal((await read()).total, 0)
  console.log('PASS recent cap, slider, unlink, no backfill, one-shot archive and re-enable')
}
async function removedInFlight(popup) {
  const source = await ctx.newPage()
  await source.goto('https://claude.ai/new')
  await button(source, 'manus').click()
  const previous = new Set(ctx.pages())
  const question = 'unlink pending'
  await send(source, question)
  await source.locator('#askem-2 [data-provider=manus][data-issue=waiting]').waitFor({ timeout: 6000 })
  const manus = ctx.pages().find((p) => !previous.has(p) && p.url().startsWith('https://manus.im/'))
  const recent = () =>
    popup.evaluate(async () => (await chrome.runtime.sendMessage({ type: 'recent' })).value.groups)
  const [group] = await recent()
  const result = await popup.evaluate(
    (group) => chrome.runtime.sendMessage({ type: 'removeRecent', group }),
    group.id,
  )
  assert.ok(result.ok)
  await manus.evaluate(() => document.querySelector('#overlay').remove())
  const replies = () =>
    [...archive].filter(([k, v]) => k.includes('/turns/') && JSON.parse(v).turn.question === question)
  await check(() => replies().length === 2, 'late target failed to archive after unlink', 12000)
  assert.ok(replies().every(([, v]) => !('group' in JSON.parse(v))))
  assert.deepEqual(await recent(), [])
  await check(() => button(manus, 'claude').isDisabled(), 'late target restored a link')
  assert.equal(await button(source, 'manus').isDisabled(), true)
  console.log('PASS late delivery archived without recreating a deleted group')
}
async function renamedClaudeImage(popup) {
  const source = await ctx.newPage()
  await source.goto('https://claude.ai/new')
  await button(source, 'chatgpt').click()
  await button(source, 'gemini').click()
  // Hand a real File to the extension using a trusted selection without changing
  // the system clipboard. Claude gives a pasted file a different preview name.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  await source.evaluate(() => {
    const input = document.querySelector('input[type=file]')
    const select = input.onchange
    input.onchange = (e) => {
      const url = URL.createObjectURL(input.files[0])
      select(e)
      const card = document.querySelector('form section')
      card.dataset.testid = 'file-thumbnail'
      const img = document.createElement('img')
      img.src = url
      card.append(img)
      card.querySelector('button').ariaLabel = 'Remove 1797428855744_image.png'
      document.querySelector('button[type=submit]').addEventListener('click', () => URL.revokeObjectURL(url))
    }
  })
  writeFileSync('tmp/e2e-files/image.png', png)
  await source.locator('input[type=file]').setInputFiles('tmp/e2e-files/image.png')
  const before = new Set(ctx.pages())
  const query = 'pasted screenshot test'
  await send(source, query)
  const request = () =>
    [...archive]
      .filter(([k]) => k.includes('/media/'))
      .map(([, b]) => JSON.parse(b))
      .find((b) => b.thread.provider === 'claude' && b.payload?.text === query)
  await check(() => !!request(), 'no archive for Claude paste')
  assert.equal(request().missingAttachments, undefined, 'renamed preview was rejected')
  const [file] = request().payload.files
  assert.equal(file.name, 'image.png')
  const root = [...archive.keys()]
    .find(
      (k) =>
        k.startsWith('v3/claude/') &&
        k.includes('/media/') &&
        JSON.parse(archive.get(k)).payload?.text === query,
    )
    .split('/media/')[0]
  await check(() => archive.has(root + '/assets/' + file.sha), 'no archived original')
  assert.deepEqual(archive.get(root + '/assets/' + file.sha), png)
  const opened = () => pages().filter((p) => !before.has(p))
  await check(() => opened().length === 2, 'missing destinations')
  const gemini = () => opened().find((p) => p.url().startsWith('https://gemini.google.com/'))
  await check(
    async () => gemini() && (await gemini().locator('[role=textbox]').innerText()) === query,
    'missing target editor',
  )
  await gemini().bringToFront()
  await check(
    async () => (await Promise.all(opened().map(sent))).every((rows) => rows?.[0]?.sizes),
    'target did not receive image',
    15000,
  )
  for (const target of opened()) {
    const messages = await sent(target)
    assert.equal(messages.length, 1)
    assert.deepEqual(messages[0].names, ['image.png'])
    assert.deepEqual(messages[0].sizes, [png.length])
  }
  const { value } = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'logs' }))
  const intent = value.filter((e) => e.event === 'submit_intent').at(-1)
  assert.equal(intent.capturedFiles, 1)
  assert.equal(intent.files, 1)
  assert.ok(!JSON.stringify(value).includes('image.png'))
  console.log('PASS Claude renamed PNG preview, immediate revocation, two targets, exact archive bytes')
}
async function extendedSites(worker) {
  const source = await ctx.newPage()
  await source.goto('https://claude.ai/new')
  await button(source, 'deepseek').click()
  await button(source, 'manus').click()
  const previous = new Set(ctx.pages())
  const target = (host) =>
    ctx.pages().find((p) => !previous.has(p) && p.url().startsWith('https://' + host + '/'))
  await worker.evaluate(() => {
    globalThis.switches = []
  })
  await send(source, 'two destinations', true)
  await check(() => target('chat.deepseek.com') && target('manus.im'), 'missing targets')
  const deep = target('chat.deepseek.com'),
    manus = target('manus.im')
  const warning = source.locator('#askem-2 [data-provider=manus][data-issue=waiting]')
  await warning.waitFor({ timeout: 6000 })
  assert.equal(await warning.getAttribute('aria-description'), 'Manus · 等待关闭弹窗')
  await check(async () => (await sent(deep)).length === 1, 'sibling blocked')
  assert.equal((await sent(manus)).length, 0)
  await check(() => button(deep, 'manus').isDisabled(), 'unconfirmed Manus should be unavailable')
  assert.equal(await manus.locator('.tiptap').innerText(), '')
  assert.equal(await manus.locator('#files > *').count(), 0)
  await action(source, '投递和归档').click()
  assert.equal(await action(source, '切换到 Manus').textContent(), '等待关闭弹窗')
  await source.keyboard.press('Escape')
  await manus.evaluate(() => document.querySelector('#overlay').remove())
  const confirmed = source.locator('#askem-2 .bar[data-state=success]')
  await confirmed.waitFor({ timeout: 10000 })
  for (const p of [deep, manus]) {
    const entries = await sent(p)
    assert.equal(entries.length, 1)
    assert.deepEqual(entries[0].sizes, [400000, 8])
  }
  assert.deepEqual(await worker.evaluate(() => globalThis.switches), [])
  const replies = (q) =>
    [...archive]
      .filter(([k]) => k.includes('/turns/'))
      .map(([, v]) => JSON.parse(v))
      .filter((m) => m.turn.question === q && m.turn.answer === 'Answer')
  await check(() => replies('two destinations').length === 3, 'missing new site answers')
  assert.equal(new Set(replies('two destinations').map((m) => m.thread.provider)).size, 3)
  // A full-screen overlay with no ARIA role must also block a follow-up.
  await manus.evaluate(() => {
    const overlay = document.createElement('div')
    overlay.id = 'overlay'
    overlay.innerHTML = '<button>Dismiss</button>'
    overlay.firstChild.onclick = () => overlay.remove()
    document.body.append(overlay)
  })
  await check(() => button(deep, 'manus').isEnabled(), 'background peer missed the late Manus association')
  await deep.bringToFront()
  await button(deep, 'manus').click()
  await send(deep, 'from DeepSeek', true)
  await deep.locator('#askem-2 [data-provider=manus][data-issue=waiting]').waitFor({ timeout: 6000 })
  assert.equal((await sent(manus)).length, 1)
  await action(deep, '投递和归档').click()
  await action(deep, '切换到 Manus').click()
  await check(async () => !(await manus.evaluate(() => document.hidden)), 'cannot reach blocked tab')
  await manus.locator('#overlay button').click()
  await check(async () => (await sent(manus)).length === 2, 'manual dismissal failed')
  await check(() => replies('from DeepSeek').length === 2, 'DeepSeek source not archived')
  await button(manus, 'deepseek').click()
  await send(manus, 'from Manus', true)
  await check(() => replies('from Manus').length === 2, 'Manus source not archived')
  for (const p of [deep, manus]) {
    const entries = await sent(p)
    assert.deepEqual(
      entries.map((e) => e.q),
      ['two destinations', 'from DeepSeek', 'from Manus'],
    )
    for (const record of entries) assert.deepEqual(record.sizes, [400000, 8])
  }
  assert.equal(ctx.pages().filter((p) => !previous.has(p)).length, 2)
  console.log(
    'PASS background DeepSeek and Manus, modal waiting and recovery, reverse follow-ups, two attachments, archive',
  )
}
async function sidebar(page, provider, text) {
  await page.bringToFront()
  await page.evaluate(
    ({ provider, text }) => {
      const source = provider === 'gemini'
      const link = document.createElement('a')
      link.id = 'sidebar'
      link.textContent = 'Previous conversation'
      link.href = source ? '/app/previous' : '/chat/previous'
      link.onclick = (event) => {
        event.preventDefault()
        history.pushState({}, '', link.href)
        document.querySelector('[role=textbox]').replaceChildren()
        const chat = document.querySelector('#chat')
        chat.innerHTML = source
          ? '<div id="old"><user-query></user-query><model-response>Earlier reply</model-response></div>'
          : '<div data-turn-key="old"><div data-testid="user-message"></div></div><div data-turn-key="old-hub-reply">Earlier reply</div>'
        chat.querySelector('user-query,[data-testid=user-message]').textContent = text
      }
      document.body.prepend(link)
    },
    { provider, text },
  )
  await page.locator('#sidebar').click()
}

async function confirmationChecks(popup) {
  const recent = async () =>
    popup.evaluate(async () => {
      const { value } = await chrome.runtime.sendMessage({ type: 'recent' })
      return value.groups[0]?.sites.find((s) => s.provider === 'claude')?.status
    })
  const events = async () =>
    popup.evaluate(async () => (await chrome.runtime.sendMessage({ type: 'logs' })).value)
  const modes = [
    'source',
    'pending',
    'redirect',
    'reload',
    'local',
    'list',
    'unpainted',
    'filesOnly',
    'substring',
  ]
  if (process.env.ASKEM_SLOW_TEST) modes.push('late')
  for (const mode of modes) {
    const previous = new Set(pages())
    const page = await ctx.newPage()
    await page.goto('https://gemini.google.com/app')
    await button(page, 'claude').click()
    const editor = page.locator('[role=textbox]')
    if (mode === 'pending') await page.evaluate(() => (window.coldGemini = true))
    if (mode === 'source') await editor.evaluate((e) => (e.onkeydown = (event) => event.preventDefault()))
    if (['late', 'filesOnly', 'substring'].includes(mode))
      await page.locator('input[type=file]').setInputFiles('tmp/e2e-files/image.png')
    const q = mode === 'filesOnly' ? '' : mode === 'list' ? '1. first\n2. second' : 'ok'
    const before = (await events()).filter((e) => e.event === 'dispatch').length
    if (mode === 'unpainted')
      await page.evaluate(
        () =>
          (window.renderedQuestion =
            '<div class="query-text-line" style="content-visibility:hidden"><span>ok</span><button>Ignore</button></div>'),
      )
    await send(page, q)
    const opened = () => pages().filter((p) => p !== page && !previous.has(p))
    if (mode === 'pending') {
      await page.locator('#askem-2 .bar[data-state=waiting]').waitFor({ timeout: 5000 })
      assert.match(await page.locator('#askem-2 .panel').textContent(), /等待当前页确认.*Claude/)
      assert.equal(opened().length, 0)
      await page.evaluate(() => window.acknowledge())
    }
    if (mode === 'source') {
      await sidebar(page, 'gemini', 'ok')
      await wait(750)
      assert.equal((await sent(page)).length, 0)
      assert.equal(
        (await events()).filter((e) => e.event === 'dispatch').length,
        before,
        'ignored Enter must not dispatch',
      )
      assert.equal(opened().length, 0)
    } else {
      await check(() => opened().some((p) => p.url().includes('claude.ai/chat/')), 'missing target')
      const [target] = opened()
      await target.waitForFunction(() => !!window.paintTurn, null, { polling: 100, timeout: 5000 })
      if (['redirect', 'filesOnly', 'substring'].includes(mode)) {
        await sidebar(
          target,
          'claude',
          mode === 'filesOnly' ? 'unrelated' : mode === 'substring' ? 'book a hotel' : 'ok',
        )
        await check(async () => (await recent()) === 'uncertain', 'wrong conversation accepted')
        assert.equal(await button(page, 'claude').isDisabled(), true)
        await page
          .locator('#askem-2 .panel .row[aria-label*="Claude"]:disabled')
          .waitFor({ state: 'attached', timeout: 3000 })
      } else {
        if (mode === 'reload') await page.reload()
        if (mode === 'local') await send(page, 'local only')
        if (mode === 'list')
          await target.evaluate(() => (window.renderedQuestion = '<ol><li>first</li><li>second</li></ol>'))
        await page.locator('#askem-2 .bar[data-state=sending]').waitFor({ timeout: 3000 })
        const row = page.locator('#askem-2 .panel .row[aria-label*="Claude"]')
        await row.waitFor({ state: 'attached', timeout: 3000 })
        if (mode === 'late') {
          await page
            .locator('#askem-2 .bar[data-state=waiting] [data-provider=claude][data-issue=waiting]')
            .waitFor({ timeout: 10000 })
          assert.ok((await row.textContent()).includes('等待页面确认'))
          await check(async () => (await recent()) === 'uncertain', 'timeout not saved', 150000)
          await page.reload()
          await page.locator('#askem-2 .bar[data-state=waiting]').waitFor({ timeout: 3000 })
          await page.locator('#askem-2 .more').click()
          await row.click({ timeout: 3000 })
          await check(
            async () => !(await target.evaluate(() => document.hidden)),
            'could not switch to candidate',
          )
        }
        await target.evaluate(() => window.paintTurn())
        await check(
          async () => (await recent()) === 'confirmed' && (await button(page, 'claude').isEnabled()),
          'missed ' + mode + ' confirmation',
        )
        assert.equal((await sent(target)).length, 1)
      }
    }
    for (const p of pages().filter((p) => !previous.has(p))) await p.close()
  }
  console.log('PASS source and target navigation, reload, solo follow-up, list evidence', modes)
}
async function chatgptFirstTurn(popup) {
  await ctx.addInitScript(() => {
    if (location.hostname === 'claude.ai') window.delayFirstTurn = true
  })
  const source = await ctx.newPage()
  await source.goto('https://chatgpt.com/')
  await button(source, 'claude').click()
  const previous = new Set(pages())
  await source.locator('button[type=submit]').evaluate((submit) => {
    submit.onclick = () => {
      // ChatGPT mounts the accepted prompt before it assigns the permanent URL.
      history.replaceState({}, '', '/c/local-chatgpt%3A12345678-1234-1234-1234-123456789abc')
      document.querySelector('[role=textbox]').innerHTML =
        '<p data-empty-paragraph="true"><span class="ProseMirror-widget" contenteditable="false" aria-hidden="true" inert>Suggested follow-up</span><br></p>'
      document.querySelector('#chat').innerHTML = '<div data-accepted-prompt-id="one">first</div>'
    }
  })
  await send(source, 'first')
  const opened = () => pages().filter((p) => !previous.has(p))
  await wait(650)
  assert.equal(opened().length, 0, 'dispatched on a provisional URL')
  await source.evaluate(() => {
    history.replaceState({}, '', '/c/permanent')
    document.querySelector('#chat').append(document.createElement('div'))
  })
  await check(() => opened().length === 1, 'lost first ChatGPT send during URL replacement', 3000)
  const [target] = opened()
  await target.waitForFunction(() => !!window.paintTurn, null, { polling: 100, timeout: 6000 })
  const logs = async () => {
    const { value } = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'logs' }))
    const trace = value.filter((e) => e.event === 'dispatch' && e.provider === 'chatgpt').at(-1).trace
    return value.filter((e) => e.trace === trace)
  }
  await check(async () => (await logs()).some((e) => e.event === 'turn_pending'), 'missing pending state')
  if (process.env.ASKEM_SLOW_TEST) await wait(47000)
  assert.ok(!(await logs()).some((e) => e.event === 'result'), 'empty editor alone cannot confirm delivery')
  await target.evaluate(() => window.paintTurn())
  await source.locator('#askem-2 .bar[data-state=success]').waitFor({ timeout: 5000 })
  assert.equal(opened().length, 1)
  assert.deepEqual(
    (await sent(target)).map((s) => s.q),
    ['first'],
  )
  assert.equal((await logs()).filter((e) => e.event === 'submit_click').length, 1)
  console.log('PASS first ChatGPT send waits for permanent conversation URL')
}
async function richListDrafts() {
  // The list is already structured in the editor before submission, unlike
  // the plain drafts that are reformatted only in the transcript below.
  for (const [url, target, html, expected] of [
    [
      'https://claude.ai/new',
      'chatgpt',
      '<ol><li>first</li><li>second</li></ol><ul><li>point</li></ul>',
      '1. first\n2. second\n• point',
    ],
    [
      'https://chatgpt.com/',
      'claude',
      '<p>Before</p><ol start="3"><li><p>one <strong>word</strong></p><ul><li><p>nested</p></li></ul></li>' +
        '<li value="8"><p>next</p></li></ol><p>After</p>',
      'Before\n3. one word\n  • nested\n8. next\nAfter',
    ],
    [
      'https://gemini.google.com/app',
      'chatgpt',
      '<ol><li data-list="ordered">A</li><li class="ql-indent-1" data-list="bullet">B</li>' +
        '<li data-list="ordered">C</li></ol><p>• literal</p>',
      '1. A\n  • B\n2. C\n• literal',
    ],
    [
      'https://claude.ai/new',
      'deepseek',
      '<p>Steps</p><p><br></p><ol reversed><li><p>A</p><p hidden>hidden</p></li><li>B</li></ol>' +
        '<ul><li hidden>hidden</li><li>Done</li></ul>',
      'Steps\n\n2. A\n1. B\n• Done',
    ],
  ]) {
    const source = await ctx.newPage()
    await source.goto(url)
    await button(source, target).click()
    const previous = new Set(pages())
    const editor = source.locator('[role=textbox]')
    await editor.evaluate((ed, html) => {
      ed.innerHTML = html
      ed.dispatchEvent(new InputEvent('input', { bubbles: true }))
    }, html)
    await editor.press('Enter')
    await source.locator('#askem-2 .bar[data-state=success]').waitFor({ timeout: 8000 })
    const opened = pages().filter((p) => !previous.has(p))
    assert.equal(opened.length, 1)
    assert.deepEqual(
      (await sent(opened[0])).map((s) => s.q.replaceAll('\u00a0', ' ')),
      [expected],
    )
  }
  console.log('PASS rich list markers, nested items and surrounding paragraphs in outgoing drafts')
}
async function sourceConfirmation() {
  for (const [url, question, rendered] of [
    [
      'https://gemini.google.com/app',
      'Compare these\n- first\n* second\nExplain why',
      '<p class="query-text-line">Compare these</p><ul><li>first</li><li>second</li></ul><p class="query-text-line">Explain why</p>',
    ],
    ['https://claude.ai/new', '1. first\n2. second', '<ol><li>first</li><li>second</li></ol>'],
  ]) {
    const previous = new Set(pages())
    const source = await ctx.newPage()
    await source.goto(url)
    await button(source, 'chatgpt').click()
    const gemini = url.includes('gemini')
    if (gemini) await button(source, 'claude').click()
    await source.evaluate((html) => (window.renderedQuestion = html), rendered)
    if (gemini) await send(source, question)
    else {
      await source.locator('[role=textbox]').fill(question)
      await source.locator('button[type=submit]').click()
    }
    await source.locator('#askem-2 .bar[data-state=success]').waitFor({ timeout: 8000 })
    const tabs = pages().filter((p) => !previous.has(p))
    assert.deepEqual(
      tabs.map((p) => new URL(p.url()).hostname).sort(),
      gemini ? ['chatgpt.com', 'claude.ai', 'gemini.google.com'] : ['chatgpt.com', 'claude.ai'],
    )
    for (const tab of tabs)
      assert.deepEqual(
        (await sent(tab)).map((s) => s.q),
        [question],
      )
  }
  console.log('PASS original drafts sent once despite Gemini bullets and Claude ordered lists')

  const source = await ctx.newPage()
  await source.goto('https://claude.ai/new')
  await button(source, 'chatgpt').click()
  const previous = new Set(pages())
  await source.locator('button[type=submit]').evaluate((send) => {
    // First Enter is ignored. The retry renders the turn before clearing the editor.
    send.onclick = () => {
      send.onclick = () => {
        history.pushState({}, '', '/chat/retry')
        document.querySelector('#chat').innerHTML =
          '<div data-turn-key="retry"><div data-testid="user-message">edited draft</div></div>'
      }
    }
  })
  await send(source, 'abandoned draft')
  await send(source, 'edited draft')
  const noDelivery = async () => {
    await wait(650)
    assert.deepEqual(
      pages().filter((p) => !previous.has(p)),
      [],
    )
  }
  await noDelivery()
  await source.evaluate(() => {
    document.querySelector('[role=textbox]').replaceChildren()
    document.querySelector('#chat').replaceChildren()
  })
  await noDelivery()
  const chat = source.locator('#chat')
  await chat.evaluate((el) => {
    el.innerHTML = ['old', 'retry']
      .map((id) => '<div data-turn-key="' + id + '"><div data-testid="user-message">formatted</div></div>')
      .join('')
  })
  await noDelivery()
  await chat.evaluate((el) => el.firstElementChild.remove())
  await noDelivery()
  // A single unrelated row still doesn't prove that the new draft was sent.
  await chat.locator('[data-testid=user-message]').evaluate((el) => (el.textContent = 'edited draft'))
  await source.locator('#askem-2 .bar[data-state=success]').waitFor({ timeout: 8000 })
  const targets = pages().filter((p) => !previous.has(p))
  assert.equal(targets.length, 1)
  assert.deepEqual(
    (await sent(targets[0])).map((s) => s.q),
    ['edited draft'],
  )
  console.log('PASS source edit cancels stale draft, empty composer and exactly one new turn required')
}
async function coldGemini(worker) {
  simulateColdGemini = true
  const claude = await ctx.newPage()
  await claude.goto('https://claude.ai/new')
  await claude.locator('button[type=submit]').evaluate((button) => (button.ariaLabel = 'Enviar mensaje'))
  await button(claude, 'chatgpt').click()
  await button(claude, 'gemini').click()
  const previous = new Set(ctx.pages())
  const opened = (host) => ctx.pages().find((p) => !previous.has(p) && p.url().startsWith(host))
  await claude.bringToFront()
  await worker.evaluate(async () => {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (active.url !== 'https://claude.ai/new') throw Error('Claude must be active before sending')
    globalThis.switches = []
    chrome.tabs.onActivated.addListener(({ tabId }) => globalThis.switches.push(tabId))
  })
  await send(claude, '6+7?', true)
  await check(
    () => opened('https://gemini.google.com/app') && opened('https://chatgpt.com/'),
    'missing target',
  )
  const target = opened('https://gemini.google.com/app')
  const gpt = opened('https://chatgpt.com/')
  await target.waitForFunction(() => !!window.hydrate, null, { polling: 100, timeout: 5000 })
  await target.locator('#askem-2 .bar').waitFor({ timeout: 4000 })
  await wait(1200)
  assert.equal(await target.evaluate(() => window.premature), 0, 'wrote to temporary Gemini editor')
  await target.evaluate(() => {
    window.hydrate()
    document.querySelector('button[type=submit]').ariaLabel = 'メッセージを送信'
  })
  await wait(650)
  assert.equal((await sent(target)).length, 0, 'sent before model selection initialized')
  await target.evaluate(() => window.loadMode())
  await target.locator('pending-request user-query').waitFor({ state: 'attached', timeout: 5000 })
  assert.ok(
    await worker.evaluate(async () =>
      (await chrome.tabs.query({ url: 'https://gemini.google.com/app' })).some((tab) => !tab.active),
    ),
  )
  const status = () => claude.locator('#askem-2 .panel [aria-label="切换到 Gemini"]').textContent()
  assert.ok(!(await status()).includes('原页已出现'))
  if (process.env.ASKEM_SLOW_TEST) {
    // Let the original 45 s confirmation limit expire while Gemini is pending.
    await wait(47000)
    assert.ok(!(await status()).includes('待确认'))
    assert.ok((await status()).includes('等待页面确认'))
  }
  await target.evaluate(() => window.acknowledge())
  await check(async () => (await status()).includes('原页已出现'), 'late Gemini turn not confirmed', 5000)
  assert.equal(await claude.locator('#askem-2 .bar').textContent(), '')
  await claude.locator('#askem-2 .bar[data-state="success"]').waitFor({ timeout: 2000 })
  assert.equal(await claude.locator('#askem-2 .bar [data-issue]').count(), 0)
  await claude.locator('#askem-2 .bar[data-state="idle"]').waitFor({ timeout: 4000 })
  const records = (kind) =>
    [...archive].filter(([k]) => k.includes('/' + kind + '/')).map(([, v]) => JSON.parse(v))
  const answers = () =>
    records('turns').filter((m) => m.turn.question === '6+7?' && m.turn.answer === 'Answer')
  await check(() => new Set(answers().map((m) => m.thread.provider)).size === 3, 'missing archived answer')
  assert.ok(answers().every((m) => m.v === 3 && !m.capturedAt && !('group' in m)))
  const prompts = [...archive].filter(
    ([k, v]) => k.includes('/media/') && JSON.parse(v).payload?.text === '6+7?',
  )
  assert.equal(prompts.length, 3)
  for (const [key, v] of prompts) {
    const prompt = JSON.parse(v)
    assert.ok(!('targets' in prompt) && !('id' in prompt.payload))
    const root = key.split('/media/')[0]
    assert.ok(root.startsWith('v3/' + prompt.thread.provider + '/'))
    assert.deepEqual(
      prompt.payload.files.map((f) => archive.get(root + '/assets/' + f.sha)?.length),
      [400000, 8],
    )
  }
  for (const page of [claude, gpt, target]) {
    const attempts = await sent(page)
    assert.deepEqual(
      attempts.map((t) => t.q),
      ['6+7?'],
    )
    assert.deepEqual(attempts[0].sizes, [400000, 8])
  }
  assert.deepEqual(await worker.evaluate(() => globalThis.switches), [])
  assert.deepEqual(await target.evaluate(() => window.phases), ['start', 'response'])
  assert.deepEqual(await claude.evaluate(() => window.phases), [])
  console.log(
    'PASS cold Gemini, no tab switch, Claude to both targets, two attachments and three archived answers',
  )
}
async function standaloneArchive(popup) {
  const recent = () =>
    popup.evaluate(async () => (await chrome.runtime.sendMessage({ type: 'recent' })).value.groups)
  const before = await recent()
  const p = await ctx.newPage()
  await p.goto('https://claude.ai/new')
  await button(p, 'gemini').waitFor()
  await send(p, 'solo files', true)
  const items = (id, kind) =>
    [...archive].filter(
      ([key, bytes]) => key.includes('/' + kind + '/') && JSON.parse(bytes).thread.id === id,
    )
  const solo = (await sent(p))[0].id
  await check(
    () => items(solo, 'turns').length === 1 && items(solo, 'media').length === 1,
    'missing single-site archive',
  )
  const [inputPath, input] = items(solo, 'media')[0]
  const root = inputPath.split('/media/')[0]
  const refs = JSON.parse(input).payload.files
  assert.equal(refs.length, 2)
  await check(
    () => refs.every((f) => archive.get(root + '/assets/' + f.sha)?.length === f.size),
    'missing original input files',
  )
  assert.deepEqual(await recent(), before, 'archive created a local group')
  const url = 'https://gemini.google.com/app/loaded'
  const earlier =
    '<div id="first"><user-query>repeat</user-query><model-response>first</model-response></div>'
  const later = '<div id="last"><user-query>repeat</user-query><model-response>last</model-response></div>'
  const middle =
    '<div id="middle"><user-query>middle</user-query><model-response>map<single-image><div><div><button><img alt="map" src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTestImage1234&s"></button></div></div></single-image></model-response></div>'
  const turns = () => items('loaded', 'turns').map(([, bytes]) => JSON.parse(bytes))
  const visit = async () => {
    await p.goto(url)
    await p.locator('#chat').evaluate((node, markup) => (node.innerHTML = markup), middle + later)
  }
  await visit()
  await check(
    () => turns().length === 2 && items('loaded', 'media').length === 1,
    'failed to archive loaded history and map',
  )
  const [mediaKey, media] = items('loaded', 'media')[0]
  const prefix = mediaKey.split('/media/')[0]
  const asset = prefix + '/assets/' + JSON.parse(media).file.sha
  await check(() => archive.has(asset), 'map bytes missing')
  assert.equal(JSON.parse(media).via, 'download')
  assert.deepEqual(archive.get(asset), mapPNG)
  assert.ok(!JSON.stringify(turns()).includes('ANd9GcTestImage1234'))
  assert.deepEqual(await sent(p), [])
  await p.locator('#chat').evaluate((node, markup) => (node.innerHTML = markup), earlier + middle)
  await check(() => turns().some((r) => r.turn.key === 'middle' && r.previous === 'first'), 'missed overlap')
  assert.equal(new Set(turns().map((r) => r.turn.key)).size, 3)
  const removed = items('loaded', 'turns').find(([, bytes]) => JSON.parse(bytes).turn.key === 'last')[0]
  archive.delete(removed)
  archive.delete(asset)
  const start = writes.length
  const checked = probes.length
  await visit()
  await check(() => archive.has(removed) && archive.has(asset), 'did not repair missing turn and image')
  const cloud = p.locator('#askem-2 .cloud')
  const summary = p.locator('#askem-2 .archive')
  await p.locator('#askem-2 .cloud[data-phase=synced]').waitFor()
  await cloud.click()
  await summary.waitFor()
  assert.match(await summary.innerText(), /完整归档 2 \/ 2 轮/)
  assert.match(await summary.innerText(), /新增 2 项/)
  await p.keyboard.press('Escape')
  await wait(800)
  assert.ok(probes.slice(checked).includes(mediaKey), 'did not verify previously archived media')
  assert.deepEqual(
    writes
      .slice(start)
      .filter((k) => k.startsWith(prefix))
      .sort(),
    [removed, asset].sort(),
  )
  const stable = writes.length
  await visit()
  await wait(1400)
  assert.equal(
    writes.slice(stable).filter((k) => k.startsWith(prefix)).length,
    0,
    'unchanged visit uploaded again',
  )
  await p.locator('#askem-2 .cloud[data-phase=synced]').waitFor()
  assert.doesNotMatch(await summary.textContent(), /新增/)
  const beforeRetry = probes.length
  await p.locator('#askem-2 .more').click()
  await summary.locator('.archive-recheck').click()
  await check(() => probes.slice(beforeRetry).includes(removed), 'recheck skipped the current chat')
  await p.locator('#askem-2 .cloud[data-phase=synced]').waitFor()
  await p.keyboard.press('Escape')
  // Leave stale DOM mounted for longer than the settling delay.
  await p.evaluate(() => {
    history.pushState({}, '', '/app/another')
    document.title = 'Another'
  })
  await wait(1650)
  assert.equal(items('another', 'turns').length, 0, 'old DOM crossed a thread switch')
  assert.notEqual(await cloud.getAttribute('data-phase'), 'synced')
  await p
    .locator('#chat')
    .evaluate(
      (node) =>
        (node.innerHTML =
          '<div id="q"><user-query>new question</user-query><model-response data-is-streaming="true">in progress</model-response></div>'),
    )
  await wait(900)
  assert.equal(await cloud.getAttribute('data-phase'), 'streaming')
  await p.locator('model-response').evaluate((node) => {
    node.removeAttribute('data-is-streaming')
    node.textContent = 'new complete'
  })
  await check(
    () => items('another', 'turns').some(([, bytes]) => JSON.parse(bytes).turn.answer === 'new complete'),
    'missing final reply',
  )
  assert.ok(
    items('another', 'turns').every(([, bytes]) => JSON.parse(bytes).turn.question === 'new question'),
  )
  await p.goto('https://chatgpt.com/c/icons')
  await p.locator('#chat').evaluate((node) => {
    node.innerHTML =
      '<div data-accepted-prompt-id="id">links</div><div data-chatgpt-assistant-response>text<a data-testid="chatgpt-citation" href="https://example.com/post?private=123"><img alt="logo"></a></div>'
  })
  await check(() => items('icons', 'turns').length === 1, 'missing ChatGPT answer')
  const icons = JSON.parse(items('icons', 'turns')[0][1]).turn
  assert.equal(icons.parts.length, 1)
  assert.equal(icons.parts[0].href, 'https://example.com/post')
  await p.goto('https://chatgpt.com/c/private?temporary-chat=true')
  await p.locator('#chat').evaluate((node) => {
    node.innerHTML =
      '<div data-accepted-prompt-id="id">private</div><div data-chatgpt-assistant-response>hidden</div>'
  })
  await wait(1400)
  assert.equal(items('private', 'turns').length, 0)
  await p.close()
  console.log(
    'PASS standalone attachments, loaded history, overlap, repair and dedup, SPA isolation, final reply, citation icons, temporary chat',
  )
}

async function archiveIsolation(popup) {
  const connection = async () =>
    popup.evaluate(async () => (await chrome.runtime.sendMessage({ type: 'archiveSettings' })).value)
  const before = await connection()
  assert.ok(before.paired && before.destination && !before.token)
  const config = await ctx.newPage()
  await config.goto(new URL('/archive.html', popup.url()).href)
  const source = await ctx.newPage()
  await source.goto('https://claude.ai/new')
  await button(source, 'chatgpt').click()
  blocked = true
  await send(source, 'queued for first server')
  await check(async () => (await connection()).pending > 0, 'no pending first-server writes')
  await config.reload()
  await config.locator('#connected').waitFor()
  config.once('dialog', (dialog) => dialog.accept())
  await config.locator('#disconnect').click()
  await config.locator('#connect').waitFor({ timeout: 4000 })
  assert.equal((await connection()).pending, 0)
  const off = await ctx.newPage()
  await off.goto('https://claude.ai/new')
  await button(off, 'chatgpt').click()
  await send(off, 'private while off', true)
  await off.locator('#askem-2 .bar[data-state=success]').waitFor({ timeout: 9000 })
  assert.equal(await off.locator('#askem-2 .cloud').getAttribute('data-phase'), 'off')
  assert.ok(await off.locator('#askem-2 .cloud').isHidden())
  assert.equal(await off.locator('#askem-2 .bar').getByRole('button').count(), 6)
  assert.equal((await off.locator('#askem-2 .bar').boundingBox()).width, 173)
  assert.equal(await off.locator('#askem-2 .archive').textContent(), '自动归档已关闭')
  assert.equal((await connection()).pending, 0)
  blocked = false
  archive.clear()
  await config.bringToFront()
  await config.locator('#endpoint').fill('https://second.workers.dev')
  await config.locator('#token').fill(credential)
  await config.locator('#submit').click()
  await config.locator('#connected').waitFor({ timeout: 4500 })
  const after = await connection()
  assert.ok(after.destination !== before.destination && after.paired)
  await wait(1400)
  assert.equal(archive.size, 0, 'replayed earlier content to the new server')
  await send(off, 'after explicit opt-in')
  await check(
    () => [...archive.values()].some((v) => v.toString().includes('after explicit opt-in')),
    'missing follow-up on second server',
  )
  const records = [...archive.values()].map((v) => v.toString()).join(' ')
  assert.ok(records.includes('after explicit opt-in'))
  assert.ok(records.includes('private while off'), 'loaded history should archive on next visit')
  assert.ok(!records.includes('queued for first server'))
  assert.ok(![...archive.keys()].some((k) => k.includes('/assets/')))
  console.log('PASS disconnect with pending writes, attachment delivery while off, no cross-server replay')
}
try {
  const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'))
  worker.on('console', (m) => console.log('worker', m.text().slice(0, 200)))
  const popup = await ctx.newPage()
  await popup.goto('chrome-extension://' + new URL(worker.url()).host + '/popup.html')
  await languages(popup)
  assert.equal(await popup.locator('#state').innerText(), '未开启')
  const [config] = await Promise.all([ctx.waitForEvent('page'), popup.locator('#state').click()])
  await config.locator('#config').setInputFiles({
    name: 'writer.private.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ origin: 'https://fixture.workers.dev', token: credential })),
  })
  await config.waitForFunction(
    () => document.querySelector('#endpoint').value === 'https://fixture.workers.dev',
    null,
    { timeout: 4000 },
  )
  await config.locator('#submit').click()
  await config
    .locator('#connected')
    .waitFor({ timeout: 6500 })
    .catch(async (err) => {
      console.log('setup error', await config.locator('#error').innerText())
      throw err
    })
  // An already paired v2 connection cannot silently start saving single chats.
  await worker.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const request = indexedDB.open('askem-2')
      request.onsuccess = () => resolve(request.result)
    })
    const tx = db.transaction('destination', 'readwrite')
    const store = tx.objectStore('destination')
    const req = store.get('active')
    req.onsuccess = () => {
      const old = req.result
      delete old.automatic
      store.put(old, 'active')
    }
    await new Promise((resolve) => (tx.oncomplete = resolve))
    db.close()
  })
  await config.reload()
  await config.locator('#enable').waitFor({ timeout: 5000 })
  const optIn = await ctx.newPage()
  await optIn.goto('https://chatgpt.com/c/optin')
  await optIn.locator('#chat').evaluate((node) => {
    node.innerHTML =
      '<div data-accepted-prompt-id="x">pre-consent</div><div data-chatgpt-assistant-response>testing</div>'
  })
  await wait(1100)
  assert.equal(probes.length, 0, 'unapproved scope was accessed')
  await optIn.close()
  await config.locator('#enable').click()
  await config.locator('#enable').waitFor({ state: 'hidden', timeout: 4500 })
  await config.close()
  await popup.reload()
  await popup.getByText('已配对').waitFor({ timeout: 9000 })
  const choices = popup.locator('#choices')
  assert.equal(await choices.textContent(), '')
  assert.equal(await choices.getByRole('button').count(), 5)
  const defaultClaude = choices.getByRole('button', { name: 'Claude' })
  await defaultClaude.click()
  assert.equal(await defaultClaude.getAttribute('aria-pressed'), 'true')
  await providerOrdering(popup)
  await defaultClaude.click()
  assert.equal(await defaultClaude.getAttribute('aria-pressed'), 'false')
  await positionControls(popup)
  const solo = await ctx.newPage()
  await solo.goto('https://chatgpt.com/')
  await button(solo, 'claude').waitFor()
  await send(solo, 'unrelated private conversation')
  await solo.locator('#askem-2 .bar .quick:disabled').waitFor({ timeout: 4500 })
  assert.equal(await solo.locator('#askem-2 .bar .toggle:disabled').count(), 4)
  await action(solo, '投递和归档').click()
  assert.match(await solo.locator('#askem-2 .panel').textContent(), /没有可同发的关联对话/)
  await wait(1000)
  await solo.close()
  const source = await ctx.newPage()
  await source.goto('https://claude.ai/new')
  await button(source, 'chatgpt').waitFor({ timeout: 5000 })
  await iconBar(source)
  await button(source, 'chatgpt').click()
  await button(source, 'gemini').click()
  await send(source, 'first question', true)
  await check(() => pages().length === 3, 'targets did not open')
  await source.locator('#askem-2 .bar[data-state="sending"]').waitFor({ timeout: 5000 })
  const animation = () =>
    source.locator('#askem-2 .rim').evaluate((e) => getComputedStyle(e, '::before').animationName)
  assert.equal(await animation(), 'trace-edge')
  assert.equal(await source.locator('#askem-2 .more svg circle').count(), 3)
  await source.emulateMedia({ reducedMotion: 'reduce' })
  await check(async () => (await animation()) === 'none', 'reduced motion ignored')
  await source.emulateMedia({ reducedMotion: 'no-preference' })
  await source
    .locator('#askem-2 .bar[data-state="waiting"] [data-provider=gemini][data-issue=waiting]')
    .waitFor({ timeout: 14000 })
  assert.equal(await source.locator('#askem-2 .bar [data-issue]').count(), 1)
  await source.locator('#askem-2 .more[aria-description="查看 Gemini 进度"]').click({ timeout: 14000 })
  await action(source, '切换到 Gemini').click()
  await check(
    async () => (await Promise.all(pages().map(sent))).every((x) => x?.[0]?.sizes),
    'delivery timeout',
  )
  for (const p of pages()) assert.deepEqual((await sent(p))[0].sizes, [400000, 8])
  const g = pages().find((p) => p.url().startsWith('https://chatgpt.com'))
  const m = pages().find((p) => p.url().startsWith('https://gemini.google.com'))
  await wait(1800)
  await send(g, 'only on GPT')
  await wait(700)
  assert.equal((await sent(source)).length, 1)
  assert.equal((await sent(m)).length, 1)
  await button(g, 'claude').click()
  await button(g, 'gemini').click()
  await send(g, 'next')
  await check(
    async () => (await sent(m)).length === 2 && (await sent(source)).length === 2,
    'forwarding follow-up failed',
  )
  await wait(1700)
  assert.equal(pages().length, 3)
  assert.equal((await sent(g)).length, 3)
  await m.bringToFront()
  assert.equal(await button(m, 'chatgpt').isEnabled(), true)
  assert.equal(await button(m, 'claude').isEnabled(), true)
  for (const provider of ['deepseek', 'manus']) {
    const target = button(m, provider)
    assert.ok(await target.isDisabled())
    assert.match(await target.getAttribute('aria-description'), /未关联/)
  }
  const lastTip = await action(m, '上次组合').getAttribute('aria-description')
  assert.match(lastTip, /ChatGPT/)
  assert.match(lastTip, /Claude/)
  await action(m, '上次组合').click()
  assert.equal(await m.locator('#askem-2 .bar .toggle[aria-pressed=true]').count(), 2)
  await send(m, 'reverse via Gemini')
  await check(async () => (await sent(source)).length === 3 && (await sent(g)).length === 4, 'reverse failed')
  await wait(800)
  await m.locator('[role=textbox]').fill('draft')
  await source.bringToFront()
  await button(source, 'gemini').click()
  await send(source, 'leave draft intact')
  await wait(3000)
  assert.equal(await m.locator('[role=textbox]').innerText(), 'draft')
  assert.equal(await source.locator('#askem-2 .more').getAttribute('aria-description'), '请检查投递')
  assert.equal(await source.locator('#askem-2 .panel .status.unsent').textContent(), '未发送')
  assert.equal((await sent(m)).length, 3)
  assert.equal(await source.locator('#chat button').count(), 0)
  await source
    .locator('#askem-2 .bar[data-state="error"] [data-provider=gemini][data-issue=error]')
    .waitFor({ timeout: 3000 })
  await g
    .locator('#askem-2 .bar[data-state=error] .more[aria-description="归档失败，等待重试"]')
    .waitFor({ timeout: 4000 })
  assert.equal(await g.locator('#askem-2 .cloud').getAttribute('data-phase'), 'failed')
  assert.match(await g.locator('#askem-2 .archive').textContent(), /HTTP 503/)
  assert.equal(await g.locator('#askem-2 .bar [data-issue]').count(), 0)
  const queue = await worker.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const req = indexedDB.open('askem-2')
      req.onsuccess = () => resolve(req.result)
    })
    const tx = db.transaction(['outbox', 'attempts'])
    const all = (name) =>
      new Promise((resolve) => {
        const r = tx.objectStore(name).getAll()
        r.onsuccess = () => resolve(r.result)
      })
    const [jobs, attempts] = await Promise.all([all('outbox'), all('attempts')])
    return {
      assets: jobs.filter((j) => j.key.includes('/assets/')).length,
      messages: jobs.filter((j) => j.key.includes('/turns/')).length,
      attempts: attempts.map((x) => x.result?.outcome),
    }
  })
  assert.equal(queue.assets, 6)
  assert.equal(queue.attempts.filter((x) => x === 'confirmed').length, 6)
  assert.equal(queue.attempts.filter((x) => x === 'unsent').length, 1)
  assert.ok(queue.messages >= 10)
  assert.equal(archive.size, 0)
  blocked = false
  await popup.reload()
  await popup.locator('#recent-list [data-provider=gemini][data-status=unsent]').waitFor({ timeout: 4000 })
  await popup.locator('#flush').click()
  await check(
    async () => (await popup.locator('#state').textContent()) === '已配对',
    'retry did not finish',
    18000,
  )
  await g.locator('#askem-2 .bar[data-state="idle"]').waitFor({ timeout: 5000 })
  assert.equal([...archive.keys()].filter((k) => k.includes('/assets/')).length, 6)
  const messages = [...archive].filter(([k]) => k.includes('/turns/')).map(([, v]) => JSON.parse(v))
  assert.ok(messages.length >= 10)
  assert.equal(messages.filter((x) => x.turn.question === 'only on GPT').length, 1)
  assert.equal(messages.filter((x) => x.turn.question.includes('unrelated')).length, 1)
  assert.equal(messages.filter((x) => x.turn.question === 'reverse via Gemini').length, 3)
  // Export a real download and check that no content, labels, URLs or secrets are present.
  const exported = popup.waitForEvent('download', { timeout: 8000 })
  await popup.locator('#export').click()
  const download = await exported
  assert.match(download.suggestedFilename(), /^askem-logs-.*\.json$/)
  const rawLog = readFileSync(await download.path(), 'utf8')
  const { entries, archive: status } = JSON.parse(rawLog)
  assert.equal(status.pending, 0)
  const has = (event) => entries.filter((e) => e.event === event)
  assert.equal(has('result').filter((e) => e.outcome === 'confirmed').length, 6)
  assert.equal(has('result').filter((e) => e.reason === 'draft').length, 1)
  assert.ok(has('archive_failure').some((e) => e.http === 503))
  assert.ok(has('upload_started').some((e) => e.files === 2))
  assert.ok(has('submit_intent').length >= 5)
  assert.ok(has('target_connected').some((e) => e.ms >= 0 && e.trace?.length === 8))
  for (const token of [
    credential,
    'first question',
    'only on GPT',
    'photo.png',
    'document.pdf',
    'private conversation',
    'https://',
    'Bearer ',
    ...pages().map((p) => new URL(p.url()).pathname.split('/').pop()),
  ]) {
    assert.equal(rawLog.includes(token), false, 'diagnostic data leaked')
  }
  const clear = popup.locator('#clear')
  await clear.click()
  await popup.getByRole('button', { name: '确认清空日志' }).click()
  await popup.reload()
  await popup.getByText('0 条', { exact: true }).waitFor({ timeout: 4000 })
  assert.equal(await popup.locator('#state').textContent(), '已配对')
  console.log('PASS sanitized Chrome download and log-only clear', entries.length)
  // Clearing local routing never triggers any remote membership lookup.
  assert.equal(
    [...archive.keys()].some((k) => k.includes('/members/') || k.endsWith('/membership')),
    false,
  )
  const removed = await popup.evaluate(async () => {
    const recent = await chrome.runtime.sendMessage({ type: 'recent' })
    return chrome.runtime.sendMessage({ type: 'removeRecent', group: recent.value.groups[0].id })
  })
  assert.equal(removed.value.groups.length, 0)
  await source.locator('#askem-2 .more').click()
  await check(() => button(source, 'gemini').isDisabled(), 'deleted group restored from backup')
  assert.equal(await source.locator('#askem-2 .group-title').count(), 0)
  assert.equal((await sent(g)).length, 4)
  assert.equal((await sent(source)).length, 4)
  assert.equal((await sent(m)).length, 3)
  // Recreate a Gemini native segmented control directly under the editor, including its inner span.
  await m.bringToFront()
  await m.evaluate(() => {
    const form = document.querySelector('form')
    form.style =
      'position:fixed;top:42%;left:50%;transform:translateX(-50%);width:min(600px,80vw);background:white'
    const control = document.createElement('button')
    control.id = 'switch'
    control.innerHTML = '<span>Chat / Spark</span>'
    form.after(control)
    control.style =
      'position:fixed;left:50%;transform:translateX(-50%);top:' +
      (form.getBoundingClientRect().bottom + 10) +
      'px;'
  })
  const slot = (p) => p.locator('#askem-2').getAttribute('data-slot')
  await check(async () => (await slot(m)) === 'above', 'failed to avoid native switch')
  const occupied = await m.locator('#switch').boundingBox()
  const floating = await m.locator('.bar').boundingBox()
  assert.ok(floating.y + floating.height < occupied.y)
  await m.evaluate(() => {
    const other = document.querySelector('#switch').cloneNode(true)
    other.id = 'top-switch'
    other.style.top = document.querySelector('form').getBoundingClientRect().top - 48 + 'px'
    document.body.append(other)
  })
  await check(async () => (await slot(m)) === 'bottom-right', 'both sides occupied, expected corner')
  const corner = await m.locator('.bar').boundingBox()
  assert.ok(Math.abs(corner.x + corner.width + 10 - m.viewportSize().width) < 1)
  assert.ok(Math.abs(corner.y + corner.height + 10 - m.viewportSize().height) < 1)
  await m.evaluate(() => document.querySelector('#switch').remove())
  await check(async () => (await slot(m)) === 'below', 'did not return to freed space')
  const theme = async (p, selector) =>
    p.locator(selector).evaluate((el) => getComputedStyle(el).backgroundColor)
  const light = 'rgb(255, 255, 255)',
    dark = 'rgb(10, 10, 10)'
  const expectBar = async (color) => {
    const tint = color === dark ? 'rgba(48, 48, 50, 0.66)' : 'rgba(255, 255, 255, 0.59)'
    await check(async () => (await theme(m, '.bar')) === tint, 'unexpected bar theme ' + color, 4000)
    const halo = await m.locator('.bar .light span').evaluate((e) => getComputedStyle(e).backgroundImage)
    assert.equal(halo.includes('22px 16px'), color === dark)
  }
  const expectPopup = async (color) => {
    const surface = color === light ? 'rgb(239, 245, 251)' : 'rgb(28, 36, 48)'
    await check(async () => (await theme(popup, 'body')) === surface, 'unexpected popup theme', 4000)
    assert.equal(await popup.locator('.brand').evaluate((e) => getComputedStyle(e).display), 'flex')
    assert.equal(await theme(popup, 'main section:first-child h2'), 'rgba(0, 0, 0, 0)')
    const track = color === light ? 'rgb(8, 123, 245)' : 'rgb(22, 134, 255)'
    await check(async () => (await theme(popup, '#toggle .track')) === track, 'unexpected switch theme')
    assert.equal(
      await popup.locator('#toggle .track').evaluate((e) => getComputedStyle(e, '::after').backgroundColor),
      'rgb(255, 255, 255)',
    )
  }
  await m.emulateMedia({ colorScheme: 'dark' })
  await expectBar(dark)
  await m.evaluate(() => document.body.classList.add('light-theme'))
  await expectBar(light)
  await m.evaluate(() => document.body.classList.replace('light-theme', 'dark-theme'))
  await expectBar(dark)
  await popup.emulateMedia({ colorScheme: 'dark' })
  await expectPopup(dark)
  await popupThemes(popup, m)
  await expectBar(dark)
  await popup.getByRole('radio', { name: '浅色' }).check()
  await expectPopup(light)
  await expectBar(light)
  await popup.reload()
  await popup.getByRole('radio', { name: '浅色', checked: true }).waitFor({ timeout: 4000 })
  await expectPopup(light)
  await m.evaluate(() => document.body.classList.replace('dark-theme', 'light-theme'))
  await popup.getByRole('radio', { name: '深色' }).check()
  await expectBar(dark)
  await m.locator('.more').click()
  assert.equal(await m.locator('.panel').evaluate((e) => getComputedStyle(e).colorScheme), 'dark')
  assert.equal(await theme(m, '.panel'), await theme(m, '.bar'))
  await check(
    () =>
      m.locator('.panel').evaluate((e) => getComputedStyle(e).backdropFilter.includes('#askem-panel-bevel')),
    'menu bevel missing',
  )
  await m.keyboard.press('Escape')
  await popup.getByRole('radio', { name: '自动' }).check()
  await expectBar(light)
  await expectPopup(dark)
  await m.evaluate(() => {
    document.body.classList.remove('light-theme')
    document.documentElement.dataset.mode = 'light'
  })
  await expectBar(light)
  await m.evaluate(() => (document.documentElement.dataset.mode = 'dark'))
  await expectBar(dark)
  await m.evaluate(() => {
    delete document.documentElement.dataset.mode
    document.documentElement.classList.add('light')
  })
  await expectBar(light)
  console.log('PASS live page/system theme, popup overrides, persistence and menu')
  await m.bringToFront()
  await m.setViewportSize({ width: 340, height: 430 })
  await check(async () => {
    const r = await m.locator('.bar').boundingBox()
    return r && r.x >= 0 && r.x + r.width <= 340
  }, 'compact bar clipped')
  console.log('PASS below/above/bottom-right collision, return and narrow viewport')
  await coldGemini(worker)
  const { value: coldLogs } = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'logs' }))
  const coldTrace = coldLogs.find((e) => e.event === 'editor_wait' && e.provider === 'gemini')?.trace
  assert.ok(coldTrace)
  const steps = coldLogs.filter((e) => e.trace === coldTrace && e.provider === 'gemini')
  assert.ok(steps.some((e) => e.event === 'editor_found' && e.editorReplaced))
  assert.equal(steps.filter((e) => e.event === 'submit_click').length, 1)
  assert.ok(steps.some((e) => e.event === 'turn_pending'))
  assert.ok(steps.some((e) => e.event === 'result' && e.outcome === 'confirmed'))
  await extendedSites(worker)
  await recentConversations(popup)
  await removedInFlight(popup)
  assert.deepEqual(routingReads, [])
  await renamedClaudeImage(popup)
  await standaloneArchive(popup)
  await archiveIsolation(popup)
  await sourceConfirmation()
  await richListDrafts()
  await chatgptFirstTurn(popup)
  await confirmationChecks(popup)
  assert.deepEqual(errors, [])
  console.log('PASS MV3 simulated sites', queue)
} catch (err) {
  console.log(
    'all',
    ctx.pages().map((p) => p.url()),
    await ctx
      .serviceWorkers()[0]
      ?.evaluate(async () => {
        const db = await new Promise((r) => {
          const q = indexedDB.open('askem-2')
          q.onsuccess = () => r(q.result)
        })
        return Promise.all(
          [...db.objectStoreNames].map(
            (n) =>
              new Promise((r) => {
                const tx = db.transaction(n)
                const q = tx.objectStore(n).getAll()
                q.onsuccess = () =>
                  r([n, q.result.map((x) => [x.result, x.bytes?.size, x.key, x.provider, x.tab])])
              }),
          ),
        )
      })
      .then(JSON.stringify),
  )
  for (const p of pages())
    console.log(
      p.url(),
      await sent(p).catch(() => ''),
      await p
        .evaluate(() => document.querySelector('#askem-2')?.shadowRoot?.textContent.slice(-160))
        .catch(() => ''),
    )
  throw err
} finally {
  await ctx.close()
  server.close()
}
