import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router'
import { useEffect } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { App } from '../App'
import { ADA, holdAuthUnknown, json, pending, setAuth, stubApi } from '../test/api'

// /play mounts the Unity game; keep its loader pending so no script is injected.
vi.mock('../game/unityLoader', () => ({ createUnity: vi.fn(() => new Promise(() => {})) }))

const ID = '7f1c2b9e-4a7d-4e38-9b6a-2f3c1d0e5a11'

/** Exposes the router's navigate() to the test, for back and forward. */
let navigate: ReturnType<typeof useNavigate> = () => {}
function NavigateProbe() {
  const routerNavigate = useNavigate()
  useEffect(() => {
    navigate = routerNavigate
  }, [routerNavigate])
  return null
}

function renderAt(entries: string[], initialIndex = entries.length - 1) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={initialIndex}>
      <NavigateProbe />
      <App />
    </MemoryRouter>,
  )
}

describe('skip link and landmarks', () => {
  it('starts with a skip link that moves focus to the main content', async () => {
    const { release } = holdAuthUnknown()
    renderAt(['/'])

    const skip = screen.getByRole('link', { name: 'Skip to content' })
    expect(skip).toHaveAttribute('href', '#main')
    expect(document.body.querySelector('a, button, select')).toBe(skip) // first focusable control

    fireEvent.click(skip)
    expect(screen.getByRole('main')).toHaveFocus()
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
    await release()
  })

  it('labels the header navigation', async () => {
    const { release } = holdAuthUnknown()
    renderAt(['/'])

    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(within(nav).getAllByRole('link').map((link) => link.textContent)).toEqual(['Dashboard', 'Play', 'History'])
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
    await release()
  })

  it('keeps the theme control in the header and the full email in a title', async () => {
    await setAuth('authenticated')
    stubApi({ 'GET /api/stats/me': pending })
    renderAt(['/'])

    const header = screen.getByRole('banner')
    expect(within(header).getByRole('combobox', { name: 'Theme' })).toBeInTheDocument()
    expect(within(header).getByText(ADA.email)).toHaveAttribute('title', ADA.email)
  })
})

describe('page titles', () => {
  it.each([
    ['/', 'ReflexTest'],
    ['/login', 'Log in · ReflexTest'],
    ['/register', 'Register · ReflexTest'],
    ['/play', 'Play · ReflexTest'],
    ['/nowhere', 'Page not found · ReflexTest'],
  ])('sets "%s" for a guest', async (path, title) => {
    await setAuth('anonymous')
    renderAt([path])

    await waitFor(() => expect(document.title).toBe(title))
  })

  it.each([
    ['/', 'Dashboard · ReflexTest'],
    ['/history', 'History · ReflexTest'],
    [`/history/${ID}`, 'Session · ReflexTest'],
    ['/history/not-a-uuid', 'Session not found · ReflexTest'],
  ])('sets "%s" when logged in', async (path, title) => {
    await setAuth('authenticated')
    stubApi({
      'GET /api/stats/me': pending,
      'GET /api/sessions?limit=20&offset=0': pending,
      [`GET /api/sessions/${ID}`]: pending,
    })
    renderAt([path])

    await waitFor(() => expect(document.title).toBe(title))
  })

  it('names a missing session after the 404', async () => {
    await setAuth('authenticated')
    stubApi({ [`GET /api/sessions/${ID}`]: () => json(404, { detail: 'Not found' }) })
    renderAt([`/history/${ID}`])

    await waitFor(() => expect(document.title).toBe('Session not found · ReflexTest'))
  })
})

describe('scroll position', () => {
  it('scrolls to the top on a new navigation, not on the first load', async () => {
    await setAuth('anonymous')
    const scrollTo = vi.spyOn(window, 'scrollTo')
    renderAt(['/'])
    expect(scrollTo).not.toHaveBeenCalled()

    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Play' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Play' })).toBeInTheDocument()
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
  })

  it('leaves back and forward to the browser', async () => {
    await setAuth('anonymous')
    renderAt(['/login', '/play'])
    const scrollTo = vi.spyOn(window, 'scrollTo')

    navigate(-1)
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeInTheDocument()
    navigate(1)
    expect(await screen.findByRole('heading', { level: 1, name: 'Play' })).toBeInTheDocument()

    expect(scrollTo).not.toHaveBeenCalled()
  })
})
