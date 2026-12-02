import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import type { Stats } from '../api/stats'
import { ADA, holdAuthUnknown, json, setAuth, stubApi } from '../test/api'
import { DashboardPage } from './DashboardPage'

const stats: Stats = {
  sessionCount: 12,
  attemptCount: 60,
  validCount: 51,
  falseStartCount: 6,
  timeoutCount: 3,
  bestMs: 198,
  averageMs: 247.3,
  medianMs: 244,
  recentSessions: [
    { id: 'a', createdAt: '2026-12-01T10:00:00Z', averageMs: 251.4 },
    { id: 'b', createdAt: '2026-12-01T11:00:00Z', averageMs: null },
    { id: 'c', createdAt: '2026-12-01T12:00:00Z', averageMs: 240 },
  ],
}

const renderDashboard = () =>
  render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  )

describe('dashboard', () => {
  it('shows guests an introduction and never requests statistics', async () => {
    await setAuth('anonymous')
    const fetchMock = stubApi({})
    renderDashboard()

    expect(screen.getByRole('heading', { name: 'Reflex Lab' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Play' })).toHaveAttribute('href', '/play')
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('waits while the login is unknown, without requesting statistics', async () => {
    const { fetchMock, release } = holdAuthUnknown()
    renderDashboard()

    expect(screen.getByRole('status')).toHaveTextContent('Checking your login…')
    expect(fetchMock).not.toHaveBeenCalledWith('/api/stats/me', expect.anything())
    await release()
  })

  it('offers a retry when the server is unavailable, not the guest view', async () => {
    await setAuth('unavailable')
    renderDashboard()

    expect(screen.getByRole('alert')).toHaveTextContent("Can't reach the server.")
    expect(screen.queryByRole('link', { name: 'Play' })).not.toBeInTheDocument()

    stubApi({ 'GET /api/auth/me': () => json(200, ADA), 'GET /api/stats/me': () => json(200, stats) })
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Average')).toBeInTheDocument()
    expect(screen.getByText('Average').nextElementSibling).toHaveTextContent('247.3 ms')
  })

  it('shows the statistics tiles, outcome counts, trend and history link', async () => {
    await setAuth('authenticated')
    stubApi({ 'GET /api/stats/me': () => json(200, stats) })
    renderDashboard()

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    const tile = (label: string) => screen.getByText(label).nextElementSibling?.textContent
    expect(await screen.findByText('Sessions')).toBeInTheDocument()
    expect(tile('Sessions')).toBe('12')
    expect(tile('Best')).toBe('198 ms')
    expect(tile('Average')).toBe('247.3 ms')
    expect(tile('Median')).toBe('244 ms')
    expect(tile('Valid rate')).toBe('85%') // 51 / 60
    const counts = screen.getByText('51 valid').parentElement!
    expect(Array.from(counts.children).map((chip) => [chip.textContent, chip.className])).toEqual([
      ['51 valid', 'outcome outcome-valid'],
      ['6 too early', 'outcome outcome-false-start'],
      ['3 too slow', 'outcome outcome-timeout'],
      ['of 60 attempts', 'outcome-total'],
    ])
    expect(screen.getByRole('img', { name: /last 3 sessions/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View your history' })).toHaveAttribute('href', '/history')
  })

  it('leads with the reaction-time tiles, as figures with a separate unit', async () => {
    await setAuth('authenticated')
    stubApi({ 'GET /api/stats/me': () => json(200, stats) })
    const { container } = renderDashboard()

    await screen.findByText('Best')
    const tiles = Array.from(container.querySelectorAll('.stat-tile'))
    expect(tiles.map((tile) => tile.querySelector('dt')?.textContent)).toEqual([
      'Best',
      'Average',
      'Median',
      'Sessions',
      'Valid rate',
    ])
    expect(tiles.map((tile) => tile.classList.contains('stat-tile-time'))).toEqual([true, true, true, false, false])
    expect(tiles[0].querySelector('.stat-unit')).toHaveTextContent('ms')
    expect(screen.getByRole('region', { name: 'Trend' })).toContainElement(screen.getByRole('img', { name: /last 3 sessions/ }))
  })

  it('shows dashes for statistics without valid attempts', async () => {
    await setAuth('authenticated')
    stubApi({
      'GET /api/stats/me': () =>
        json(200, {
          ...stats,
          sessionCount: 1,
          attemptCount: 5,
          validCount: 0,
          falseStartCount: 5,
          timeoutCount: 0,
          bestMs: null,
          averageMs: null,
          medianMs: null,
          recentSessions: [{ id: 'a', createdAt: '2026-12-01T10:00:00Z', averageMs: null }],
        }),
    })
    renderDashboard()

    expect(await screen.findByText('Valid rate')).toBeInTheDocument()
    expect(screen.getByText('Valid rate').nextElementSibling?.textContent).toBe('0%')
    expect(screen.getByText('Best').nextElementSibling?.textContent).toBe('—')
    expect(screen.getByText(/no trend to show/)).toBeInTheDocument()
  })

  it('shows a first-game message when there are no sessions', async () => {
    await setAuth('authenticated')
    stubApi({
      'GET /api/stats/me': () =>
        json(200, {
          sessionCount: 0,
          attemptCount: 0,
          validCount: 0,
          falseStartCount: 0,
          timeoutCount: 0,
          bestMs: null,
          averageMs: null,
          medianMs: null,
          recentSessions: [],
        }),
    })
    renderDashboard()

    expect(await screen.findByRole('link', { name: 'Play your first game' })).toHaveAttribute('href', '/play')
  })

  it('reserves the tiles and the trend card while the statistics load (N2)', async () => {
    await setAuth('authenticated')
    stubApi({ 'GET /api/stats/me': () => new Promise<Response>(() => {}) })
    const { container } = renderDashboard()

    expect(await screen.findByRole('status')).toHaveTextContent('Loading…')
    const placeholder = container.querySelector('.dashboard > [aria-hidden="true"]')!
    expect(placeholder.querySelectorAll('.stat-tile')).toHaveLength(5)
    expect(placeholder.querySelectorAll('.stat-tile-time')).toHaveLength(3)
    expect(placeholder.querySelector('.trend-card .placeholder-block')).toHaveStyle({ height: '200px' })
    expect(screen.queryByText('Sessions')).not.toBeInTheDocument() // no labels or values to mistake for data
  })

  it('shows an error with a retry', async () => {
    await setAuth('authenticated')
    stubApi({ 'GET /api/stats/me': () => json(503, { detail: 'x' }) })
    renderDashboard()

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load your statistics.")
  })

  it('falls back to the guest view on 401', async () => {
    await setAuth('authenticated')
    stubApi({ 'GET /api/stats/me': () => json(401, { detail: 'Not authenticated' }) })
    renderDashboard()

    expect(await screen.findByRole('link', { name: 'Play' })).toBeInTheDocument()
    expect(screen.queryByText('Sessions')).not.toBeInTheDocument()
  })
})
