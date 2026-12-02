import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { App } from '../App'
import type { SessionDetail, SessionSummary } from '../api/sessions'
import { authStore } from '../auth/authStore'
import { ADA, holdAuthUnknown, json, pending, setAuth, stubApi } from '../test/api'

// The play route mounts Unity; keep its loader pending so no script is injected.
vi.mock('../game/unityLoader', () => ({ createUnity: vi.fn(() => new Promise(() => {})) }))

const ID = '7f1c2b9e-4a7d-4e38-9b6a-2f3c1d0e5a11'

const summary = (n: number, changes: Partial<SessionSummary> = {}): SessionSummary => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  createdAt: `2026-12-01T12:${String(n % 60).padStart(2, '0')}:00Z`,
  validCount: 3,
  falseStartCount: 1,
  timeoutCount: 1,
  bestMs: 228,
  averageMs: 244.3,
  ...changes,
})

const page = (items: SessionSummary[], total: number, offset = 0) => ({ items, total, limit: 20, offset })

const detail: SessionDetail = {
  ...summary(1, { id: ID }),
  schemaVersion: 1,
  attempts: [
    { index: 1, outcome: 'valid', reactionMs: 241, delayMs: 2310 },
    { index: 2, outcome: 'false_start', reactionMs: null, delayMs: 1875 },
    { index: 3, outcome: 'valid', reactionMs: 263, delayMs: 3120 },
    { index: 4, outcome: 'timeout', reactionMs: null, delayMs: 1450 },
    { index: 5, outcome: 'valid', reactionMs: 228, delayMs: 2790 },
  ],
}

const list = (offset: number) => `GET /api/sessions?limit=20&offset=${offset}`

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

describe('RequireAuth', () => {
  it('waits while the login is unknown', async () => {
    const { release } = holdAuthUnknown()
    renderAt('/history')

    expect(screen.getByRole('status')).toHaveTextContent('Checking your login…')
    await release()
  })

  it('offers a retry instead of a redirect when the server is unavailable', async () => {
    await setAuth('unavailable')
    renderAt('/history')

    expect(screen.getByRole('alert')).toHaveTextContent("Can't reach the server.")
    expect(screen.queryByRole('heading', { name: 'Log in' })).not.toBeInTheDocument()

    stubApi({ 'GET /api/auth/me': () => json(200, ADA), [list(0)]: () => json(200, page([], 0)) })
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Retry' }))

    expect(await screen.findByRole('heading', { name: 'History' })).toBeInTheDocument()
  })

  it('sends anonymous users to login and back to the protected page afterwards', async () => {
    await setAuth('anonymous')
    renderAt('/history?page=2')

    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument()

    stubApi({ 'POST /api/auth/login': () => json(200, ADA), [list(20)]: () => json(200, page([summary(21)], 21, 20)) })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByText('Sessions 21–21 of 21')).toBeInTheDocument()
  })

  it('logout on a protected page goes to login and returns there after logging in again', async () => {
    await setAuth('authenticated')
    stubApi({ [`GET /api/sessions/${ID}`]: () => json(200, detail) })
    renderAt(`/history/${ID}`)
    expect(await screen.findByText('241 ms')).toBeInTheDocument()

    stubApi({ 'POST /api/auth/logout': () => json(204, null) })
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))

    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument()
    expect(screen.queryByText('241 ms')).not.toBeInTheDocument() // no protected data while anonymous

    stubApi({ 'POST /api/auth/login': () => json(200, ADA), [`GET /api/sessions/${ID}`]: () => json(200, detail) })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByText('241 ms')).toBeInTheDocument()
  })
})

describe('history page', () => {
  it('shows a loading state', async () => {
    await setAuth('authenticated')
    stubApi({ [list(0)]: pending })
    renderAt('/history')

    expect(await screen.findByRole('status')).toHaveTextContent('Loading…')
  })

  it('lists sessions with links to their details', async () => {
    await setAuth('authenticated')
    stubApi({ [list(0)]: () => json(200, page([summary(2), summary(1, { bestMs: null, averageMs: null, validCount: 0 })], 2)) })
    renderAt('/history')

    const rows = await screen.findAllByRole('row')
    expect(rows).toHaveLength(3) // header + 2
    expect(within(rows[1]).getByText('3/5')).toBeInTheDocument()
    expect(within(rows[1]).getByText('244.3 ms')).toBeInTheDocument()
    expect(within(rows[2]).getAllByText('—')).toHaveLength(2)
    expect(within(rows[1]).getByRole('link')).toHaveAttribute('href', `/history/${summary(2).id}`)
    expect(screen.getByText('Sessions 1–2 of 2')).toBeInTheDocument()
  })

  it('shows an empty history with a link to play', async () => {
    await setAuth('authenticated')
    stubApi({ [list(0)]: () => json(200, page([], 0)) })
    renderAt('/history')

    expect(await screen.findByText(/No saved sessions yet/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Play a game' })).toHaveAttribute('href', '/play')
  })

  it.each(['abc', '0', '-1', '1.5', ''])('treats ?page=%s as page 1', async (value) => {
    await setAuth('authenticated')
    const fetchMock = stubApi({ [list(0)]: () => json(200, page([summary(1)], 1)) })
    renderAt(`/history?page=${value}`)

    expect(await screen.findByText('Sessions 1–1 of 1')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/sessions?limit=20&offset=0', expect.anything())
  })

  it('pages with Previous and Next', async () => {
    await setAuth('authenticated')
    const items = Array.from({ length: 20 }, (_, i) => summary(40 - i))
    stubApi({ [list(20)]: () => json(200, page(items, 45, 20)) })
    renderAt('/history?page=2')

    expect(await screen.findByText('Sessions 21–40 of 45')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Previous' })).toHaveAttribute('href', '/history?page=1')
    expect(screen.getByRole('link', { name: 'Next' })).toHaveAttribute('href', '/history?page=3')
  })

  it('disables Previous on the first page and Next on the last', async () => {
    await setAuth('authenticated')
    stubApi({ [list(0)]: () => json(200, page([summary(1)], 1)) })
    renderAt('/history')

    await screen.findByText('Sessions 1–1 of 1')
    expect(screen.queryByRole('link', { name: 'Previous' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Next' })).not.toBeInTheDocument()
  })

  it('shows a message with a link to page 1 beyond the last page', async () => {
    await setAuth('authenticated')
    stubApi({ [list(80)]: () => json(200, page([], 3, 80)) })
    renderAt('/history?page=5')

    expect(await screen.findByText(/No sessions on this page/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to page 1' })).toHaveAttribute('href', '/history')
  })

  it('shows an error with a working retry', async () => {
    await setAuth('authenticated')
    stubApi({ [list(0)]: () => json(500, { detail: 'boom' }) })
    renderAt('/history')

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load your history.")

    stubApi({ [list(0)]: () => json(200, page([summary(1)], 1)) })
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Sessions 1–1 of 1')).toBeInTheDocument()
  })

  it('becomes anonymous and redirects to login on 401', async () => {
    await setAuth('authenticated')
    stubApi({ [list(0)]: () => json(401, { detail: 'Not authenticated' }) })
    renderAt('/history')

    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument()
    expect(authStore.getState()).toEqual({ status: 'anonymous' })
  })

  it('returns to the same history page from a session', async () => {
    await setAuth('authenticated')
    const items = [summary(25, { id: ID })]
    stubApi({ [list(20)]: () => json(200, page(items, 21, 20)), [`GET /api/sessions/${ID}`]: () => json(200, detail) })
    renderAt('/history?page=2')

    fireEvent.click(within((await screen.findAllByRole('row'))[1]).getByRole('link'))
    expect(await screen.findByText('241 ms')).toBeInTheDocument()

    expect(screen.getByRole('link', { name: '← Back to history' })).toHaveAttribute('href', '/history?page=2')
  })
})

describe('session detail page', () => {
  it('shows the summary and the attempts', async () => {
    await setAuth('authenticated')
    stubApi({ [`GET /api/sessions/${ID}`]: () => json(200, detail) })
    renderAt(`/history/${ID}`)

    expect(await screen.findByText('Average 244.3 ms · Best 228 ms · 3/5 valid')).toBeInTheDocument()
    expect(screen.getAllByRole('row')).toHaveLength(6)
    expect(screen.getByText('Too early')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '← Back to history' })).toHaveAttribute('href', '/history')
  })

  it('shows "Session not found" for a 404 (also another user\'s session)', async () => {
    await setAuth('authenticated')
    stubApi({ [`GET /api/sessions/${ID}`]: () => json(404, { detail: 'Session not found' }) })
    renderAt(`/history/${ID}`)

    expect(await screen.findByRole('heading', { name: 'Session not found' })).toBeInTheDocument()
  })

  it('shows "Session not found" for an id that is not a UUID, without a request', async () => {
    await setAuth('authenticated')
    const fetchMock = stubApi({})
    renderAt('/history/not-a-uuid')

    expect(await screen.findByRole('heading', { name: 'Session not found' })).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows an error with a retry for other failures', async () => {
    await setAuth('authenticated')
    stubApi({ [`GET /api/sessions/${ID}`]: () => Promise.reject(new TypeError('Failed to fetch')) })
    renderAt(`/history/${ID}`)

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load this session.")
  })
})
