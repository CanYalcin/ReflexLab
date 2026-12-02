// Display formatting shared by the history, detail and dashboard pages.

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const shortDateTime = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
})

/** An ISO timestamp in the browser's timezone and locale (architecture §7). */
export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso))
}

/** The compact form for narrow screens, without the year (for example "Dec 2, 10:26 AM"). */
export function formatShortDateTime(iso: string): string {
  return shortDateTime.format(new Date(iso))
}

/** Milliseconds as "241 ms" / "244.3 ms", or an em dash for a missing value. */
export function formatMs(value: number | null): string {
  return value === null ? '—' : `${value} ms`
}

/** Valid rate as a whole percentage; 0% when there are no attempts (D24). */
export function formatRate(part: number, whole: number): string {
  return whole === 0 ? '0%' : `${Math.round((part / whole) * 100)}%`
}
