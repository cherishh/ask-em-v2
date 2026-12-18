import { afterEach, expect, it, vi } from 'vitest'
import { showRewriteNote } from '../src/background/upgrade'

afterEach(() => vi.unstubAllGlobals())

function browser(legacy = false) {
  const state = {}
  const create = vi.fn().mockResolvedValue({})
  const local = {
    get: vi.fn(async () => state),
    set: vi.fn(async (value) => Object.assign(state, value)),
    getBytesInUse: vi.fn(async (key) => (legacy && key === 'ask-em-local-state' ? 128 : 0)),
  }
  vi.stubGlobal('chrome', {
    runtime: { getManifest: () => ({ version: '0.4.1' }), getURL: (path: string) => path },
    storage: { local },
    tabs: { create },
  })
  return { local, create }
}

it('opens the rewrite note once for direct upgrades even without saved v1 settings', async () => {
  const { create, local } = browser()
  const update = { reason: 'update', previousVersion: '0.1.14' } as const
  await showRewriteNote(update)
  await showRewriteNote(update)
  expect(create).toHaveBeenCalledExactlyOnceWith({ url: '/upgrade.html' })
  expect(local.getBytesInUse).not.toHaveBeenCalled()
})

it('reaches users who already moved from v1 without reading their old data', async () => {
  const { create, local } = browser(true)
  await showRewriteNote({ reason: 'update', previousVersion: '0.3.0' })
  await showRewriteNote({ reason: 'update', previousVersion: '0.4.0' })
  expect(create).toHaveBeenCalledTimes(1)
  expect(local.get).not.toHaveBeenCalledWith('ask-em-local-state')
})

it('skips installs, Chrome updates, same-version reloads and ordinary v2 users', async () => {
  const { create, local } = browser(true)
  await showRewriteNote({ reason: 'install' })
  await showRewriteNote({ reason: 'chrome_update' })
  await showRewriteNote({ reason: 'update', previousVersion: '0.4.1' })
  expect(create).not.toHaveBeenCalled()
  expect(local.get).not.toHaveBeenCalled()
  const fresh = browser()
  await showRewriteNote({ reason: 'update', previousVersion: '0.4.0' })
  expect(fresh.create).not.toHaveBeenCalled()
})
