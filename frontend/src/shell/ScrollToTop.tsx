import { useEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router'

/**
 * A new navigation (push or replace, including a history page change) starts at the top of the
 * page. Back and forward (POP) and the first load are left to the browser (D25).
 */
export function ScrollToTop() {
  const { pathname, search } = useLocation()
  const navigationType = useNavigationType()

  useEffect(() => {
    if (navigationType !== 'POP') window.scrollTo(0, 0)
  }, [pathname, search, navigationType])

  return null
}
