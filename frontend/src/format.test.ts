import { describe, expect, it } from 'vitest'

import { formatDateTime, formatMs, formatRate, formatShortDateTime, formatWait } from './format'

describe('format', () => {
  it('formats milliseconds and missing values', () => {
    expect(formatMs(241)).toBe('241 ms')
    expect(formatMs(244.3)).toBe('244.3 ms')
    expect(formatMs(null)).toBe('—')
  })

  it('has a compact date form without the year for narrow screens', () => {
    const iso = '2026-12-02T10:26:00Z'
    expect(formatDateTime(iso)).toMatch(/2026/)
    expect(formatShortDateTime(iso)).not.toMatch(/2026/)
    expect(formatShortDateTime(iso).length).toBeLessThan(formatDateTime(iso).length)
  })

  it('formats the valid rate as a whole percentage, 0% without attempts', () => {
    expect(formatRate(51, 60)).toBe('85%')
    expect(formatRate(5, 5)).toBe('100%')
    expect(formatRate(0, 0)).toBe('0%')
  })

  it('formats a Retry-After wait in seconds, then whole minutes rounded up', () => {
    expect(formatWait(0)).toBe('a moment')
    expect(formatWait(1)).toBe('1 second')
    expect(formatWait(5)).toBe('5 seconds')
    expect(formatWait(59)).toBe('59 seconds')
    expect(formatWait(60)).toBe('1 minute')
    expect(formatWait(61)).toBe('2 minutes')
    expect(formatWait(900)).toBe('15 minutes')
  })
})
