import { apiFetch, AUTH_CHECK_TIMEOUT_MS, REQUEST_TIMEOUT_MS } from './client'

// Auth endpoints (docs/api-contract.md, section 4). The HttpOnly cookie set by register and login
// is the only credential: responses carry the public user, never a token.

export type User = {
  id: string
  email: string
  createdAt: string
}

export type Credentials = {
  email: string
  password: string
}

const post = (path: string, body?: unknown) =>
  apiFetch<User>(path, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    timeoutMs: REQUEST_TIMEOUT_MS,
  })

export const authApi = {
  // The login check may be the request that wakes a sleeping API (D26): a longer timeout.
  me: () => apiFetch<User>('/auth/me', { timeoutMs: AUTH_CHECK_TIMEOUT_MS }),
  login: (credentials: Credentials) => post('/auth/login', credentials),
  register: (credentials: Credentials) => post('/auth/register', credentials),
  logout: async (): Promise<void> => {
    await post('/auth/logout')
  },
}

export type AuthApi = typeof authApi
