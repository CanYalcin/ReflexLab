import { useState } from 'react'
import { NavLink, useLocation } from 'react-router'

import { authStore, useAuth } from '../auth/authStore'
import { isAuthPage, type FromState } from '../auth/redirect'

/** Auth area of the header (D23). Shows nothing until the login state is known. */
export function AuthNav() {
  const auth = useAuth()
  const location = useLocation()
  const [logoutError, setLogoutError] = useState(false)

  // On the login and register pages, keep their redirect target instead of pointing at them.
  const linkState: unknown = isAuthPage(location.pathname)
    ? location.state
    : ({ from: location.pathname + location.search } satisfies FromState)

  async function logout() {
    try {
      await authStore.logout()
      setLogoutError(false)
    } catch {
      setLogoutError(true)
    }
  }

  switch (auth.status) {
    case 'unknown':
      return null
    case 'unavailable':
      return (
        <div className="auth-nav">
          <span role="status">Can&apos;t reach the server.</span>
          <button type="button" onClick={() => void authStore.load()}>
            Retry
          </button>
        </div>
      )
    case 'anonymous':
      return (
        <div className="auth-nav">
          <NavLink to="/login" state={linkState}>
            Log in
          </NavLink>
          <NavLink to="/register" state={linkState}>
            Register
          </NavLink>
        </div>
      )
    case 'authenticated':
      return (
        <div className="auth-nav">
          <span className="auth-email" title={auth.user.email}>
            {auth.user.email}
          </span>
          <button type="button" className="quiet" onClick={() => void logout()}>
            Log out
          </button>
          {logoutError && (
            <span role="alert" className="form-error">
              Couldn&apos;t log out. Try again.
            </span>
          )}
        </div>
      )
  }
}
