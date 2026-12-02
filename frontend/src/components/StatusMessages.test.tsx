import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { RequireAuth } from '../auth/RequireAuth'
import { DashboardPage } from '../pages/DashboardPage'
import { holdAuthUnknown } from '../test/api'
import { CheckingLogin, ServerUnavailable, WAKING_HINT, WAKING_HINT_DELAY_MS } from './StatusMessages'

afterEach(() => {
  vi.useRealTimers()
})

describe('CheckingLogin (API cold start, D26)', () => {
  it('first says only that it is checking, then explains a possible cold start', () => {
    vi.useFakeTimers()
    render(<CheckingLogin whileWaiting={<p>extra</p>} />)

    expect(screen.getByRole('status')).toHaveTextContent('Checking your login…')
    expect(screen.queryByText(WAKING_HINT)).not.toBeInTheDocument()
    expect(screen.queryByText('extra')).not.toBeInTheDocument()

    act(() => vi.advanceTimersByTime(WAKING_HINT_DELAY_MS))

    expect(screen.getByRole('status')).toHaveTextContent(WAKING_HINT)
    expect(screen.getByText('extra')).toBeInTheDocument()
  })
})

describe('ServerUnavailable', () => {
  it('explains a cold start and offers a manual retry only', () => {
    const onRetry = vi.fn()
    render(<ServerUnavailable onRetry={onRetry} />)

    expect(screen.getByRole('alert')).toHaveTextContent("Can't reach the server.")
    expect(screen.getByRole('alert')).toHaveTextContent('starting up after a period of inactivity')
    act(() => screen.getByRole('button', { name: 'Retry' }).click())
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})

describe('waiting for a slow login check', () => {
  it('the dashboard lets a visitor play while the API wakes up, without any extra request', async () => {
    const { fetchMock, release } = holdAuthUnknown()
    vi.useFakeTimers()
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('link', { name: 'play' })).not.toBeInTheDocument()

    act(() => vi.advanceTimersByTime(WAKING_HINT_DELAY_MS))

    expect(screen.getByRole('status')).toHaveTextContent(WAKING_HINT)
    expect(screen.getByRole('link', { name: 'play' })).toHaveAttribute('href', '/play')
    expect(fetchMock).toHaveBeenCalledTimes(1) // only the one /api/auth/me
    vi.useRealTimers()
    await release()
  })

  it('a protected page explains the wait and still never redirects while unknown', async () => {
    const { release } = holdAuthUnknown()
    vi.useFakeTimers()
    render(
      <MemoryRouter initialEntries={['/history']}>
        <RequireAuth>
          <h1>History</h1>
        </RequireAuth>
      </MemoryRouter>,
    )

    act(() => vi.advanceTimersByTime(WAKING_HINT_DELAY_MS))

    expect(screen.getByRole('status')).toHaveTextContent(WAKING_HINT)
    expect(screen.queryByRole('heading', { name: 'History' })).not.toBeInTheDocument()
    vi.useRealTimers()
    await release()
  })
})
