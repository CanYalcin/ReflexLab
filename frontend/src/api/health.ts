import { ApiError, apiFetch } from './client'

export type Health = {
  status: 'ok' | 'degraded'
  database: 'ok' | 'unreachable'
}

function isHealth(value: unknown): value is Health {
  return typeof value === 'object' && value !== null && 'status' in value && 'database' in value
}

/**
 * Application and database readiness check.
 * A 503 is a meaningful answer ("degraded"), not a transport failure.
 */
export async function getHealth(signal?: AbortSignal): Promise<Health> {
  try {
    return await apiFetch<Health>('/health', { signal })
  } catch (error) {
    if (error instanceof ApiError && error.status === 503 && isHealth(error.body)) {
      return error.body
    }
    throw error
  }
}
