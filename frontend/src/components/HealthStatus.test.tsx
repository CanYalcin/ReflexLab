import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { HealthStatus } from './HealthStatus'

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('HealthStatus', () => {
  it('shows ok when the API and database are ready', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ status: 'ok', database: 'ok' }, 200))
    vi.stubGlobal('fetch', fetchMock)

    render(<HealthStatus />)

    expect(await screen.findByText('API: ok · Database: ok')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/health', expect.anything())
  })

  it('shows degraded when the API reports 503', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ status: 'degraded', database: 'unreachable' }, 503)),
    )

    render(<HealthStatus />)

    expect(await screen.findByText('API: degraded · Database: unreachable')).toBeInTheDocument()
  })

  it('shows unreachable when the request fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    render(<HealthStatus />)

    expect(await screen.findByText('API: unreachable')).toBeInTheDocument()
  })
})
