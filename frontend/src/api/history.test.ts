import { afterEach, describe, expect, it, vi } from 'vitest'

import { json, stubApi } from '../test/api'
import { getSession, HISTORY_PAGE_SIZE, listSessions } from './sessions'
import { getStats } from './stats'

afterEach(() => {
  vi.useRealTimers()
})

describe('history and statistics API', () => {
  it('lists a page of sessions with limit and offset', async () => {
    const fetchMock = stubApi({
      'GET /api/sessions?limit=20&offset=40': () => json(200, { items: [], total: 0, limit: 20, offset: 40 }),
    })

    await listSessions({ offset: 40 })

    expect(HISTORY_PAGE_SIZE).toBe(20)
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('requests one session and the statistics', async () => {
    const id = '7f1c2b9e-4a7d-4e38-9b6a-2f3c1d0e5a11'
    stubApi({
      [`GET /api/sessions/${id}`]: () => json(200, { id }),
      'GET /api/stats/me': () => json(200, { sessionCount: 0 }),
    })

    expect(await getSession(id)).toEqual({ id })
    expect(await getStats()).toEqual({ sessionCount: 0 })
  })

  it('aborts when the caller aborts, even with a timeout', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
          }),
      ),
    )
    const controller = new AbortController()

    const request = getStats(controller.signal)
    controller.abort(new DOMException('left the page', 'AbortError'))

    await expect(request).rejects.toThrow('left the page')
  })

  it('still times out after 10 seconds when the caller does not abort', async () => {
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

    const request = getStats(new AbortController().signal)
    const assertion = expect(request).rejects.toThrow('Request timed out')
    await vi.advanceTimersByTimeAsync(10_000)
    await assertion
  })
})
