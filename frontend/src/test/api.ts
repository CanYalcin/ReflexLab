import { vi } from 'vitest'

import { authStore } from '../auth/authStore'

// Test helpers: route stubbed fetch calls by "METHOD /path?query" and set the app's auth state.

export const ADA = { id: '11111111-1111-4111-8111-111111111111', email: 'ada@example.com', createdAt: '' }

export const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

type Handler = () => Response | Promise<Response>

/** Unmatched requests fail the test. Keys are "METHOD /api/path?query". */
export function stubApi(routes: Record<string, Handler>) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`
    const handler = routes[key]
    if (!handler) throw new Error(`unexpected request ${key}`)
    return handler()
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** Put the page-lifetime auth store into a known state through a stubbed /api/auth/me. */
export async function setAuth(state: 'authenticated' | 'anonymous' | 'unavailable') {
  if (state === 'unavailable') vi.spyOn(console, 'error').mockImplementation(() => {})
  const status = state === 'authenticated' ? 200 : state === 'anonymous' ? 401 : 503
  stubApi({ 'GET /api/auth/me': () => json(status, status === 200 ? ADA : { detail: 'x' }) })
  await authStore.load()
}

/** Never-answering request, to observe loading states. */
export const pending: Handler = () => new Promise<Response>(() => {})

/**
 * Keep the auth state `unknown` (an /api/auth/me request that has not answered). Call the
 * returned function at the end of the test: the auth store shares one in-flight request, so an
 * unanswered one would block every later setAuth().
 */
export function holdAuthUnknown(extra: Record<string, Handler> = {}) {
  let answer: (response: Response) => void = () => {}
  const fetchMock = stubApi({
    'GET /api/auth/me': () => new Promise<Response>((resolve) => (answer = resolve)),
    ...extra,
  })
  const loading = authStore.load()
  const release = async () => {
    answer(json(401, { detail: 'x' }))
    await loading
  }
  return { fetchMock, release }
}
