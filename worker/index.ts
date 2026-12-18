// A single private archive per deployment. Only immutable, checksum-verified writes.
const utf8 = new TextEncoder()
const digest = (value: string) => crypto.subtle.digest('SHA-256', utf8.encode(value))
const response = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })
const valid =
  /^(?:assets\/[a-f0-9]{64}|(?:threads|groups)\/[a-f0-9-]{32,64}\/(?:membership|(?:members|broadcasts|events|messages)\/[a-f0-9-]{32,64}))$/

const root = 'v2/(?:chatgpt|claude|gemini|deepseek|manus)/'
const object = new RegExp('^' + root + '[a-f0-9]{64}/(?:prompts|messages|media|assets)/[a-f0-9]{64}$')
const directory = new RegExp(
  '^(?:v2/|' + root + '(?:[a-f0-9]{64}/(?:(?:prompts|messages|media|assets)/)?)?)$',
)

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const key = url.pathname.slice(1)
    const writing = request.method === 'PUT' || key === 'health'
    if (!env.WRITE_TOKEN || !env.READ_TOKEN || env.WRITE_TOKEN.length < 24 || env.READ_TOKEN.length < 24)
      return response(503)
    const [given, write, read] = await Promise.all([
      digest(request.headers.get('Authorization') ?? ''),
      digest('Bearer ' + env.WRITE_TOKEN),
      digest('Bearer ' + env.READ_TOKEN),
    ])
    if (crypto.subtle.timingSafeEqual(write, read)) return response(503)
    if (!crypto.subtle.timingSafeEqual(given, writing ? write : read)) return response(401)
    if (key === 'health' && request.method === 'GET') return response(204)
    if (request.method === 'GET' && key === 'list') {
      const prefix = url.searchParams.get('prefix') ?? ''
      if (
        !directory.test(prefix) &&
        !/^(?:groups|threads|assets)\/(?:[a-f0-9-]{32,64}\/(?:members\/|messages\/|broadcasts\/|events\/)?)?$/.test(
          prefix,
        )
      )
        return response(400)
      const page = await env.ARCHIVE.list({
        prefix,
        cursor: url.searchParams.get('cursor') ?? undefined,
        limit: 200,
      })
      return Response.json(
        { keys: page.objects.map((o) => o.key), cursor: page.truncated ? page.cursor : null },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    }
    if (!valid.test(key) && !object.test(key)) return response(404)
    if (request.method === 'GET') {
      const obj = await env.ARCHIVE.get(key)
      if (!obj) return response(404)
      return new Response(obj.body, {
        headers: {
          'Content-Type': key.includes('assets/') ? 'application/octet-stream' : 'application/json',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store',
          'Content-Disposition': 'attachment',
          'X-Content-SHA256': obj.customMetadata?.sha ?? '',
        },
      })
    }
    if (request.method !== 'PUT') return response(405)
    const sha = request.headers.get('X-Content-SHA256') ?? ''
    const asset = key.includes('assets/')
    if (!/^[a-f0-9]{64}$/.test(sha) || ((asset || key.startsWith('v2/')) && !key.endsWith(sha)))
      return response(400)
    const length = Number(request.headers.get('Content-Length') ?? -1)
    if (length < 0 || length > (asset ? 25 : 2) * 1024 * 1024) return response(413)
    const prior = await env.ARCHIVE.head(key)
    if (prior) return response(prior.customMetadata?.sha === sha ? 204 : 409)
    try {
      const object = await env.ARCHIVE.put(key, request.body, {
        onlyIf: { etagDoesNotMatch: '*' },
        sha256: sha,
        customMetadata: { sha },
      })
      if (object) return response(201)
      const current = await env.ARCHIVE.head(key)
      return response(current?.customMetadata?.sha === sha ? 204 : 409)
    } catch (err) {
      if (err instanceof Error && /checksum|digest/i.test(err.message)) return response(422)
      console.error({ event: 'archive-write-error', kind: asset ? 'asset' : 'record' })
      return response(503)
    }
  },
} satisfies ExportedHandler<Env>
