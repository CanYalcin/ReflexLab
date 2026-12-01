// SessionResult schema version 1 (docs/api-contract.md, sections 4 and 6.1).
// The same rules are enforced by POST /api/sessions in M4; React validates first so an invalid
// payload is shown as an error and never submitted.

export type Outcome = 'valid' | 'false_start' | 'timeout'

export type Attempt = {
  index: number
  outcome: Outcome
  reactionMs: number | null
  delayMs: number
}

export type SessionResult = {
  schemaVersion: 1
  attempts: Attempt[] // ordered by index
}

export const ATTEMPTS_PER_SESSION = 5
const OUTCOMES: readonly Outcome[] = ['valid', 'false_start', 'timeout']

export type SessionResultParse = { ok: true; result: SessionResult } | { ok: false; error: string }

const isInteger = (value: unknown): value is number => Number.isInteger(value)
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function parseAttempt(value: unknown, position: number): Attempt | string {
  if (!isRecord(value)) return `attempt ${position} is not an object`
  const { index, outcome, reactionMs, delayMs } = value
  if (!isInteger(index)) return `attempt ${position}: index must be an integer`
  if (typeof outcome !== 'string' || !OUTCOMES.includes(outcome as Outcome)) {
    return `attempt ${index}: unknown outcome`
  }
  if (outcome === 'valid') {
    if (!isInteger(reactionMs) || reactionMs < 100 || reactionMs > 1999) {
      return `attempt ${index}: a valid reactionMs must be an integer in [100, 1999]`
    }
  } else if (reactionMs !== null) {
    return `attempt ${index}: reactionMs must be null for ${outcome}`
  }
  if (!isInteger(delayMs) || delayMs < 1000 || delayMs > 3500) {
    return `attempt ${index}: delayMs must be an integer in [1000, 3500]`
  }
  return { index, outcome: outcome as Outcome, reactionMs: reactionMs as number | null, delayMs }
}

/** Validate an untrusted `sessionCompleted` payload against schema version 1. */
export function parseSessionResult(payload: unknown): SessionResultParse {
  if (!isRecord(payload)) return { ok: false, error: 'payload is not an object' }
  if (payload.schemaVersion !== 1) return { ok: false, error: 'unsupported schemaVersion' }
  if (!Array.isArray(payload.attempts) || payload.attempts.length !== ATTEMPTS_PER_SESSION) {
    return { ok: false, error: `expected exactly ${ATTEMPTS_PER_SESSION} attempts` }
  }

  const attempts: Attempt[] = []
  for (const [position, value] of payload.attempts.entries()) {
    const attempt = parseAttempt(value, position + 1)
    if (typeof attempt === 'string') return { ok: false, error: attempt }
    attempts.push(attempt)
  }
  attempts.sort((a, b) => a.index - b.index)
  if (attempts.some((attempt, i) => attempt.index !== i + 1)) {
    return { ok: false, error: 'attempt indexes must be exactly 1 to 5' }
  }
  return { ok: true, result: { schemaVersion: 1, attempts } }
}

export type SessionSummary = { validCount: number; bestMs: number | null; averageMs: number | null }

export function summarize(result: SessionResult): SessionSummary {
  const times = result.attempts.flatMap((a) => (a.reactionMs === null ? [] : [a.reactionMs]))
  if (times.length === 0) return { validCount: 0, bestMs: null, averageMs: null }
  const average = times.reduce((sum, t) => sum + t, 0) / times.length
  return { validCount: times.length, bestMs: Math.min(...times), averageMs: Math.round(average * 10) / 10 }
}
