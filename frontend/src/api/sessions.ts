import type { SessionResult } from '../game/sessionResult'
import { apiRequest, REQUEST_TIMEOUT_MS } from './client'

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
