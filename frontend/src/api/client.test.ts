import { afterEach, describe, expect, it, vi } from 'vitest'

import { authApi } from './auth'
import { ApiError, apiFetch, apiRequest, AUTH_CHECK_TIMEOUT_MS, parseRetryAfter, REQUEST_TIMEOUT_MS } from './client'

const respond = (status: number, headers: Record<string, string> = {}) =>
  vi.fn(
    async () =>
      new Response(JSON.stringify({ detail: 'x' }), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
      }),
  )

/** A fetch that never answers but rejects when its signal aborts, like the real one. */
const hanging = () =>
  vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      }),
  )

afterEach(() => {
  vi.useRealTimers()
})

describe('Retry-After on API errors (parsing rules: retryAfter.test.ts)', () => {
  it('re-exports the shared parser', () => {
    expect(parseRetryAfter('5')).toBe(5)
  })

  it('apiFetch puts the seconds on the ApiError', async () => {
    vi.stubGlobal('fetch', respond(429, { 'Retry-After': '600' }))

    const error = await apiFetch('/auth/login', { method: 'POST', body: '{}' }).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(429)
    expect((error as ApiError).retryAfterSeconds).toBe(600)
  })

  it('is null without the header', async () => {
    vi.stubGlobal('fetch', respond(503))
    const error = (await apiFetch('/auth/me').catch((e: unknown) => e)) as ApiError
    expect(error.retryAfterSeconds).toBeNull()
  })

  it('apiRequest reports it next to the status', async () => {
    vi.stubGlobal('fetch', respond(503, { 'Retry-After': '5' }))
    expect(await apiRequest('/sessions', { method: 'POST', body: '{}' })).toMatchObject({
      status: 503,
      ok: false,
      retryAfterSeconds: 5,
    })
  })
})

describe('timeouts', () => {
  it('gives the login check up to a minute, for an API waking up (D26)', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', hanging())
    let settled = false
    const check = authApi.me().catch((error: unknown) => {
      settled = true
      return error
    })

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1)
    expect(settled).toBe(false) // still waiting after 10 s
    await vi.advanceTimersByTimeAsync(AUTH_CHECK_TIMEOUT_MS - REQUEST_TIMEOUT_MS)
    expect(settled).toBe(true)
    expect(((await check) as DOMException).name).toBe('TimeoutError')
  })

  it.each([
    ['login', () => authApi.login({ email: 'ada@example.com', password: 'correct horse' })],
    ['register', () => authApi.register({ email: 'ada@example.com', password: 'correct horse' })],
    ['logout', () => authApi.logout()],
  ])('keeps 10 s for %s', async (_, call) => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', hanging())
    let settled = false
    void call().catch(() => {
      settled = true
    })

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
    expect(settled).toBe(true)
  })
})
