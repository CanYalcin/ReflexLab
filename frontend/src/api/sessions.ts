import type { SessionResult } from '../game/sessionResult'
import { apiFetch, apiRequest, REQUEST_TIMEOUT_MS } from './client'

// POST /api/sessions (docs/api-contract.md, sections 4 and 6.3). The server takes the owner from
// the auth cookie; the body is exactly { id, schemaVersion, attempts }.

export type SessionSubmission = SessionResult & { id: string }

export type SubmitOutcome =
  /** 201 (created) or 200 (already saved, returned idempotently): saved in PostgreSQL. */
  | { kind: 'saved' }
  /** Network error, timeout or 5xx: retried automatically with the same id and body. */
  | { kind: 'retryable' }
  /** 401: the user is no longer authenticated. */
  | { kind: 'unauthorized' }
  /**
   * Any other HTTP status: never retried automatically (D22). 409 and 422 are terminal; 403 and
   * unexpected statuses can be retried manually. Only the status code is kept, never the body.
   */
  | { kind: 'rejected'; status: number }

/** 409 (the id belongs to another account) and 422 (invalid) would be rejected again. */
export const canRetryManually = (status: number) => status !== 409 && status !== 422

export async function submitSession(submission: SessionSubmission): Promise<SubmitOutcome> {
  const body = { id: submission.id, schemaVersion: submission.schemaVersion, attempts: submission.attempts }
  let status: number
  try {
    ;({ status } = await apiRequest('/sessions', {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: REQUEST_TIMEOUT_MS,
    }))
  } catch {
    return { kind: 'retryable' } // network error or timeout: the outcome is unknown, resend
  }
  if (status === 200 || status === 201) return { kind: 'saved' }
  if (status === 401) return { kind: 'unauthorized' }
  if (status >= 500 && status <= 599) return { kind: 'retryable' }
  return { kind: 'rejected', status }
}

// ---- History (M5): GET /api/sessions and GET /api/sessions/{id} -------------------------------

export type SessionSummary = {
  id: string
  createdAt: string
  validCount: number
  falseStartCount: number
  timeoutCount: number
  bestMs: number | null
  averageMs: number | null
}

export type SessionDetail = SessionSummary & {
  schemaVersion: number
  attempts: SessionResult['attempts']
}

export type SessionPage = {
  items: SessionSummary[]
  total: number
  limit: number
  offset: number
}

/** Fixed page size of the history (D24). */
export const HISTORY_PAGE_SIZE = 20

export function listSessions(
  { limit = HISTORY_PAGE_SIZE, offset = 0 }: { limit?: number; offset?: number },
  signal?: AbortSignal,
): Promise<SessionPage> {
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  return apiFetch<SessionPage>(`/sessions?${query}`, { signal, timeoutMs: REQUEST_TIMEOUT_MS })
}

export function getSession(id: string, signal?: AbortSignal): Promise<SessionDetail> {
  return apiFetch<SessionDetail>(`/sessions/${encodeURIComponent(id)}`, {
    signal,
    timeoutMs: REQUEST_TIMEOUT_MS,
  })
}
