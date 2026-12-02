import { afterEach, describe, expect, it, vi } from 'vitest'

import { REQUEST_TIMEOUT_MS } from './client'
import { canRetryManually, submitSession } from './sessions'

const submission = {
  id: '7f1c2b9e-4a7d-4e38-9b6a-2f3c1d0e5a11',
  schemaVersion: 1 as const,
  attempts: [1, 2, 3, 4, 5].map((index) => ({
    index,
    outcome: 'valid' as const,
    reactionMs: 200 + index,
    delayMs: 1500,
  })),
}

const respond = (status: number, body: unknown = {}) =>
  vi.fn(
    async () =>
      new Response(status === 204 ? null : JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
  )

afterEach(() => {
  vi.useRealTimers()
})

describe('submitSession', () => {
  it('posts exactly id, schemaVersion and attempts to /api/sessions', async () => {
    const fetchMock = respond(201)
    vi.stubGlobal('fetch', fetchMock)

    await submitSession(submission)

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/sessions')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('same-origin')
    expect(JSON.parse(init.body as string)).toEqual(submission)
    expect(new Headers(init.headers).has('Authorization')).toBe(false)
  })

  it.each([
    [201, { kind: 'saved' }],
    [200, { kind: 'saved' }],
    [401, { kind: 'unauthorized' }],
    [403, { kind: 'rejected', status: 403 }],
    [409, { kind: 'rejected', status: 409 }],
    [422, { kind: 'rejected', status: 422 }],
    [429, { kind: 'rejected', status: 429 }],
    [500, { kind: 'retryable' }],
    [502, { kind: 'retryable' }],
    [503, { kind: 'retryable' }],
    // Unexpected statuses: never treated like 5xx, never retried automatically.
    [400, { kind: 'rejected', status: 400 }],
    [404, { kind: 'rejected', status: 404 }],
    [413, { kind: 'rejected', status: 413 }],
    [204, { kind: 'rejected', status: 204 }],
  ])('classifies %i', async (status, expected) => {
    vi.stubGlobal('fetch', respond(status))

    expect(await submitSession(submission)).toEqual(expected)
  })

  it('offers a manual retry for everything except 409 and 422', () => {
    expect([403, 404, 400, 204].every(canRetryManually)).toBe(true)
    expect(canRetryManually(409)).toBe(false)
    expect(canRetryManually(422)).toBe(false)
  })

  it('treats a network error as retryable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    expect(await submitSession(submission)).toEqual({ kind: 'retryable' })
  })

  it('aborts after 10 seconds and treats the timeout as retryable', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
          }),
      ),
    )

    const result = submitSession(submission)
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)

    expect(await result).toEqual({ kind: 'retryable' })
  })
})
