import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { App } from './App'

// /play mounts the Unity game; keep its loader pending so no script is injected.
vi.mock('./game/unityLoader', () => ({ createUnity: vi.fn(() => new Promise(() => {})) }))

function renderAt(path: string) {
  // The dashboard checks API health on mount; keep it pending so no network is used.
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

describe('App routing', () => {
  // The login check never answers here (fetch stays pending), so the auth state is `unknown`.
  it.each([
    ['/', 'ReflexTest'],
    ['/login', 'Log in'],
    ['/register', 'Register'],
    ['/play', 'Play'],
    ['/privacy', 'Privacy'],
    ['/does-not-exist', 'Page not found'],
  ])('renders %s', (path, heading) => {
    renderAt(path)

    expect(screen.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument()
  })

  it.each(['/history', '/history/abc'])('protects %s until the login is known', (path) => {
    renderAt(path)

    expect(screen.getByRole('status')).toHaveTextContent('Checking your login…')
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
  })

  it.each(['/', '/register'])('links to the privacy page from %s', (path) => {
    renderAt(path)

    for (const link of screen.getAllByRole('link', { name: 'Privacy' })) {
      expect(link).toHaveAttribute('href', '/privacy')
    }
  })

  it('no longer shows the API health line', () => {
    renderAt('/')

    expect(screen.queryByText(/API:/)).not.toBeInTheDocument()
  })
})
