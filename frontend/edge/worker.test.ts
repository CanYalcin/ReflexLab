// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

import { STATIC_SECURITY_HEADERS, UNITY_BROTLI_ASSETS, UNITY_BROTLI_CACHE_CONTROL } from './staticHeaders'
import worker, { withStaticSecurityHeaders, type WorkerEnv } from './worker'

// Fake, test-only values. The upstream (Render) and the assets binding are mocked.
const UPSTREAM = 'https://reflexlab-api-test.onrender.com'
const SECRET = 'test-only-proxy-secret-0123456789abcdef'
const PUBLIC = 'https://reflextest.canyalcin.work'

function setup(asset: () => Response = () => html(200, '<!doctype html><title>ReflexTest</title>')) {
  const upstream = vi.fn(async () =>
    new Response('{"status":"ok"}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
  )
  vi.stubGlobal('fetch', upstream)
  const assets = { fetch: vi.fn(async () => asset()) }
  const env: WorkerEnv = { API_ORIGIN: UPSTREAM, PROXY_AUTH_SECRET: SECRET, ASSETS: assets }
  return { env, upstream, assets }
}

function html(status: number, body: string | null, headers: Record<string, string> = {}) {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, must-revalidate', ...headers },
  })
}

const request = (path: string, init: RequestInit = {}) =>
  new Request(`${PUBLIC}${path}`, { ...init, headers: { 'CF-Connecting-IP': '203.0.113.7', ...init.headers } })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('API routes (run_worker_first: /api, /api/*)', () => {
  it.each(['/api', '/api/auth/me', '/api/sessions?limit=20', '/api/unknown/route'])(
    '%s goes to the proxy, never to the assets',
    async (path) => {
      const { env, upstream, assets } = setup()

      await worker.fetch(request(path), env)

      expect(assets.fetch).not.toHaveBeenCalled()
      expect(upstream).toHaveBeenCalledTimes(1)
      expect((upstream.mock.calls[0] as unknown as [string])[0]).toBe(`${UPSTREAM}${path}`)
    },
  )

  it('keeps the proxy behaviour: secret and client IP set, response not cached, no static page headers', async () => {
    const { env, upstream } = setup()

    const response = await worker.fetch(request('/api/auth/me', { headers: { 'X-ReflexLab-Proxy-Secret': 'guess' } }), env)

    const sent = new Headers((upstream.mock.calls[0] as unknown as [string, RequestInit])[1].headers)
    expect(sent.get('X-ReflexLab-Proxy-Secret')).toBe(SECRET)
    expect(sent.get('X-ReflexLab-Client-IP')).toBe('203.0.113.7')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.has('Content-Security-Policy')).toBe(false) // a JSON API response
  })

  it('fails closed without bindings: no API_ORIGIN or secret means 503 and no request', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { env, upstream } = setup()

    const response = await worker.fetch(request('/api/auth/me'), { ...env, API_ORIGIN: '' })

    expect(response.status).toBe(503)
    expect(upstream).not.toHaveBeenCalled()
  })
})

describe('everything else (only when no static file matched)', () => {
  it.each(['/play', '/history/abc', '/login', '/apix', '/missing.js'])(
    '%s is answered by the assets binding (SPA fallback), never by the proxy',
    async (path) => {
      const { env, upstream, assets } = setup()

      const response = await worker.fetch(request(path), env)

      expect(upstream).not.toHaveBeenCalled()
      expect(assets.fetch).toHaveBeenCalledTimes(1)
      expect((assets.fetch.mock.calls[0] as unknown as [Request])[0].url).toBe(`${PUBLIC}${path}`)
      expect(response.status).toBe(200)
      expect(await response.text()).toContain('<title>ReflexTest</title>')
    },
  )

  it('adds the static security headers that _headers cannot add to Worker responses', async () => {
    const { env } = setup()

    const response = await worker.fetch(request('/play'), env)

    for (const [name, value] of Object.entries(STATIC_SECURITY_HEADERS)) {
      expect(response.headers.get(name)).toBe(value)
    }
    expect(response.headers.get('Strict-Transport-Security')).not.toMatch(/includeSubDomains|preload/)
  })

  it('keeps the asset status, body and caching headers', async () => {
    const response = withStaticSecurityHeaders(html(200, 'page', { ETag: '"abc"' }))

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=0, must-revalidate')
    expect(response.headers.get('ETag')).toBe('"abc"')
    expect(response.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
    expect(await response.text()).toBe('page')
  })

  it('passes a 304 revalidation through without a body', async () => {
    const { env } = setup(() => new Response(null, { status: 304, headers: { ETag: '"abc"' } }))

    const response = await worker.fetch(request('/play', { headers: { 'If-None-Match': '"abc"' } }), env)

    expect(response.status).toBe(304)
    expect(response.body).toBeNull()
  })
})

// The pre-compressed Unity files (run_worker_first: their three exact paths). Node's Response ignores
// encodeBody, so a recording Response subclass captures the init each response is built with; the
// real runtime's bytes are checked in deploy/unityBrotliRuntime.test.ts.
describe('pre-compressed Unity files (run_worker_first: their three exact paths)', () => {
  const BROTLI_BYTES = new Uint8Array([0x1b, 0x2f, 0x00, 0xf8, 0xa5, 0x40, 0x00, 0xff, 0x0d, 0x0a, 0x00, 0x80])
  const ETAG = '"7c4d4b279580cd7371cc29cae7c530e3"'

  /** What the assets binding returns for a .br file (with whatever _headers added). */
  function brotliAsset(init: { status?: number; body?: Uint8Array | null; headers?: Record<string, string> } = {}) {
    const { status = 200, body = BROTLI_BYTES, headers = {} } = init
    return () =>
      new Response(body === null ? null : body.slice(), {
        status,
        headers: { 'Content-Type': 'application/octet-stream', ETag: ETAG, 'Content-Length': String(BROTLI_BYTES.length), ...headers },
      })
  }

  function recordInits() {
    const inits: Array<ResponseInit & { encodeBody?: string }> = []
    class RecordingResponse extends Response {
      constructor(body?: BodyInit | null, init?: ResponseInit) {
        super(body, init)
        if (init) inits.push(init)
      }
    }
    vi.stubGlobal('Response', RecordingResponse)
    return inits
  }

  const paths = Object.entries(UNITY_BROTLI_ASSETS)

  it('covers exactly the three production .br files', () => {
    expect(paths).toEqual([
      ['/unity/Build/ReflexLab.framework.js.br', 'application/javascript'],
      ['/unity/Build/ReflexLab.data.br', 'application/octet-stream'],
      ['/unity/Build/ReflexLab.wasm.br', 'application/wasm'],
    ])
  })

  it.each(paths)('%s: the stored bytes unchanged, Content-Encoding: br, Content-Type %s', async (path, contentType) => {
    const { env, upstream, assets } = setup(brotliAsset())
    const inits = recordInits()

    const response = await worker.fetch(request(path), env)

    expect(upstream).not.toHaveBeenCalled()
    expect(assets.fetch).toHaveBeenCalledTimes(1)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Encoding')).toBe('br')
    expect(response.headers.get('Content-Type')).toBe(contentType)
    expect(response.headers.get('Cache-Control')).toBe(UNITY_BROTLI_CACHE_CONTROL)
    expect(response.headers.get('ETag')).toBe(ETAG)
    expect(response.headers.has('Content-Length')).toBe(false) // the runtime's job, never set by code
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(BROTLI_BYTES)
    expect(inits.at(-1)?.encodeBody).toBe('manual')
  })

  it('sends the request itself to the assets binding (method, URL, conditional headers)', async () => {
    const { env, assets } = setup(brotliAsset())

    await worker.fetch(request('/unity/Build/ReflexLab.wasm.br', { headers: { 'If-None-Match': ETAG } }), env)

    const sent = (assets.fetch.mock.calls[0] as unknown as [Request])[0]
    expect(sent.url).toBe(`${PUBLIC}/unity/Build/ReflexLab.wasm.br`)
    expect(sent.method).toBe('GET')
    expect(sent.headers.get('If-None-Match')).toBe(ETAG)
  })

  it('adds the static security headers', async () => {
    const { env } = setup(brotliAsset())

    const response = await worker.fetch(request('/unity/Build/ReflexLab.framework.js.br'), env)

    for (const [name, value] of Object.entries(STATIC_SECURITY_HEADERS)) expect(response.headers.get(name)).toBe(value)
  })

  it('replaces whatever encoding headers the binding carries with the fixed ones', async () => {
    const { env } = setup(brotliAsset({ headers: { 'Content-Type': 'application/x-brotli', 'Content-Encoding': 'gzip', 'Cache-Control': 'no-cache' } }))

    const response = await worker.fetch(request('/unity/Build/ReflexLab.data.br'), env)

    expect(response.headers.get('Content-Encoding')).toBe('br')
    expect(response.headers.get('Content-Type')).toBe('application/octet-stream')
    expect(response.headers.get('Cache-Control')).toBe(UNITY_BROTLI_CACHE_CONTROL)
  })

  it('passes a 304 revalidation through without a body, keeping the ETag', async () => {
    const { env } = setup(brotliAsset({ status: 304, body: null }))
    const inits = recordInits()

    const response = await worker.fetch(request('/unity/Build/ReflexLab.data.br', { headers: { 'If-None-Match': ETAG } }), env)

    expect(response.status).toBe(304)
    expect(response.body).toBeNull()
    expect(response.headers.get('ETag')).toBe(ETAG)
    expect(response.headers.get('Strict-Transport-Security')).toBe(STATIC_SECURITY_HEADERS['Strict-Transport-Security'])
    expect(inits.at(-1)?.encodeBody).toBe('manual')
  })

  it('answers HEAD with the same headers and no body', async () => {
    const { env, assets } = setup(brotliAsset({ body: null }))

    const response = await worker.fetch(request('/unity/Build/ReflexLab.wasm.br', { method: 'HEAD' }), env)

    expect((assets.fetch.mock.calls[0] as unknown as [Request])[0].method).toBe('HEAD')
    expect(response.status).toBe(200)
    expect(response.body).toBeNull()
    expect(response.headers.get('Content-Encoding')).toBe('br')
    expect(response.headers.get('Content-Type')).toBe('application/wasm')
  })

  it('never labels the SPA fallback page (a missing file) as Brotli', async () => {
    const { env } = setup()
    const inits = recordInits()

    const response = await worker.fetch(request('/unity/Build/ReflexLab.data.br'), env)

    expect(response.status).toBe(200)
    expect(response.headers.has('Content-Encoding')).toBe(false)
    expect(response.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
    expect(await response.text()).toContain('<title>ReflexTest</title>')
    expect(inits.some((init) => init.encodeBody === 'manual')).toBe(false)
  })

  it.each([404, 405, 500])('passes a %s from the binding through as an ordinary asset response', async (status) => {
    const { env } = setup(brotliAsset({ status, body: new Uint8Array([0x6e, 0x6f]), headers: { 'Content-Type': 'text/plain' } }))

    const response = await worker.fetch(request('/unity/Build/ReflexLab.wasm.br'), env)

    expect(response.status).toBe(status)
    expect(response.headers.has('Content-Encoding')).toBe(false)
    expect(response.headers.get('Content-Type')).toBe('text/plain')
  })

  it.each([
    '/unity/Build/ReflexLab.loader.js',
    '/unity/Build/ReflexLab.data',
    '/unity/Build/ReflexLab.framework.js',
    '/unity/Build/Other.br',
    '/unity/Build/nested/ReflexLab.data.br',
    '/unity/Build/ReflexLab.data.br/',
    '/assets/ReflexLab.data.br',
    '/UNITY/BUILD/REFLEXLAB.DATA.BR',
  ])('leaves %s to the ordinary asset handling: no Brotli label, no manual encoding', async (path) => {
    const { env, assets } = setup(() => new Response('plain', { status: 200, headers: { 'Content-Type': 'text/javascript' } }))
    const inits = recordInits()

    const response = await worker.fetch(request(path), env)

    expect(assets.fetch).toHaveBeenCalledTimes(1)
    expect(response.headers.has('Content-Encoding')).toBe(false)
    expect(response.headers.get('Content-Type')).toBe('text/javascript')
    expect(inits.some((init) => init.encodeBody === 'manual')).toBe(false)
    expect(response.headers.get('Content-Security-Policy')).toBe(STATIC_SECURITY_HEADERS['Content-Security-Policy'])
  })

  it('keeps /api paths with the same file name on the proxy', async () => {
    const { env, upstream, assets } = setup(brotliAsset())

    await worker.fetch(request('/api/unity/Build/ReflexLab.data.br'), env)

    expect(assets.fetch).not.toHaveBeenCalled()
    expect(upstream).toHaveBeenCalledTimes(1)
  })
})
