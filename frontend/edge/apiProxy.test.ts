// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  CLIENT_IP_HEADER,
  handleApiRequest,
  MAX_REQUEST_BODY_BYTES,
  PROXY_SECRET_HEADER,
  setCookieValues,
  UNAVAILABLE_DETAIL,
  type FetchLike,
  type ProxyEnv,
} from './apiProxy'

// Fake, test-only values. No request ever leaves the process: fetch is always mocked.
const UPSTREAM = 'https://reflexlab-api-test.onrender.com'
const UPSTREAM_HOST = 'reflexlab-api-test.onrender.com'
const SECRET = 'test-only-proxy-secret-0123456789abcdef'
const ENV: ProxyEnv = { API_ORIGIN: UPSTREAM, PROXY_AUTH_SECRET: SECRET }
const PUBLIC = 'https://reflextest.canyalcin.work'
const CLIENT_IP = '203.0.113.7'

type Captured = { url: string; init: RequestInit }

function browser(path: string, init: RequestInit & { ip?: string | null } = {}): Request {
  const { ip = CLIENT_IP, ...rest } = init
  const headers = new Headers(rest.headers)
  if (ip !== null) headers.set('CF-Connecting-IP', ip)
  return new Request(`${PUBLIC}${path}`, { ...rest, headers })
}

const jsonResponse = (status: number, body: unknown, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

/** A mocked upstream that records every call and answers with `answer()`. */
function upstream(answer: () => Response | Promise<Response> = () => jsonResponse(200, { ok: true })) {
  const calls: Captured[] = []
  const fetchImpl: FetchLike = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return answer()
  })
  return { fetchImpl, calls }
}

const forwarded = (call: Captured) => new Headers(call.init.headers)

/** Everything a browser could see in a response: status line data, headers and body. */
async function visible(response: Response): Promise<string> {
  return [...response.headers].map(([k, v]) => `${k}: ${v}`).join('\n') + '\n' + (await response.text())
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('configuration (fail closed)', () => {
  it.each([
    ['API_ORIGIN missing', { PROXY_AUTH_SECRET: SECRET }],
    ['API_ORIGIN empty', { API_ORIGIN: '', PROXY_AUTH_SECRET: SECRET }],
    ['API_ORIGIN over http', { API_ORIGIN: `http://${UPSTREAM_HOST}`, PROXY_AUTH_SECRET: SECRET }],
    ['API_ORIGIN with a path', { API_ORIGIN: `${UPSTREAM}/api`, PROXY_AUTH_SECRET: SECRET }],
    ['API_ORIGIN with a query', { API_ORIGIN: `${UPSTREAM}/?x=1`, PROXY_AUTH_SECRET: SECRET }],
    ['API_ORIGIN with credentials', { API_ORIGIN: `https://user:pw@${UPSTREAM_HOST}`, PROXY_AUTH_SECRET: SECRET }],
    ['API_ORIGIN not a URL', { API_ORIGIN: 'reflexlab-api.onrender.com', PROXY_AUTH_SECRET: SECRET }],
    ['PROXY_AUTH_SECRET missing', { API_ORIGIN: UPSTREAM }],
    ['PROXY_AUTH_SECRET too short', { API_ORIGIN: UPSTREAM, PROXY_AUTH_SECRET: 'x'.repeat(31) }],
    ['PROXY_AUTH_SECRET with a space', { API_ORIGIN: UPSTREAM, PROXY_AUTH_SECRET: `${SECRET} x` }],
    ['PROXY_AUTH_SECRET with a newline', { API_ORIGIN: UPSTREAM, PROXY_AUTH_SECRET: `${SECRET}\nX-Evil: 1` }],
  ])('%s: 503, nothing is sent, nothing secret is logged', async (_, env: ProxyEnv) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { fetchImpl } = upstream()

    const response = await handleApiRequest(browser('/api/auth/me'), env, fetchImpl)

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ detail: UNAVAILABLE_DETAIL })
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(fetchImpl).not.toHaveBeenCalled()
    const logged = log.mock.calls.flat().join(' ')
    expect(logged).not.toContain(SECRET)
    expect(logged).not.toContain(UPSTREAM_HOST)
  })

  it('accepts the origin with a trailing slash', async () => {
    const { fetchImpl, calls } = upstream()
    await handleApiRequest(browser('/api/auth/me'), { ...ENV, API_ORIGIN: `${UPSTREAM}/` }, fetchImpl)
    expect(calls[0].url).toBe(`${UPSTREAM}/api/auth/me`)
  })
})

describe('request forwarding', () => {
  it('forwards the path and query to the fixed upstream, without following redirects', async () => {
    const { fetchImpl, calls } = upstream()

    await handleApiRequest(browser('/api/sessions?limit=20&offset=40'), ENV, fetchImpl)

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(`${UPSTREAM}/api/sessions?limit=20&offset=40`)
    expect(calls[0].init.method).toBe('GET')
    expect(calls[0].init.body).toBeUndefined()
    expect(calls[0].init.redirect).toBe('manual')
  })

  it('forwards the method and the exact body', async () => {
    const { fetchImpl, calls } = upstream(() => jsonResponse(201, { id: 'x' }))
    const payload = JSON.stringify({ id: '9b2f', schemaVersion: 1, attempts: [] })

    await handleApiRequest(
      browser('/api/sessions', { method: 'POST', body: payload, headers: { 'Content-Type': 'application/json' } }),
      ENV,
      fetchImpl,
    )

    expect(calls[0].init.method).toBe('POST')
    expect(new TextDecoder().decode(calls[0].init.body as ArrayBuffer)).toBe(payload)
  })

  it('forwards Cookie, Origin, Accept and Content-Type, and nothing else from the browser', async () => {
    const { fetchImpl, calls } = upstream()

    await handleApiRequest(
      browser('/api/auth/login', {
        method: 'POST',
        body: '{}',
        headers: {
          Cookie: 'reflexlab_token=abc',
          Origin: PUBLIC,
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Forwarded-For': '198.51.100.1',
          'X-Real-IP': '198.51.100.2',
          'X-Forwarded-Host': 'evil.example',
          'X-Forwarded-Proto': 'http',
          Authorization: 'Bearer stolen',
          'User-Agent': 'test',
          Referer: `${PUBLIC}/login`,
        },
      }),
      ENV,
      fetchImpl,
    )

    const headers = forwarded(calls[0])
    expect(headers.get('cookie')).toBe('reflexlab_token=abc')
    expect(headers.get('origin')).toBe(PUBLIC)
    expect(headers.get('accept')).toBe('application/json')
    expect(headers.get('content-type')).toBe('application/json')
    expect([...headers.keys()].sort()).toEqual(
      ['accept', 'content-type', 'cookie', 'origin', 'x-reflexlab-client-ip', 'x-reflexlab-proxy-secret'].sort(),
    )
  })

  it('replaces a browser-supplied proxy secret and client IP with its own values', async () => {
    const { fetchImpl, calls } = upstream()

    await handleApiRequest(
      browser('/api/auth/login', {
        method: 'POST',
        body: '{}',
        headers: { [PROXY_SECRET_HEADER]: 'guessed-secret', [CLIENT_IP_HEADER]: '198.51.100.99' },
      }),
      ENV,
      fetchImpl,
    )

    const headers = forwarded(calls[0])
    expect(headers.get(PROXY_SECRET_HEADER)).toBe(SECRET)
    expect(headers.get(CLIENT_IP_HEADER)).toBe(CLIENT_IP)
  })

  it.each(['2001:db8::1', '::ffff:203.0.113.9', '2001:0db8:0000:0000:0000:0000:0000:0001', '0.0.0.0'])(
    'passes the Cloudflare client IP %s on',
    async (ip) => {
      const { fetchImpl, calls } = upstream()
      await handleApiRequest(browser('/api/auth/me', { ip }), ENV, fetchImpl)
      expect(forwarded(calls[0]).get(CLIENT_IP_HEADER)).toBe(ip)
    },
  )

  it.each([
    ['missing', null],
    ['empty', ''],
    ['not an address', 'not-an-ip'],
    ['a list', '203.0.113.7, 198.51.100.1'],
    ['an out-of-range octet', '256.1.1.1'],
    ['a leading zero', '01.2.3.4'],
    ['an IPv6 zone', 'fe80::1%eth0'],
    ['an invalid IPv6', '2001:db8:::1'],
  ])('rejects a %s CF-Connecting-IP with 400 and sends nothing', async (_, ip) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { fetchImpl } = upstream()

    const response = await handleApiRequest(browser('/api/auth/login', { ip, method: 'POST', body: '{}' }), ENV, fetchImpl)

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ detail: 'Bad request' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each(['/', '/play', '/apix', '/api-docs', '/unity/Build/ReflexLab.wasm.br', '/api/../admin', '/api/%2e%2e/admin'])(
    'refuses %s: only /api paths reach the upstream',
    async (path) => {
      const { fetchImpl } = upstream()
      const response = await handleApiRequest(browser(path), ENV, fetchImpl)
      expect(response.status).toBe(404)
      expect(fetchImpl).not.toHaveBeenCalled()
    },
  )

  it('keeps an encoded path inside /api and on the fixed origin', async () => {
    const { fetchImpl, calls } = upstream()
    await handleApiRequest(browser('/api/sessions/%2F%2Fevil.example%2Fx?next=https://evil.example'), ENV, fetchImpl)
    expect(new URL(calls[0].url).origin).toBe(UPSTREAM)
    expect(calls[0].url).toBe(`${UPSTREAM}/api/sessions/%2F%2Fevil.example%2Fx?next=https://evil.example`)
  })

  it('refuses unusual methods', async () => {
    const { fetchImpl } = upstream()
    const response = await handleApiRequest(browser('/api/sessions', { method: 'PROPFIND' }), ENV, fetchImpl)
    expect(response.status).toBe(405)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('refuses bodies over the size limit', async () => {
    const { fetchImpl } = upstream()
    const big = 'x'.repeat(MAX_REQUEST_BODY_BYTES + 1)
    const response = await handleApiRequest(browser('/api/sessions', { method: 'POST', body: big }), ENV, fetchImpl)
    expect(response.status).toBe(413)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('responses', () => {
  it('passes status, JSON body and Content-Type through, never cached', async () => {
    const { fetchImpl } = upstream(() => jsonResponse(401, { detail: 'Not authenticated' }))

    const response = await handleApiRequest(browser('/api/auth/me'), ENV, fetchImpl)

    expect(response.status).toBe(401)
    expect(response.headers.get('Content-Type')).toBe('application/json')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(await response.json()).toEqual({ detail: 'Not authenticated' })
  })

  it('overrides an upstream Cache-Control and drops other upstream headers', async () => {
    const { fetchImpl } = upstream(() =>
      jsonResponse(200, { ok: true }, {
        'Cache-Control': 'public, max-age=3600',
        'x-render-origin-server': 'uvicorn',
        'rndr-id': 'abc',
        Server: 'uvicorn',
        Via: `1.1 ${UPSTREAM_HOST}`,
      }),
    )

    const response = await handleApiRequest(browser('/api/stats/me'), ENV, fetchImpl)

    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect([...response.headers.keys()].sort()).toEqual(['cache-control', 'content-type', 'x-content-type-options'])
  })

  it('keeps several Set-Cookie headers separate and unchanged, attributes included', async () => {
    const auth =
      'reflexlab_token=eyJ.payload.sig; HttpOnly; Max-Age=86400; Path=/api; SameSite=strict; Secure'
    const other = 'second=value; Expires=Wed, 03 Dec 2026 10:00:00 GMT; Path=/api; Secure; HttpOnly; SameSite=Strict'
    const { fetchImpl } = upstream(
      () =>
        new Response('{"id":"1"}', {
          status: 200,
          headers: [
            ['Content-Type', 'application/json'],
            ['Set-Cookie', auth],
            ['Set-Cookie', other],
          ],
        }),
    )

    const response = await handleApiRequest(browser('/api/auth/login', { method: 'POST', body: '{}' }), ENV, fetchImpl)

    expect(response.headers.getSetCookie()).toEqual([auth, other])
  })

  it('reads Set-Cookie through the older Workers getAll() when getSetCookie() is missing', () => {
    const fake = { getAll: (name: string) => (name === 'Set-Cookie' ? ['a=1; Path=/api', 'b=2; Path=/api'] : []) }
    expect(setCookieValues(fake as unknown as Headers)).toEqual(['a=1; Path=/api', 'b=2; Path=/api'])
  })

  it('answers 204 and HEAD without a body', async () => {
    const noContent = upstream(() => new Response(null, { status: 204 }))
    const logout = await handleApiRequest(browser('/api/auth/logout', { method: 'POST' }), ENV, noContent.fetchImpl)
    expect(logout.status).toBe(204)
    expect(await logout.text()).toBe('')

    const head = upstream(() => jsonResponse(200, { status: 'ok' }))
    const response = await handleApiRequest(browser('/api/health/live', { method: 'HEAD' }), ENV, head.fetchImpl)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('')
  })

  it.each([
    [429, { detail: 'Too many attempts. Try again later.' }, '600'],
    [503, { detail: 'The service is busy. Try again in a moment.' }, '5'],
  ])('passes %i with its JSON body and Retry-After through', async (status, body, retryAfter) => {
    const { fetchImpl } = upstream(() => jsonResponse(status, body, { 'Retry-After': retryAfter }))

    const response = await handleApiRequest(browser('/api/auth/login', { method: 'POST', body: '{}' }), ENV, fetchImpl)

    expect(response.status).toBe(status)
    expect(response.headers.get('Retry-After')).toBe(retryAfter)
    expect(await response.json()).toEqual(body)
  })

  it.each([
    '0',
    '5', // the backend's 503
    '900',
    '31536000',
    'Wed, 03 Dec 2026 10:00:00 GMT',
    'Sun, 06 Nov 1994 08:49:37 GMT', // a past date is still a valid header
    'Sunday, 06-Nov-94 08:49:37 GMT',
    'Sun Nov  6 08:49:37 1994',
  ])('forwards the valid Retry-After %j unchanged', async (value) => {
    const { fetchImpl } = upstream(() => jsonResponse(503, { detail: 'x' }, { 'Retry-After': value }))
    const response = await handleApiRequest(browser('/api/auth/me'), ENV, fetchImpl)
    expect(response.headers.get('Retry-After')).toBe(value)
  })

  it.each(['soon', '-5', '1.5', '+5', '5 seconds', '2026-12-03', 'Wed, 31 Feb 2026 10:00:00 GMT', ''])(
    'drops the invalid Retry-After %j rather than passing it on',
    async (value) => {
      const { fetchImpl } = upstream(() => jsonResponse(429, { detail: 'x' }, { 'Retry-After': value }))
      const response = await handleApiRequest(browser('/api/auth/login', { method: 'POST', body: '{}' }), ENV, fetchImpl)
      expect(response.status).toBe(429)
      expect(response.headers.get('Retry-After')).toBeNull()
    },
  )

  it('adds no Retry-After when the upstream sent none', async () => {
    const { fetchImpl } = upstream(() => jsonResponse(429, { detail: 'x' }))
    const response = await handleApiRequest(browser('/api/auth/login', { method: 'POST', body: '{}' }), ENV, fetchImpl)
    expect(response.headers.get('Retry-After')).toBeNull()
  })

  it('cannot reach the upstream: a generic 502 that reveals nothing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetchImpl: FetchLike = vi.fn(async () => {
      throw new TypeError(`fetch failed: getaddrinfo ENOTFOUND ${UPSTREAM_HOST}`)
    })

    const response = await handleApiRequest(browser('/api/auth/me'), ENV, fetchImpl)

    expect(response.status).toBe(502)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ detail: UNAVAILABLE_DETAIL })
    const logged = log.mock.calls.flat().join(' ')
    expect(logged).not.toContain(UPSTREAM_HOST)
    expect(logged).not.toContain(SECRET)
  })

  it.each([502, 503, 504, 404])(
    'replaces a non-JSON %i page from Render with generic JSON, keeping the status and Retry-After',
    async (status) => {
      const { fetchImpl } = upstream(
        () =>
          new Response(`<html><body>${UPSTREAM_HOST} is unavailable (rndr-id: abc)</body></html>`, {
            status,
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '30' },
          }),
      )

      const response = await handleApiRequest(browser('/api/auth/me'), ENV, fetchImpl)

      expect(response.status).toBe(status)
      expect(response.headers.get('Content-Type')).toBe('application/json')
      expect(response.headers.get('Retry-After')).toBe('30')
      const text = await visible(response)
      expect(text).not.toContain(UPSTREAM_HOST)
      expect(text).not.toContain('rndr')
    },
  )

  it('never presents a non-JSON 2xx body (such as a wake-up page) as an API success', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { fetchImpl } = upstream(
      () => new Response('<html>Service waking up</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    )

    const response = await handleApiRequest(browser('/api/sessions', { method: 'POST', body: '{}' }), ENV, fetchImpl)

    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ detail: UNAVAILABLE_DETAIL })
  })
})

describe('redirects', () => {
  it.each([
    [`http://${UPSTREAM_HOST}/api/sessions`, '/api/sessions'], // FastAPI's trailing-slash redirect
    [`https://${UPSTREAM_HOST}/api/sessions?limit=20`, '/api/sessions?limit=20'],
    ['/api/sessions', '/api/sessions'],
    ['../sessions', '/api/sessions'], // relative to the requested /api/sessions/
  ])('rewrites %s to the public path %s', async (location, expected) => {
    const { fetchImpl } = upstream(() => new Response('', { status: 307, headers: { Location: location } }))

    const response = await handleApiRequest(browser('/api/sessions/'), ENV, fetchImpl)

    expect(response.status).toBe(307)
    expect(response.headers.get('Location')).toBe(expected)
    expect(await visible(response)).not.toContain(UPSTREAM_HOST)
  })

  it.each([
    'https://evil.example/api/sessions',
    '//evil.example/api/sessions',
    `https://${UPSTREAM_HOST}.evil.example/api/sessions`,
    `https://${UPSTREAM_HOST}/docs`,
    'javascript:alert(1)',
  ])('never forwards a redirect to %s', async (location) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { fetchImpl } = upstream(() => new Response('', { status: 302, headers: { Location: location } }))

    const response = await handleApiRequest(browser('/api/sessions/'), ENV, fetchImpl)

    expect(response.status).toBe(502)
    expect(response.headers.get('Location')).toBeNull()
    expect(await response.json()).toEqual({ detail: UNAVAILABLE_DETAIL })
  })
})
