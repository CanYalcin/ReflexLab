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
  it.each([
    ['/', 'Dashboard'],
    ['/login', 'Log in'],
    ['/register', 'Register'],
    ['/play', 'Play'],
    ['/history', 'History'],
    ['/history/abc', 'Session abc'],
    ['/does-not-exist', 'Page not found'],
  ])('renders %s', (path, heading) => {
    renderAt(path)

    expect(screen.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument()
  })
})
