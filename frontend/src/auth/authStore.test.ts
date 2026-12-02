import { describe, expect, it, vi } from 'vitest'

import type { AuthApi, User } from '../api/auth'
import { ApiError } from '../api/client'
import { createAuthStore } from './authStore'

const ADA: User = { id: '11111111-1111-4111-8111-111111111111', email: 'ada@example.com', createdAt: '' }
const credentials = { email: 'ada@example.com', password: 'correct horse battery' }

function fakeApi(overrides: Partial<AuthApi> = {}): AuthApi {
  return {
    me: vi.fn(async () => ADA),
    login: vi.fn(async () => ADA),
    register: vi.fn(async () => ADA),
    logout: vi.fn(async () => {}),
    ...overrides,
  }
}

describe('auth store', () => {
  it('starts unknown', () => {
    expect(createAuthStore(fakeApi()).getState()).toEqual({ status: 'unknown' })
  })

  it('is authenticated when /me answers 200', async () => {
    const store = createAuthStore(fakeApi())

    await store.load()

    expect(store.getState()).toEqual({ status: 'authenticated', user: ADA })
  })

  it('is anonymous only after a genuine 401', async () => {
    const store = createAuthStore(fakeApi({ me: vi.fn().mockRejectedValue(new ApiError(401, null)) }))

    await store.load()

    expect(store.getState()).toEqual({ status: 'anonymous' })
  })

  it.each([
    ['a 5xx', new ApiError(503, null)],
    ['a network error', new TypeError('Failed to fetch')],
    ['a timeout', new DOMException('Request timed out', 'TimeoutError')],
  ])('is unavailable, not anonymous, after %s', async (_label, error) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = createAuthStore(fakeApi({ me: vi.fn().mockRejectedValue(error) }))

    await store.load()

    expect(store.getState()).toEqual({ status: 'unavailable' })
  })

  it('retries from unavailable through unknown', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const me = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(ADA)
    const store = createAuthStore(fakeApi({ me }))
    await store.load()
    const seen: string[] = []
    store.subscribe(() => seen.push(store.getState().status))

    await store.load()

    expect(seen).toEqual(['unknown', 'authenticated'])
  })

  it('shares one /me request between concurrent loads', async () => {
    const api = fakeApi()
    const store = createAuthStore(api)

    await Promise.all([store.load(), store.load()])

    expect(api.me).toHaveBeenCalledOnce()
  })

  it('ignores a slow /me answer that arrives after a login', async () => {
    let answer!: (error: unknown) => void
    const me = vi.fn(() => new Promise<User>((_resolve, reject) => (answer = reject)))
    const store = createAuthStore(fakeApi({ me }))

    const loading = store.load()
    await store.login(credentials)
    answer(new ApiError(401, null))
    await loading

    expect(store.getState()).toEqual({ status: 'authenticated', user: ADA })
  })

  it('logs in and registers from the response body without another /me', async () => {
    const api = fakeApi()
    const store = createAuthStore(api)

    await store.register(credentials)
    expect(store.getState()).toEqual({ status: 'authenticated', user: ADA })
    await store.login(credentials)

    expect(api.me).not.toHaveBeenCalled()
  })

  it('keeps the state when login fails, for the form to show the error', async () => {
    const store = createAuthStore(fakeApi({ login: vi.fn().mockRejectedValue(new ApiError(401, null)) }))

    await expect(store.login(credentials)).rejects.toBeInstanceOf(ApiError)
    expect(store.getState()).toEqual({ status: 'unknown' })
  })

  it('becomes anonymous after logout', async () => {
    const store = createAuthStore(fakeApi())
    await store.login(credentials)

    await store.logout()

    expect(store.getState()).toEqual({ status: 'anonymous' })
  })

  it('keeps the login when the logout request fails', async () => {
    const store = createAuthStore(fakeApi({ logout: vi.fn().mockRejectedValue(new TypeError('offline')) }))
    await store.login(credentials)

    await expect(store.logout()).rejects.toThrow('offline')
    expect(store.getState()).toEqual({ status: 'authenticated', user: ADA })
  })

  it('markAnonymous only affects an authenticated state', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = createAuthStore(fakeApi({ me: vi.fn().mockRejectedValue(new ApiError(500, null)) }))
    await store.load()

    store.markAnonymous()
    expect(store.getState()).toEqual({ status: 'unavailable' })

    await store.login(credentials)
    store.markAnonymous()
    expect(store.getState()).toEqual({ status: 'anonymous', reason: 'expired' })
  })

  it('marks only a session that ended while logged in as expired (D25)', async () => {
    const store = createAuthStore(fakeApi({ me: vi.fn().mockRejectedValue(new ApiError(401, null)) }))
    await store.load()
    expect(store.getState()).toEqual({ status: 'anonymous' }) // startup 401: no reason
    store.markAnonymous()
    expect(store.getState()).toEqual({ status: 'anonymous' }) // a guest stays a plain guest

    await store.login(credentials)
    store.markAnonymous()
    expect(store.getState()).toEqual({ status: 'anonymous', reason: 'expired' })

    await store.login(credentials) // the next login clears it
    expect(store.getState()).toEqual({ status: 'authenticated', user: ADA })
    await store.logout() // a deliberate logout has no reason
    expect(store.getState()).toEqual({ status: 'anonymous' })
  })
})
