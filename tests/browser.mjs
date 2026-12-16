import { chromium } from 'playwright'
import { resolve } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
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
const credential = '7'.repeat(64)
let blocked = true
async function cloud(req, res) {
  const url = new URL(req.url, 'https://localhost')
  const key = url.pathname.slice(1)
  if (req.headers.authorization !== 'Bearer ' + credential) {
    res.writeHead(401)
    res.end()
    return
  }
  if (key === 'health') {
    res.writeHead(204)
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
let simulateColdGemini = false
const server = createServer({ key: readFileSync('tmp/e2e-files/local.key'), cert }, (req, res) => {
  if (req.headers.host?.includes('workers.dev')) return cloud(req, res)
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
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
const path = resolve('.output/chrome-mv3')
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
async function coldGemini(worker) {
  simulateColdGemini = true
  const claude = await ctx.newPage()
  await claude.goto('https://claude.ai/new')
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
  await target.evaluate(() => window.hydrate())
  await wait(650)
  assert.equal((await sent(target)).length, 0, 'sent before model selection initialized')
  await target.evaluate(() => window.loadMode())
  await target.locator('pending-request user-query').waitFor({ state: 'attached', timeout: 5000 })
  assert.ok(
    await worker.evaluate(async () =>
      (await chrome.tabs.query({ url: 'https://gemini.google.com/app' })).some((tab) => !tab.active),
    ),
  )
  const status = () => claude.locator('#askem-2 .panel .row').filter({ hasText: 'Gemini' }).textContent()
  assert.ok(!(await status()).includes('原页已出现'))
  if (process.env.ASKEM_SLOW_TEST) {
    // Let the original 45 s confirmation limit expire while Gemini is pending.
    await wait(47000)
    assert.ok(!(await status()).includes('待确认'))
    assert.ok((await status()).includes('等待页面确认'))
  }
  await target.evaluate(() => window.acknowledge())
  await check(async () => (await status()).includes('原页已出现'), 'late Gemini turn not confirmed', 5000)
  const records = (kind) =>
    [...archive].filter(([k]) => k.includes('/' + kind + '/')).map(([, v]) => JSON.parse(v))
  const answers = () =>
    records('messages').filter((m) => m.turn.question === '6+7?' && m.turn.answer === 'Answer')
  await check(() => new Set(answers().map((m) => m.thread.provider)).size === 3, 'missing archived answer')
  const groups = new Set(answers().map((m) => m.group))
  assert.equal(groups.size, 1)
  const broadcasts = records('broadcasts').filter((b) => b.payload.text === '6+7?')
  assert.equal(broadcasts.length, 1)
  assert.deepEqual(broadcasts[0].targets, ['chatgpt', 'gemini'])
  assert.deepEqual(
    broadcasts[0].payload.files.map((file) => archive.get('assets/' + file.sha)?.length),
    [400000, 8],
  )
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
try {
  const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'))
  worker.on('console', (m) => console.log('worker', m.text().slice(0, 200)))
  const popup = await ctx.newPage()
  await popup.goto('chrome-extension://' + new URL(worker.url()).host + '/popup.html')
  await popup.locator('#config').setInputFiles({
    name: 'test.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ARCHIVE_KEY: credential })),
  })
  await popup.getByText('已配对').waitFor({ timeout: 9000 })
  const solo = await ctx.newPage()
  await solo.goto('https://chatgpt.com/')
  await button(solo, 'claude').waitFor()
  await send(solo, 'unrelated private conversation')
  await solo.close()
  const source = await ctx.newPage()
  await source.goto('https://claude.ai/new')
  await button(source, 'chatgpt').waitFor({ timeout: 5000 })
  await button(source, 'chatgpt').click()
  await button(source, 'gemini').click()
  await send(source, 'first question', true)
  await check(() => pages().length === 3, 'targets did not open')
  await source.getByText('查看 Gemini ↗', { exact: true }).click({ timeout: 14000 })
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
  await m.getByText('上次组合', { exact: true }).click()
  await send(m, 'reverse via Gemini')
  await check(async () => (await sent(source)).length === 3 && (await sent(g)).length === 4, 'reverse failed')
  await wait(800)
  await m.locator('[role=textbox]').fill('draft')
  await source.bringToFront()
  await button(source, 'gemini').click()
  await send(source, 'leave draft intact')
  await wait(3000)
  assert.equal(await m.locator('[role=textbox]').innerText(), 'draft')
  assert.equal((await sent(m)).length, 3)
  assert.equal(await source.locator('#chat button').count(), 0)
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
      assets: jobs.filter((j) => j.key.startsWith('assets/')).length,
      messages: jobs.filter((j) => j.key.includes('/messages/')).length,
      attempts: attempts.map((x) => x.result?.outcome),
    }
  })
  assert.equal(queue.assets, 2)
  assert.equal(queue.attempts.filter((x) => x === 'confirmed').length, 6)
  assert.equal(queue.attempts.filter((x) => x === 'unsent').length, 1)
  assert.ok(queue.messages >= 10)
  assert.equal(archive.size, 0)
  blocked = false
  await popup.reload()
  await popup.locator('#flush').click()
  await check(
    async () => (await popup.locator('#state').textContent()) === '已配对',
    'retry did not finish',
    18000,
  )
  assert.equal([...archive.keys()].filter((k) => k.startsWith('assets/')).length, 2)
  const messages = [...archive].filter(([k]) => k.includes('/messages/')).map(([, v]) => JSON.parse(v))
  assert.ok(messages.length >= 10)
  assert.equal(messages.filter((x) => x.turn.question === 'only on GPT').length, 1)
  assert.equal(messages.filter((x) => x.turn.question.includes('unrelated')).length, 0)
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
  // Verify that another profile can reconstruct the group exclusively from cloud objects.
  await worker.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const r = indexedDB.open('askem-2')
      r.onsuccess = () => resolve(r.result)
    })
    const tx = db.transaction(['groups', 'members'], 'readwrite')
    tx.objectStore('members').clear()
    tx.objectStore('groups').clear()
    await new Promise((resolve) => {
      tx.oncomplete = resolve
    })
    db.close()
  })
  await source.locator('#askem-2 .more').click()
  await check(async () => (await source.locator('.panel button').count()) === 2, 'cloud restore')
  await check(
    async () =>
      await worker.evaluate(async () => {
        const db = await new Promise((resolve) => {
          const r = indexedDB.open('askem-2')
          r.onsuccess = () => resolve(r.result)
        })
        const r = db.transaction('members').objectStore('members').count()
        return new Promise((resolve) => {
          r.onsuccess = () => {
            db.close()
            resolve(r.result === 3)
          }
        })
      }),
    'missing remote membership',
  )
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
    dark = 'rgb(34, 34, 37)'
  const expectBar = (color) =>
    check(async () => (await theme(m, '.bar')) === color, 'unexpected bar theme ' + color, 4000)
  const expectPopup = (color) =>
    check(async () => (await theme(popup, 'body')) === color, 'unexpected popup theme', 4000)
  await m.emulateMedia({ colorScheme: 'dark' })
  await expectBar(dark)
  await m.evaluate(() => document.body.classList.add('light-theme'))
  await expectBar(light)
  await m.evaluate(() => document.body.classList.replace('light-theme', 'dark-theme'))
  await expectBar(dark)
  await popup.emulateMedia({ colorScheme: 'dark' })
  await expectPopup(dark)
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
  assert.equal(await theme(m, '.panel'), dark)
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
