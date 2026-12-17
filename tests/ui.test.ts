import { setLanguage } from '../src/i18n'
import { describe, expect, it } from 'vitest'
import { groupTitle, nativeTitle, relativeTime } from '../src/shared/conversations'
import { sanitize, reasonCode, type Diagnostic } from '../src/shared/log'
import { overlaps, relativePoint, sharedPosition, spots, type Position } from '../src/shared/placement'
import { orderedProviders, providers } from '../src/shared/model'

it('keeps the saved order, ignores removed or duplicate sites and appends new sites', () => {
  expect(orderedProviders()).toEqual(providers)
  expect(orderedProviders(['manus', 'claude', 'manus', 'retired'])).toEqual([
    'manus',
    'claude',
    'chatgpt',
    'gemini',
    'deepseek',
  ])
})

describe('toolbar placement', () => {
  const screen = { left: 0, top: 0, width: 1658, height: 913 }
  const root = { left: 643, top: 425, width: 660, height: 230 }
  const bar = { width: 207, height: 38 }
  it('keeps a single or matching legacy position and falls back to auto on conflicts', () => {
    const custom: Position = { mode: 'custom', point: { x: 0.4, y: 0.5 } }
    expect(sharedPosition([])).toEqual({ mode: 'auto' })
    expect(sharedPosition([custom])).toEqual(custom)
    expect(sharedPosition([custom, { ...custom }])).toEqual(custom)
    expect(sharedPosition([custom, { mode: 'top-left' }])).toEqual({ mode: 'auto' })
    expect(sharedPosition([custom, { mode: 'custom', point: { x: 1, y: 1 } }])).toEqual({ mode: 'auto' })
  })
  it('avoids the two native Gemini controls when the composer grows', () => {
    for (const height of [64, 118, 230]) {
      const composer = { ...root, height }
      const control = { left: 914, top: root.top + height + 12, width: 118, height: 40 }
      const candidates = spots(composer, bar, screen)
      expect(overlaps(candidates[0]!, control)).toBe(true)
      const free = candidates.find((r) => !overlaps(r, control))
      expect(free?.slot).toBe('above')
      expect(candidates.every((r) => !overlaps(r, composer))).toBe(true)
    }
  })
  it('uses exactly one fallback after checking below and above, even on wide screens', () => {
    const available = spots(root, bar, screen)
    expect(available.map((r) => r.slot)).toEqual(['below', 'above', 'bottom-right'])
    expect(available[2]).toMatchObject({ left: 1441, top: 865 })
    expect(
      spots({ ...root, top: 0, height: screen.height, width: 360 }, bar, screen).map((r) => r.slot),
    ).toEqual(['bottom-right'])
  })
  it('clamps a drop and pins corners inside an offset visual viewport', () => {
    const screen = { left: 33, top: 11, width: 480, height: 640 }
    const point = relativePoint({ ...bar, left: -390, top: 1800 }, screen)
    expect(point).toEqual({ x: 0, y: 1 })
    expect(spots(root, bar, screen, { mode: 'custom', point })[0]).toMatchObject({ left: 43, top: 603 })
    expect(spots(root, bar, screen, { mode: 'bottom-left' })[0]).toMatchObject({ left: 43, top: 603 })
    expect(spots(root, bar, screen, { mode: 'top-right' })[0]).toMatchObject({ left: 296, top: 21 })
  })
  it('restores proportional placement and retains the chosen side when it fits', () => {
    const box = { ...bar, left: 370, top: 250 }
    const point = relativePoint(box, screen)
    expect(spots(root, bar, screen, { mode: 'custom', point })[0]).toMatchObject(box)
    expect(spots(root, bar, screen, { mode: 'above' })[0]?.slot).toBe('above')
    expect(spots({ ...root, top: 12 }, bar, screen, { mode: 'above' })[0]?.slot).toBe('below')
    expect(spots(root, bar, screen, { mode: 'below' })[0]?.slot).toBe('below')
    expect(spots(root, bar, { ...screen, width: 155 }, { mode: 'custom', point })).toEqual([])
  })
  it('moves a corner above an overlapping input and stays inside the visual viewport', () => {
    const viewport = { left: 10, top: 50, width: 350, height: 400 }
    const composer = { left: 20, top: 315, width: 320, height: 115 }
    const available = spots(composer, { width: 218, height: 38 }, viewport)
    expect(available.at(-1)?.slot).toBe('bottom-right')
    for (const r of available) {
      expect(overlaps(r, composer)).toBe(false)
      expect(r.top).toBeGreaterThanOrEqual(60)
      expect(r.left).toBeGreaterThanOrEqual(20)
      expect(r.left + r.width).toBeLessThanOrEqual(350)
      expect(r.top + r.height).toBeLessThanOrEqual(440)
    }
  })
})
describe('diagnostic boundary', () => {
  it('copies only the fixed metadata fields and shortens the extension-generated correlation ID', () => {
    const entry = {
      event: 'submit_intent',
      trace: 'a081412a-d04f-4d61-b038-b7ea5939298f',
      targets: ['claude', 'gemini', 'arbitrary'],
      provider: 'chatgpt',
      name: 'confidential.pdf',
      draft: 'secret',
      secret: 'bearer-token',
      ms: 7.5,
      files: 1,
      url: 'https://chatgpt.com/c/private',
      error: 'secret',
      raw: { secret: 'sensitive' },
    } as Diagnostic
    expect(sanitize(entry)).toEqual({
      event: 'submit_intent',
      trace: 'a081412a',
      provider: 'chatgpt',
      targets: ['claude', 'gemini'],
      ms: 8,
      files: 1,
    })
  })
  it('drops arbitrary strings and nested objects in known fields', () => {
    expect(sanitize({ event: 'not-an-event' } as unknown as Diagnostic)).toBeUndefined()
    expect(
      sanitize({
        event: 'target_failed',
        provider: 'private chat',
        reason: 'unsafe',
        trace: 'hello',
        ms: 'secret',
        files: {},
      } as unknown as Diagnostic),
    ).toEqual({ event: 'target_failed' })
    expect(reasonCode(new Error('目标已有草稿，已保留'))).toBe('draft')
    expect(reasonCode('unexpected request URL')).toBe('unknown')
  })
})

describe('recent conversations', () => {
  it('uses a native title without the site brand or placeholder', () => {
    expect(nativeTitle('  关于一首歌   - Claude  ')).toBe('关于一首歌')
    expect(nativeTitle('ChatGPT — 生图')).toBe('生图')
    expect(nativeTitle('Google Gemini')).toBeUndefined()
    expect(nativeTitle('New chat - DeepSeek')).toBeUndefined()
    expect(nativeTitle('https://claude.ai/chat/abc')).toBeUndefined()
    expect(nativeTitle('A - B')).toBe('A - B')
  })
  it('uses the first site as a fallback and distinguishes elapsed minutes from hours', () => {
    setLanguage('zh-CN')
    expect(groupTitle({ id: 'group', members: {}, primary: 'claude', last: [] })).toBe('Claude 对话')
    expect(relativeTime(0, 45000)).toBe('刚刚')
    expect(relativeTime(0, 120000)).toMatch(/^2\s*分钟前$/)
    expect(relativeTime(0, 3600000)).toMatch(/^1\s*小时前$/)
    setLanguage('auto')
  })
})
