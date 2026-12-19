// A single private archive per deployment. Only immutable, checksum-verified writes.
const utf8 = new TextEncoder()
const digest = (value: string) => crypto.subtle.digest('SHA-256', utf8.encode(value))
const response = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })
const provider = '(?:chatgpt|claude|gemini|deepseek|manus)'
const hash = '[a-f0-9]{64}'
const root = 'v3/' + provider + '/' + hash + '/'
const object = new RegExp('^' + root + '(?:turns|media|assets)/' + hash + '$')
const directory = new RegExp('^v3/(?:' + provider + '/(?:' + hash + '/(?:(?:turns|media|assets)/)?)?)?$')
// Let already queued writes drain before an existing user opts in.
const pending = new RegExp(
  '^v2/' + provider + '/' + hash + '/(?:prompts|messages|media|assets)/' + hash + '$',
)

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const key = url.pathname.slice(1)
    const writing = request.method === 'PUT' || request.method === 'HEAD' || key === 'health'
    if (!env.WRITE_TOKEN || !env.READ_TOKEN || env.WRITE_TOKEN.length < 24 || env.READ_TOKEN.length < 24)
      return response(503)
    const [given, write, read] = await Promise.all([
      digest(request.headers.get('Authorization') ?? ''),
      digest('Bearer ' + env.WRITE_TOKEN),
      digest('Bearer ' + env.READ_TOKEN),
    ])
    if (crypto.subtle.timingSafeEqual(write, read)) return response(503)
    if (!crypto.subtle.timingSafeEqual(given, writing ? write : read)) return response(401)
    if (key === 'health' && request.method === 'GET') {
      const health = response(204)
      health.headers.set('X-Archive-Version', '3')
      return health
    }
    if (request.method === 'GET' && key === 'list') {
      const prefix = url.searchParams.get('prefix') ?? ''
      if (!directory.test(prefix)) return response(400)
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
    if (!object.test(key) && !(request.method === 'PUT' && pending.test(key))) return response(404)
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
          'X-Captured-At': obj.customMetadata?.at ?? String(obj.uploaded.getTime()),
        },
      })
    }
    if (request.method !== 'PUT' && request.method !== 'HEAD') return response(405)
    const sha = request.headers.get('X-Content-SHA256') ?? ''
    const asset = key.includes('/assets/')
    if (!/^[a-f0-9]{64}$/.test(sha) || !key.endsWith(sha)) return response(400)
    if (request.method === 'HEAD') {
      const prior = await env.ARCHIVE.head(key)
      if (!prior) return response(404)
      return response(prior.customMetadata?.sha === sha ? 204 : 409)
    }
    const length = Number(request.headers.get('Content-Length') ?? -1)
    if (length < 0 || length > (asset ? 25 : 2) * 1024 * 1024) return response(413)
    const captured = request.headers.get('X-Captured-At') ?? ''
    const at = /^\d{13}$/.test(captured) ? captured : String(Date.now())
    try {
      const stored = await env.ARCHIVE.put(key, request.body, {
        onlyIf: { etagDoesNotMatch: '*' },
        sha256: sha,
        httpMetadata: asset ? undefined : { contentType: 'application/json' },
        customMetadata: { sha, at },
      })
      if (stored) return response(201)
      const current = await env.ARCHIVE.head(key)
      return response(current?.customMetadata?.sha === sha ? 204 : 409)
    } catch (err) {
      if (err instanceof Error && /checksum|digest/i.test(err.message)) return response(422)
      console.error({ event: 'archive-write-error', kind: asset ? 'asset' : 'record' })
      return response(503)
    }
  },
} satisfies ExportedHandler<Env>
