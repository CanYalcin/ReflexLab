import { useSyncExternalStore } from 'react'

import { authApi, type AuthApi, type Credentials, type User } from '../api/auth'
import { ApiError } from '../api/client'

// Client-side auth state (D23, docs/architecture.md section 6). A module-level store like
// unityHost and playSession, so the play flow can read it outside React. The HttpOnly cookie is
// the only credential: nothing here ever sees or stores a token.

export type AuthState =
  /** GET /api/auth/me has not answered yet. */
  | { status: 'unknown' }
  /**
   * A genuine 401: not logged in. `reason: 'expired'` (D25) marks a session that ended while the
   * user was logged in (a 401 to a request made while authenticated), so the login page can say
   * so. A startup 401, a guest and a deliberate logout carry no reason.
   */
  | { status: 'anonymous'; reason?: 'expired' }
  | { status: 'authenticated'; user: User }
  /** /me failed with a network error, timeout or 5xx. Never treated as anonymous. */
  | { status: 'unavailable' }

export function createAuthStore(api: AuthApi = authApi) {
  let state: AuthState = { status: 'unknown' }
  let loading: Promise<void> | null = null
  // Bumped by every state change, so a slow /me answer cannot overwrite a newer login or logout.
  let generation = 0
  const listeners = new Set<() => void>()

  const set = (next: AuthState) => {
    generation++
    state = next
    listeners.forEach((listener) => listener())
  }

  return {
    getState: (): AuthState => state,

    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    /**
     * Ask the server who is logged in. Called once at startup and by the user's Retry; never on a
     * timer. Concurrent calls share one request.
     */
    load(): Promise<void> {
      if (loading) return loading
      if (state.status !== 'unknown') set({ status: 'unknown' })
      const token = generation
      loading = api
        .me()
        .then(
          (user): AuthState => ({ status: 'authenticated', user }),
          (error: unknown): AuthState => {
            if (error instanceof ApiError && error.status === 401) return { status: 'anonymous' }
            console.error('[Auth] Could not check the login', error)
            return { status: 'unavailable' }
          },
        )
        .then((next) => {
          if (token === generation) set(next)
        })
        .finally(() => {
          loading = null
        })
      return loading
    },

    /** Rejects with the ApiError (or network error) for the form to display. */
    async login(credentials: Credentials): Promise<void> {
      const user = await api.login(credentials)
      set({ status: 'authenticated', user })
    },

    async register(credentials: Credentials): Promise<void> {
      const user = await api.register(credentials)
      set({ status: 'authenticated', user })
    },

    /** Clears the cookie on the server. If the request fails, the state is kept and it rejects. */
    async logout(): Promise<void> {
      await api.logout()
      set({ status: 'anonymous' })
    },

    /** An API call made while logged in answered 401: the session expired or the cookie is gone. */
    markAnonymous(): void {
      if (state.status === 'authenticated') set({ status: 'anonymous', reason: 'expired' })
    },
  }
}

export type AuthStore = ReturnType<typeof createAuthStore>

/** The page-lifetime auth store used by the app. main.tsx calls load() once at startup. */
export const authStore = createAuthStore()

export function useAuth(store: AuthStore = authStore): AuthState {
  return useSyncExternalStore(store.subscribe, store.getState)
}
