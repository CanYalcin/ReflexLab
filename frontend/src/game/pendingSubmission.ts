import { parseSessionResult, type SessionResult } from './sessionResult'

// The one pending (unconfirmed) submission per tab, mirrored to sessionStorage (D22,
// docs/api-contract.md §6.3). PostgreSQL is the permanent store of saved sessions; this record
// only protects a result until the server confirms it, and is removed as soon as it does.
// It holds the UUID, the payload, the owner's user id and a minimal state, never a credential
// or a server response body.

export const STORAGE_KEY = 'reflexlab.pendingSubmission'

export type StoredState =
  /** Not sent yet, waiting for login, or interrupted with an unknown outcome: safe to resend. */
  | { state: 'pending' }
  /** Automatic retries exhausted: wait for the user's Retry. */
  | { state: 'failed' }
  /** Any HTTP status other than 200/201, 401 or 5xx (D22): never resent automatically. Only the
   * status code is kept, never the response body. */
  | { state: 'rejected'; status: number }

export type PendingSubmission = {
  id: string
  result: SessionResult
  /** User id the submission is bound to; null until its first request (a guest's result). */
  ownerId: string | null
} & StoredState

export type KeyValueStorage = {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): void
}

/** sessionStorage, tolerating browsers that block it (then the state lives in memory only). */
export const browserSessionStorage: KeyValueStorage = {
  get(key) {
    try {
      return window.sessionStorage.getItem(key)
    } catch {
      return null
    }
  },
  set(key, value) {
    try {
      window.sessionStorage.setItem(key, value)
    } catch (error) {
      console.warn('[PlaySession] sessionStorage unavailable; the result is kept in memory only', error)
    }
  },
  remove(key) {
    try {
      window.sessionStorage.removeItem(key)
    } catch {
      // nothing stored, nothing to remove
    }
  },
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isHttpStatus = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 100 && (value as number) <= 599

export function savePending(storage: KeyValueStorage, submission: PendingSubmission): void {
  const { id, result, ownerId } = submission
  const record =
    submission.state === 'rejected'
      ? { id, result, ownerId, state: submission.state, status: submission.status }
      : { id, result, ownerId, state: submission.state }
  storage.set(STORAGE_KEY, JSON.stringify(record))
}

export function clearPending(storage: KeyValueStorage): void {
  storage.remove(STORAGE_KEY)
}

/** Restore the stored submission. Anything unreadable is dropped rather than trusted. */
export function loadPending(storage: KeyValueStorage): PendingSubmission | null {
  const raw = storage.get(STORAGE_KEY)
  if (raw === null) return null
  const parsed = parseRecord(raw)
  if (!parsed) {
    console.warn('[PlaySession] Dropped an unreadable pending submission')
    clearPending(storage)
  }
  return parsed
}

function parseRecord(raw: string): PendingSubmission | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const { id, result, ownerId, state, status } = value as Record<string, unknown>
  if (typeof id !== 'string' || !UUID_PATTERN.test(id)) return null
  if (ownerId !== null && typeof ownerId !== 'string') return null
  const parsedResult = parseSessionResult(result)
  if (!parsedResult.ok) return null
  const base = { id, result: parsedResult.result, ownerId }
  if (state === 'pending' || state === 'failed') return { ...base, state }
  if (state === 'rejected' && isHttpStatus(status)) return { ...base, state, status }
  return null
}
