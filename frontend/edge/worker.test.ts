// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

import { STATIC_SECURITY_HEADERS } from './staticHeaders'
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
