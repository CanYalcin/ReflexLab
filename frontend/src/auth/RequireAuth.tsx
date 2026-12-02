import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'

import { Loading, ServerUnavailable } from '../components/StatusMessages'
import { authStore, useAuth } from './authStore'
import type { FromState } from './redirect'

/**
 * Protects `/history` and `/history/:id` (D24). Children render only while authenticated, so a
 * protected page and its data are unmounted as soon as the user is anonymous (logout or a 401).
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const location = useLocation()

  switch (auth.status) {
    case 'unknown':
      return <Loading>Checking your login…</Loading>
    case 'unavailable':
      // Never treated as logged out (D23): no redirect, offer a retry of the auth check.
      return <ServerUnavailable onRetry={() => void authStore.load()} />
    case 'anonymous':
      return (
        <Navigate
          to="/login"
          replace
          state={{ from: location.pathname + location.search } satisfies FromState}
        />
      )
    case 'authenticated':
      return children
  }
}
