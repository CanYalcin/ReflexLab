// The /api and /api/* reverse proxy: Cloudflare Worker -> FastAPI on Render (D26, D27).
//
// edge/worker.ts is the Worker entry point and calls handleApiRequest for every API request; this
// module is the proxy logic. It uses only web-standard APIs (Request, Response, Headers, fetch), so
// it runs unchanged in the Workers runtime and in Vitest. Contract: docs/api-contract.md,
// "Internal proxy headers" and "Worker (production proxy)".
//
// Security design:
// - Fixed upstream: the target is always API_ORIGIN (an https origin, validated) plus the incoming
//   /api path and query. No request value can choose the host, so this is not an open proxy.
// - Fail closed: a missing or invalid API_ORIGIN or PROXY_AUTH_SECRET answers 503 and sends nothing.
// - Request headers are allowlisted. X-ReflexLab-Proxy-Secret and X-ReflexLab-Client-IP are always
//   set here, so a browser's own values never reach the API; the client IP comes only from
//   Cloudflare's CF-Connecting-IP. X-Forwarded-For, X-Real-IP and hop-by-hop headers are never sent.
// - Redirects are never followed (redirect: "manual"), so the secret and the cookie cannot be sent
//   to another host. A Location on the upstream host is rewritten to a path on the public origin;
//   any other target is dropped.
// - Responses: status, JSON body, Content-Type, Retry-After and every Set-Cookie (each as its own
//   header) pass through. Nothing else from Render does. Every response is Cache-Control: no-store
//   and X-Content-Type-Options: nosniff. Error bodies that are not FastAPI JSON (Render's own error
//   pages) are replaced by a generic JSON body with the same status.
// - Nothing secret is logged: logs name the problem, never a value, URL or upstream host.

// The same Retry-After rules as the frontend: delay-seconds or any HTTP-date form (RFC 9110).
import { isValidRetryAfter } from '../src/api/retryAfter.ts'

export type ProxyEnv = {
  /** The Render service's https origin, e.g. https://<service>.onrender.com (no path). */
  API_ORIGIN?: string
  /** Shared with the backend's PROXY_AUTH_SECRET; at least 32 visible ASCII characters. */
  PROXY_AUTH_SECRET?: string
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

export const PROXY_SECRET_HEADER = 'X-ReflexLab-Proxy-Secret'
export const CLIENT_IP_HEADER = 'X-ReflexLab-Client-IP'
export const MIN_PROXY_SECRET_LENGTH = 32 // same minimum as the backend (app/config.py)
/** API bodies are small JSON documents (a session is about 1 KB). */
export const MAX_REQUEST_BODY_BYTES = 64 * 1024

export const UNAVAILABLE_DETAIL = 'The service is temporarily unavailable. Try again in a moment.'

/** The only request headers forwarded from the browser (lowercase). */
export const FORWARDED_REQUEST_HEADERS = ['accept', 'content-type', 'cookie', 'origin'] as const
/** The only upstream response headers passed through, besides Set-Cookie and Location. */
const FORWARDED_RESPONSE_HEADERS = ['content-type', 'retry-after'] as const
const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
const METHODS_WITHOUT_BODY = new Set(['GET', 'HEAD'])
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])

const fetchUpstream: FetchLike = (input, init) => fetch(input, init)

/** Handle one /api/* request. `fetchImpl` is injected in tests. */
export async function handleApiRequest(
  request: Request,
  env: ProxyEnv,
  fetchImpl: FetchLike = fetchUpstream,
): Promise<Response> {
  const upstream = parseApiOrigin(env.API_ORIGIN)
  const secret = env.PROXY_AUTH_SECRET
  if (!upstream || !isValidProxySecret(secret)) {
    // Which setting is wrong, never its value.
    console.error(`[api-proxy] ${upstream ? 'PROXY_AUTH_SECRET' : 'API_ORIGIN'} is missing or invalid`)
    return jsonError(503, UNAVAILABLE_DETAIL)
  }

  const url = new URL(request.url)
  if (!isApiPath(url.pathname)) return jsonError(404, 'Not Found')
  if (!ALLOWED_METHODS.has(request.method)) return jsonError(405, 'Method Not Allowed')

  const clientIp = parseClientIp(request.headers.get('CF-Connecting-IP'))
  if (clientIp === null) {
    console.error('[api-proxy] CF-Connecting-IP is missing or not an IP address')
    return jsonError(400, 'Bad request')
  }

  // Built from the fixed origin; checked again so no path trick can leave it or /api.
  const target = new URL(`${upstream.origin}${url.pathname}${url.search}`)
  if (target.origin !== upstream.origin || !isApiPath(target.pathname)) return jsonError(404, 'Not Found')

  const headers = new Headers()
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name)
    if (value !== null) headers.set(name, value)
  }
  headers.set(PROXY_SECRET_HEADER, secret)
  headers.set(CLIENT_IP_HEADER, clientIp)

  let body: ArrayBuffer | undefined
  if (!METHODS_WITHOUT_BODY.has(request.method)) {
    const declared = Number(request.headers.get('content-length') ?? 0)
    if (declared > MAX_REQUEST_BODY_BYTES) return jsonError(413, 'Request body too large')
    body = await request.arrayBuffer()
    if (body.byteLength > MAX_REQUEST_BODY_BYTES) return jsonError(413, 'Request body too large')
  }

  let response: Response
  try {
    response = await fetchImpl(target.toString(), { method: request.method, headers, body, redirect: 'manual' })
  } catch (error) {
    // Could not reach Render at all (DNS, TLS, connection): our own 502, unlike an HTTP error
    // answered by the upstream, which passes through with its status.
    console.error('[api-proxy] upstream request failed:', error instanceof Error ? error.name : 'unknown error')
    return jsonError(502, UNAVAILABLE_DETAIL)
  }
  return relayResponse(response, request.method, upstream, target)
}

function relayResponse(response: Response, method: string, upstream: URL, target: URL): Response {
  const status = response.status
  const headers = new Headers()
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = response.headers.get(name)
    if (value !== null) headers.set(name, value)
  }
  const upstreamRetryAfter = headers.get('retry-after')
  if (upstreamRetryAfter !== null && !isValidRetryAfter(upstreamRetryAfter)) headers.delete('retry-after')
  const retryAfter = headers.get('retry-after')
  for (const cookie of setCookieValues(response.headers)) headers.append('Set-Cookie', cookie)
  applyApiHeaders(headers)

  const redirect = status >= 300 && status < 400
  const location = response.headers.get('location')
  if (location !== null) {
    const publicLocation = toPublicLocation(location, upstream, target)
    if (publicLocation !== null) headers.set('Location', publicLocation)
    else if (redirect) {
      console.error('[api-proxy] dropped an upstream redirect that leaves the API')
      return jsonError(502, UNAVAILABLE_DETAIL)
    }
  }

  // FastAPI always answers JSON. Any other body comes from Render's edge (error or wake-up pages)
  // and must not reach the browser: it may name the upstream host, and a 2xx non-JSON body would
  // look like success to the frontend. Redirect bodies are never passed on.
  const hasBody = method !== 'HEAD' && !NULL_BODY_STATUSES.has(status) && !redirect
  if (hasBody && !isJson(headers.get('content-type'))) {
    if (status < 400) {
      console.error('[api-proxy] upstream answered a non-JSON body for an API request')
      return jsonError(502, UNAVAILABLE_DETAIL)
    }
    const detail = status >= 500 ? UNAVAILABLE_DETAIL : 'Request failed'
    return jsonError(status, detail, retryAfter === null ? {} : { 'Retry-After': retryAfter })
  }

  return new Response(hasBody ? response.body : null, { status, headers })
}

// ---- Validation helpers (exported for tests) --------------------------------------------------

/** API_ORIGIN must be exactly an https origin (an optional trailing slash is allowed). */
export function parseApiOrigin(value: string | undefined): URL | null {
  if (!value) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null
  if (value !== url.origin && value !== `${url.origin}/`) return null // no path, query or fragment
  return url
}

export function isValidProxySecret(value: string | undefined): value is string {
  return typeof value === 'string' && value.length >= MIN_PROXY_SECRET_LENGTH && /^[\x21-\x7e]+$/.test(value)
}

export function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/')
}

const IPV4_OCTET = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const IPV4 = new RegExp(`^${IPV4_OCTET}(\\.${IPV4_OCTET}){3}$`)

/** A single IPv4 or IPv6 address, as the backend's ipaddress.ip_address accepts it; else null. */
export function parseClientIp(value: string | null): string | null {
  if (value === null) return null
  const candidate = value.trim()
  if (IPV4.test(candidate)) return candidate
  if (candidate.includes(':') && /^[0-9A-Fa-f:.]+$/.test(candidate)) {
    try {
      new URL(`http://[${candidate}]/`) // the WHATWG URL parser validates IPv6 strictly
      return candidate
    } catch {
      return null
    }
  }
  return null
}

/** Every Set-Cookie as its own value; never folded into one comma-separated string. */
export function setCookieValues(headers: Headers): string[] {
  if (typeof headers.getSetCookie === 'function') return headers.getSetCookie()
  const getAll = (headers as Headers & { getAll?: (name: string) => string[] }).getAll
  if (typeof getAll === 'function') return getAll.call(headers, 'Set-Cookie') // older Workers API
  const single = headers.get('Set-Cookie')
  return single === null ? [] : [single]
}

/**
 * A Location on the upstream host (Render sends http:// because TLS ends at its proxy) or a
 * relative one becomes a path on the public origin. Other hosts and non-API paths: null.
 */
export function toPublicLocation(location: string, upstream: URL, target: URL): string | null {
  let resolved: URL
  try {
    resolved = new URL(location, target)
  } catch {
    return null
  }
  if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null
  if (resolved.host !== upstream.host || resolved.username || resolved.password) return null
  if (!isApiPath(resolved.pathname)) return null
  return `${resolved.pathname}${resolved.search}${resolved.hash}`
}

function isJson(contentType: string | null): boolean {
  return contentType !== null && /^application\/(.+\+)?json\b/i.test(contentType.trim())
}

function applyApiHeaders(headers: Headers): void {
  headers.set('Cache-Control', 'no-store')
  headers.set('X-Content-Type-Options', 'nosniff')
}

function jsonError(status: number, detail: string, extra: Record<string, string> = {}): Response {
  const headers = new Headers(extra)
  headers.set('Content-Type', 'application/json')
  applyApiHeaders(headers)
  return new Response(JSON.stringify({ detail }), { status, headers })
}
