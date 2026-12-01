// Redirect back after login or registration (docs/development-plan.md, M4 "Auth UI").
// The previous location travels in router location state, never in the URL, so it cannot be
// turned into an open redirect by a crafted link. It must still be an in-app path.

export const DEFAULT_AFTER_LOGIN = '/play'

export type FromState = { from: string }

const AUTH_PAGES = ['/login', '/register']

export function redirectTarget(locationState: unknown): string {
  const from =
    typeof locationState === 'object' && locationState !== null
      ? (locationState as Partial<FromState>).from
      : undefined
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//')) {
    return DEFAULT_AFTER_LOGIN
  }
  const path = from.split(/[?#]/, 1)[0]
  return AUTH_PAGES.includes(path) ? DEFAULT_AFTER_LOGIN : from
}

export const isAuthPage = (pathname: string) => AUTH_PAGES.includes(pathname)
