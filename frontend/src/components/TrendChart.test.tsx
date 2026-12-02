import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { RecentSession } from '../api/stats'
import { TrendChart } from './TrendChart'

const s = (id: string, averageMs: number | null): RecentSession => ({
  id,
  createdAt: '2026-12-01T12:00:00Z',
  averageMs,
})

/** A ResizeObserver that reports `width` for the observed element right away. */
function stubWidth(width: number) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      callback: (entries: { contentRect: { width: number } }[]) => void
      constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
        this.callback = callback
      }
      observe() {
        this.callback([{ contentRect: { width } }])
      }
      disconnect() {}
    },
  )
}

describe('TrendChart', () => {
  it.each([320, 900])('draws in real pixels at the measured width (%i px), so labels keep their size', (width) => {
    stubWidth(width)
    const { container } = render(<TrendChart sessions={[s('a', 250), s('b', 240)]} />)

    const svg = container.querySelector('svg')!
    expect(svg).toHaveAttribute('viewBox', `0 0 ${width} 200`) // one SVG unit is one pixel
    expect(svg).toHaveAttribute('height', '200')
    const guide = container.querySelector('.trend-guide')!
    expect(Number(guide.getAttribute('x2'))).toBe(width - 16) // the plot reaches the right edge
  })

  it('draws three guide lines, labels the slowest and fastest, and says lower is faster', () => {
    const { container } = render(<TrendChart sessions={[s('a', 251.4), s('b', null), s('c', 230)]} />)

    expect(container.querySelectorAll('.trend-guide')).toHaveLength(3)
    expect(Array.from(container.querySelectorAll('.trend-label')).map((label) => label.textContent)).toEqual([
      '251.4 ms',
      '230 ms',
    ])
    expect(screen.getByText('Lower is faster.')).toBeInTheDocument()
  })

  it('draws one guide line for a flat chart', () => {
    const { container } = render(<TrendChart sessions={[s('a', 240), s('b', 240)]} />)
    expect(container.querySelectorAll('.trend-guide')).toHaveLength(1)
  })

  it('draws one line per run of values and leaves gaps for sessions without valid attempts', () => {
    const { container } = render(
      <TrendChart sessions={[s('a', 250), s('b', 240), s('c', null), s('d', 260), s('e', 230)]} />,
    )

    expect(container.querySelectorAll('polyline')).toHaveLength(2) // a–b, d–e
    expect(container.querySelectorAll('circle')).toHaveLength(4)
  })

  it('draws an isolated value as a dot', () => {
    const { container } = render(<TrendChart sessions={[s('a', null), s('b', 245), s('c', null)]} />)

    expect(container.querySelectorAll('polyline')).toHaveLength(0)
    expect(container.querySelectorAll('circle')).toHaveLength(1)
  })

  it('has an accessible summary and a text list of the values', () => {
    render(<TrendChart sessions={[s('a', 251.4), s('b', null), s('c', 230)]} />)

    expect(screen.getByRole('img', { name: /last 3 sessions.*from 230 ms to 251.4 ms/ })).toBeInTheDocument()
    expect(screen.getByText(/no valid reaction/)).toBeInTheDocument()
    expect(screen.getByText(/: 251\.4 ms$/)).toBeInTheDocument() // the hidden list item
  })

  it('handles a single value and a flat line', () => {
    render(<TrendChart sessions={[s('a', 240), s('b', 240)]} />)

    expect(screen.getByRole('img', { name: /240 ms\.$/ })).toBeInTheDocument()
  })

  it('shows a message instead of a chart when there is no value', () => {
    const { container } = render(<TrendChart sessions={[s('a', null)]} />)

    expect(container.querySelector('svg')).toBeNull()
    expect(screen.getByText(/no trend to show/)).toBeInTheDocument()
  })
})
