import { describe, expect, it } from 'vitest'

import { isValidRetryAfter, parseHttpDate, parseRetryAfter } from './retryAfter'

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0) // Wed, 02 Dec 2026 12:00:00 GMT

describe('delay-seconds', () => {
  it.each([
    ['0', 0],
    ['5', 5], // what the backend sends for 503 (M7.2)
    ['600', 600],
    ['3600', 3600], // the registration window
    ['31536000', 31_536_000], // a larger value: one year
    ['05', 5], // 1*DIGIT allows leading zeros
    [' 5 ', 5], // optional whitespace around the field value
  ])('%j is %i seconds', (value, seconds) => {
    expect(parseRetryAfter(value, NOW)).toBe(seconds)
    expect(isValidRetryAfter(value)).toBe(true)
  })

  it('rejects an integer beyond the safe range instead of rounding it', () => {
    expect(parseRetryAfter('9007199254740993', NOW)).toBeNull()
  })
})

describe('HTTP-date', () => {
  it.each([
    ['Wed, 02 Dec 2026 12:01:30 GMT', 90], // IMF-fixdate
    ['Wednesday, 02-Dec-26 12:01:30 GMT', 90], // rfc850-date (obsolete form)
    ['Wed Dec  2 12:01:30 2026', 90], // asctime-date (obsolete form)
    ['Thu, 03 Dec 2026 12:00:00 GMT', 86_400],
    ['Wed, 02 Dec 2026 12:00:00 GMT', 0], // now
    ['Wed, 02 Dec 2026 12:00:00.5 GMT', null], // no fractions
  ])('%j is %j seconds from now', (value, seconds) => {
    expect(parseRetryAfter(value, NOW)).toBe(seconds)
  })

  it('rounds a partial second up', () => {
    expect(parseRetryAfter('Wed, 02 Dec 2026 12:00:01 GMT', NOW - 500)).toBe(2)
  })

  it.each(['Wed, 02 Dec 2026 11:00:00 GMT', 'Sun, 06 Nov 1994 08:49:37 GMT', 'Sunday, 06-Nov-94 08:49:37 GMT'])(
    'a past date %j means no wait (0), not an error',
    (value) => {
      expect(parseRetryAfter(value, NOW)).toBe(0)
    },
  )

  it('reads a two-digit year more than 50 years ahead as the past century', () => {
    expect(new Date(parseHttpDate('Sunday, 06-Nov-94 08:49:37 GMT', NOW)!).getUTCFullYear()).toBe(1994)
    expect(new Date(parseHttpDate('Monday, 06-Nov-34 08:49:37 GMT', NOW)!).getUTCFullYear()).toBe(2034)
  })

  it.each([
    'Wed, 31 Feb 2026 12:00:00 GMT', // no such day
    'Wed, 02 Dec 2026 24:00:00 GMT', // hour out of range
    'Wed, 02 Dec 2026 12:60:00 GMT', // minute out of range
    'Wed, 2 Dec 2026 12:00:00 GMT', // IMF-fixdate needs two-digit days
    'wed, 02 dec 2026 12:00:00 GMT', // names are case-sensitive
    'Wed, 02 Dec 2026 12:00:00 UTC', // only GMT
    'Wed, 02 Dec 2026 12:00:00 +0000',
    'Wed, 02 Dek 2026 12:00:00 GMT', // no such month
    'Xyz, 02 Dec 2026 12:00:00 GMT', // no such day name
    '2026-12-03T12:00:00Z', // ISO 8601 is not an HTTP-date
    'Dec 3 2026',
    '12/03/2026',
  ])('rejects %j', (value) => {
    expect(parseHttpDate(value, NOW)).toBeNull()
    expect(parseRetryAfter(value, NOW)).toBeNull()
  })
})

describe('invalid values: no wait is invented', () => {
  it.each([
    ['missing', null],
    ['empty', ''],
    ['negative', '-5'],
    ['negative zero', '-0'],
    ['decimal', '1.5'],
    ['decimal integer', '5.0'],
    ['signed', '+5'],
    ['with a unit', '5s'],
    ['words', '5 seconds'],
    ['hex', '0x10'],
    ['exponent', '1e3'],
    ['text', 'soon'],
  ])('%s (%j) is invalid', (_, value) => {
    expect(parseRetryAfter(value, NOW)).toBeNull()
    if (value !== null) expect(isValidRetryAfter(value)).toBe(false)
  })

  it('reads a bare number as delay-seconds, never as a year (V8 would parse "2026" as a date)', () => {
    expect(parseRetryAfter('2026', NOW)).toBe(2026)
  })

  it('does not fall for V8 accepting "-5" and "1.5" as dates', () => {
    expect(Number.isNaN(Date.parse('-5'))).toBe(false) // the leniency this module avoids
    expect(Number.isNaN(Date.parse('1.5'))).toBe(false)
    expect(parseRetryAfter('-5', NOW)).toBeNull()
    expect(parseRetryAfter('1.5', NOW)).toBeNull()
  })
})
