// Never turn a pasted URL into a wildcard permission or send a token through a redirect.
export function archiveOrigin(input: string) {
  const raw = input.trim()
  if (!/^https:\/\/[^/?#@*%\\\s]+\/?$/i.test(raw)) throw Error('endpoint')
  const url = new URL(raw)
  if (url.username || url.password || url.port || !/^[a-z0-9.-]+[a-z0-9]$/i.test(url.hostname))
    throw Error('endpoint')
  return url.origin
}
export function permission(origin: string) {
  return { origins: [archiveOrigin(origin) + '/*'] }
}
export function validToken(value: string) {
  return typeof value === 'string' && /^[A-Za-z0-9._~+/-]{24,512}={0,2}$/.test(value)
}
