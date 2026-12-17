import { expect, it } from 'vitest'
import { archiveOrigin, permission, validToken } from '../src/shared/endpoint'
it('requests only one canonical archive origin', () => {
  expect(permission('https://Example.test/')).toEqual({ origins: ['https://example.test/*'] })
  for (const raw of [
    'http://example.test',
    'https://evil.test/path',
    'https://u:p@example.test',
    'https://example.test?token=x',
    'https://example.test/#test',
    'https://*.example.test',
    'https://*',
    'https://%2a.example.test',
    'https://example.test:8123',
    'https://x.test\\@example.test',
  ]) {
    expect(() => archiveOrigin(raw)).toThrow()
  }
  expect(validToken('A'.repeat(64))).toBe(true)
  expect(validToken('A'.repeat(32) + '\nfoo')).toBe(false)
})
