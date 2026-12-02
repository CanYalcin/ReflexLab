// @vitest-environment node
// Retry-After end to end: a backend-shaped answer -> the real Worker proxy -> the real frontend
// API client -> the message on the login form. Only the upstream (Render) is mocked.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError, apiFetch } from '../src/api/client'
import { errorsFromApi } from '../src/auth/credentials'
import { handleApiRequest, type FetchLike, type ProxyEnv } from './apiProxy'

const ENV: ProxyEnv = {
  API_ORIGIN: 'https://reflexlab-api-test.onrender.com',
  PROXY_AUTH_SECRET: 'test-only-proxy-secret-0123456789abcdef', // fake, test-only
}
const PUBLIC = 'https://reflextest.canyalcin.work'

/** Route the frontend's fetch('/api/...') through the proxy to an upstream answering `status`. */
function throughProxy(status: number, retryAfter?: string) {
  const upstream: FetchLike = async () =>
    new Response(JSON.stringify({ detail: 'from the backend' }), {
      status,
      headers: {
        'Content-Type': 'application/json',
        ...(retryAfter === undefined ? {} : { 'Retry-After': retryAfter }),
      },
    })
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    headers.set('CF-Connecting-IP', '203.0.113.7') // set by Cloudflare's edge in production
    return handleApiRequest(new Request(`${PUBLIC}${path}`, { ...init, headers }), ENV, upstream)
  })
}

async function loginError(): Promise<ApiError> {
  const error = await apiFetch('/auth/login', { method: 'POST', body: '{"email":"a@b.c","password":"x"}' }).catch(
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(ApiError)
  return error as ApiError
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Retry-After through the Worker proxy to the login form', () => {
  it.each([
    [503, '5', 5, 'The service is busy or briefly unavailable. Try again in 5 seconds.'], // the backend's busy answer
    [503, '0', 0, 'The service is busy or briefly unavailable. Try again in a moment.'],
    [429, '900', 900, 'Too many attempts. Try again in 15 minutes.'],
    [429, '3600', 3600, 'Too many attempts. Try again in 60 minutes.'],
  ])('%i with Retry-After: %s waits %i s', async (status, header, seconds, message) => {
    throughProxy(status, header)

    const error = await loginError()

    expect(error.status).toBe(status)
    expect(error.retryAfterSeconds).toBe(seconds)
    expect(errorsFromApi('login', error)).toEqual({ form: message })
  })

  it('computes the wait from an HTTP-date', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 2, 12, 0, 0) })
    throughProxy(429, 'Wed, 02 Dec 2026 12:01:30 GMT')

    const error = await loginError()

    expect(error.retryAfterSeconds).toBe(90)
    expect(errorsFromApi('login', error)).toEqual({ form: 'Too many attempts. Try again in 2 minutes.' })
  })

  it('treats a past HTTP-date as no wait', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 2, 12, 0, 0) })
    throughProxy(503, 'Wed, 02 Dec 2026 11:00:00 GMT')

    expect((await loginError()).retryAfterSeconds).toBe(0)
  })

  it.each([
    ['negative', '-5'],
    ['decimal', '1.5'],
    ['text', 'soon'],
  ])('a %s Retry-After (%j) is dropped by the proxy: no wait is invented', async (_, header) => {
    throughProxy(429, header)

    const error = await loginError()

    expect(error.retryAfterSeconds).toBeNull()
    expect(errorsFromApi('login', error)).toEqual({ form: 'Too many attempts. Wait a while, then try again.' })
  })

  it('without Retry-After, no wait is shown', async () => {
    throughProxy(503)

    const error = await loginError()

    expect(error.retryAfterSeconds).toBeNull()
    expect(errorsFromApi('login', error)).toEqual({
      form: 'The service is busy or briefly unavailable. Try again in a moment.',
    })
  })
})
