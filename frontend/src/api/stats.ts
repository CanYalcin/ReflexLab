import { apiFetch, REQUEST_TIMEOUT_MS } from './client'

// GET /api/stats/me (docs/api-contract.md §4): aggregates over the caller's sessions only,
// computed when read. Reaction statistics cover valid attempts; the average is weighted by
// attempt. Averages and medians are rounded half up to 1 decimal by the server.

export type RecentSession = {
  id: string
  createdAt: string
  averageMs: number | null
}

export type Stats = {
  sessionCount: number
  attemptCount: number
  validCount: number
  falseStartCount: number
  timeoutCount: number
  bestMs: number | null
  averageMs: number | null
  medianMs: number | null
  /** Up to 20 most recent sessions, oldest → newest. */
  recentSessions: RecentSession[]
}

export function getStats(signal?: AbortSignal): Promise<Stats> {
  return apiFetch<Stats>('/stats/me', { signal, timeoutMs: REQUEST_TIMEOUT_MS })
}
