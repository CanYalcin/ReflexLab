// Retry-After (RFC 9110, section 10.2.3): `delay-seconds` or an `HTTP-date`. Shared by the
// frontend API client and the Cloudflare Worker proxy (edge/apiProxy.ts), so both accept exactly the same
// values. Pure: no DOM, no Date.parse (V8's Date.parse accepts values like "-5" and "1.5").
//
// - delay-seconds: one or more ASCII digits (a non-negative integer, e.g. the backend's "5").
// - HTTP-date: all three forms a recipient must accept (RFC 9110, section 5.6.7), checked field by
//   field, with the calendar date verified (no 31 February):
//     IMF-fixdate   Sun, 06 Nov 1994 08:49:37 GMT
//     rfc850-date   Sunday, 06-Nov-94 08:49:37 GMT
//     asctime-date  Sun Nov  6 08:49:37 1994
// Anything else is invalid: the caller must not invent a wait.

const SHORT_DAY = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)'
const LONG_DAY = '(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)'
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH = `(${MONTH_NAMES.join('|')})`
const TIME = '(\\d{2}):(\\d{2}):(\\d{2})'

const IMF_FIXDATE = new RegExp(`^${SHORT_DAY}, (\\d{2}) ${MONTH} (\\d{4}) ${TIME} GMT$`)
const RFC850_DATE = new RegExp(`^${LONG_DAY}, (\\d{2})-${MONTH}-(\\d{2}) ${TIME} GMT$`)
const ASCTIME_DATE = new RegExp(`^${SHORT_DAY} ${MONTH} ( \\d|\\d{2}) ${TIME} (\\d{4})$`)

/** Milliseconds since the epoch for a valid UTC calendar date and time, else null. */
function utc(year: number, month: number, day: number, hour: number, minute: number, second: number): number | null {
  if (hour > 23 || minute > 59 || second > 60) return null // 60: a leap second
  const date = new Date(0)
  date.setUTCFullYear(year, month, day) // not Date.UTC, which maps years 0–99 to 1900–1999
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return null
  date.setUTCHours(hour, minute, second, 0)
  return date.getTime()
}

/** An HTTP-date in any of its three forms, as epoch milliseconds; null if it is not one. */
export function parseHttpDate(value: string, now: number = Date.now()): number | null {
  let match = IMF_FIXDATE.exec(value)
  if (match) {
    const [, day, month, year, h, m, s] = match
    return utc(Number(year), MONTH_NAMES.indexOf(month), Number(day), Number(h), Number(m), Number(s))
  }
  match = RFC850_DATE.exec(value)
  if (match) {
    const [, day, month, yy, h, m, s] = match
    // Two-digit year: a date more than 50 years in the future means the most recent past year
    // with those digits (RFC 9110, section 5.6.7).
    const currentYear = new Date(now).getUTCFullYear()
    let year = Math.floor(currentYear / 100) * 100 + Number(yy)
    if (year > currentYear + 50) year -= 100
    return utc(year, MONTH_NAMES.indexOf(month), Number(day), Number(h), Number(m), Number(s))
  }
  match = ASCTIME_DATE.exec(value)
  if (match) {
    const [, month, day, h, m, s, year] = match
    return utc(Number(year), MONTH_NAMES.indexOf(month), Number(day.trim()), Number(h), Number(m), Number(s))
  }
  return null
}

/**
 * Seconds to wait from a Retry-After value: delay-seconds as given, an HTTP-date as the seconds
 * from `now` (rounded up; 0 for a date in the past). Null when absent or invalid.
 */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (value === null) return null
  const trimmed = value.trim()
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed)
    return Number.isSafeInteger(seconds) ? seconds : null
  }
  const date = parseHttpDate(trimmed, now)
  return date === null ? null : Math.max(0, Math.ceil((date - now) / 1000))
}

/** Whether a Retry-After value is valid in either form (the Worker proxy forwards only these). */
export function isValidRetryAfter(value: string): boolean {
  return parseRetryAfter(value) !== null
}
