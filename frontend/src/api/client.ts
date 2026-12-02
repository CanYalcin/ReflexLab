import { parseRetryAfter } from './retryAfter'

/**
 * Error for any non-2xx API response. `body` is the parsed JSON body, if any. `retryAfterSeconds`
 * comes from a Retry-After header (429 rate limits, 503 busy; M7.2), or is null without one.
 */
export class ApiError extends Error {
  readonly status: number
  readonly body: unknown
  readonly retryAfterSeconds: number | null

  constructor(status: number, body: unknown, retryAfterSeconds: number | null = null) {
    super(`API request failed with status ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.body = body
    this.retryAfterSeconds = retryAfterSeconds
  }
}

/** Timeout for auth and session requests (D22, D23). */
export const REQUEST_TIMEOUT_MS = 10_000

/**
 * Timeout for the login check (GET /api/auth/me) only. In production the API sleeps after 15
 * minutes without traffic and takes about a minute to wake (D26), and this is usually the first
 * request of a visit. The page explains the wait meanwhile; every other request keeps 10 s.
 */
export const AUTH_CHECK_TIMEOUT_MS = 60_000

// Retry-After parsing (delay-seconds or HTTP-date) is shared with the Cloudflare Worker proxy.
export { parseRetryAfter } from './retryAfter'

export type ApiRequestInit = RequestInit & {
  /** Abort the request (including reading the body) after this many milliseconds. */
  timeoutMs?: number
}

/**
 * Minimal JSON fetch wrapper for the same-origin API (`/api/*`).
 * The auth cookie is sent automatically because requests are same-origin; JavaScript never
 * sees it (HttpOnly). Network failures and timeouts reject with the underlying error; non-2xx
 * responses reject with ApiError.
 */
export async function apiFetch<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const { status, ok, body, retryAfterSeconds } = await apiRequest(path, init)
  if (!ok) throw new ApiError(status, body, retryAfterSeconds)
  return body as T
}

/**
 * Like apiFetch, but resolves with the status for every HTTP response, so callers that must
 * tell specific codes apart (POST /api/sessions) can. Rejects only on network errors and timeouts.
 */
export async function apiRequest(
  path: string,
  init: ApiRequestInit = {},
): Promise<{ status: number; ok: boolean; body: unknown; retryAfterSeconds: number | null }> {
  const { timeoutMs, ...requestInit } = init
  const headers = new Headers(requestInit.headers)
  headers.set('Accept', 'application/json')
  if (requestInit.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  // With a timeout, one controller aborts on either the timeout or the caller's own signal
  // (for example a component unmounting).
  const callerSignal = requestInit.signal ?? undefined
  const controller = timeoutMs === undefined ? null : new AbortController()
  const timer = controller
    ? setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeoutMs)
    : undefined
  const forwardAbort = () => controller?.abort(callerSignal?.reason)
  if (controller && callerSignal) {
    if (callerSignal.aborted) forwardAbort()
    else callerSignal.addEventListener('abort', forwardAbort, { once: true })
  }
  try {
    const response = await fetch(`/api${path}`, {
      ...requestInit,
      headers,
      credentials: 'same-origin',
      signal: controller?.signal ?? callerSignal,
    })
    const body: unknown = response.status === 204 ? null : await response.json().catch(() => null)
    const retryAfterSeconds = parseRetryAfter(response.headers.get('Retry-After'))
    return { status: response.status, ok: response.ok, body, retryAfterSeconds }
  } finally {
    clearTimeout(timer)
    callerSignal?.removeEventListener('abort', forwardAbort)
  }
}
