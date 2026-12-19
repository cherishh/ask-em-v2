import { thumbnailId, thumbnailURL } from '../src/shared/thumbnail'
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

it('only accepts exact Google thumbnail IDs, never arbitrary page URLs', () => {
  const id = 'tbn:ANd9GcTestImage1234'
  const url = 'https://encrypted-tbn0.gstatic.com/images?q=' + id + '&s'
  expect(thumbnailId(url)).toEqual(id)
  expect(thumbnailURL(id)).toEqual(url)
  for (const src of [
    url + '&next=secret',
    url.replace('.com/', '.com.example/'),
    url.replace('/images', '/other'),
    url.replace('https:', 'http:'),
  ]) {
    expect(thumbnailId(src)).toBeUndefined()
  }
  for (const invalid of [id + '/hello', id + '?path', 'https://example.org', 'tbn:1', id + '\n'])
    expect(thumbnailURL(invalid)).toBeUndefined()
})
