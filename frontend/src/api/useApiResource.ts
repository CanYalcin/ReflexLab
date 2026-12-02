import { useEffect, useRef, useState } from 'react'

import { authStore } from '../auth/authStore'
import { ApiError } from './client'

// Minimal data loading for read-only pages (M5). No data-fetching library: one request per key,
// aborted when the key changes or the component unmounts, and a manual retry.

export type ResourceState<T> =
  | { status: 'loading' }
  | { status: 'ok'; data: T }
  /** `httpStatus` is set for HTTP errors (e.g. 404); absent for network errors and timeouts. */
  | { status: 'error'; httpStatus?: number }

type Stored<T> = ResourceState<T> & { key: string | null; attempt: number }

/**
 * Load `key`'s data with `load`. A `null` key loads nothing (the state stays `loading`).
 * A 401 means the login expired: the auth store becomes anonymous, so `RequireAuth` redirects to
 * the login page (or the dashboard falls back to its guest view).
 */
export function useApiResource<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
): { state: ResourceState<T>; retry: () => void } {
  const [attempt, setAttempt] = useState(0)
  const [stored, setStored] = useState<Stored<T>>({ status: 'loading', key: null, attempt: -1 })
  const loadRef = useRef(load)

  useEffect(() => {
    loadRef.current = load
  })

  useEffect(() => {
    if (key === null) return
    const controller = new AbortController()
    loadRef.current(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setStored({ status: 'ok', data, key, attempt })
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        if (error instanceof ApiError && error.status === 401) authStore.markAnonymous()
        const httpStatus = error instanceof ApiError ? error.status : undefined
        setStored({ status: 'error', httpStatus, key, attempt })
      },
    )
    return () => controller.abort()
  }, [key, attempt])

  // A result for another key or an older attempt is stale: show loading instead of old data.
  const current = stored.key === key && stored.attempt === attempt
  const state: ResourceState<T> = current ? stripMeta(stored) : { status: 'loading' }
  return { state, retry: () => setAttempt((n) => n + 1) }
}

function stripMeta<T>(stored: Stored<T>): ResourceState<T> {
  if (stored.status === 'ok') return { status: 'ok', data: stored.data }
  if (stored.status === 'error') return { status: 'error', httpStatus: stored.httpStatus }
  return { status: 'loading' }
}
