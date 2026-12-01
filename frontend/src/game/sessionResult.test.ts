import { describe, expect, it } from 'vitest'

import { parseSessionResult, summarize } from './sessionResult'

const contractExample = {
  schemaVersion: 1,
  attempts: [
    { index: 1, outcome: 'valid', reactionMs: 241, delayMs: 2310 },
    { index: 2, outcome: 'false_start', reactionMs: null, delayMs: 1875 },
    { index: 3, outcome: 'valid', reactionMs: 263, delayMs: 3120 },
    { index: 4, outcome: 'timeout', reactionMs: null, delayMs: 1450 },
    { index: 5, outcome: 'valid', reactionMs: 228, delayMs: 2790 },
  ],
}

const withAttempt = (position: number, changes: Record<string, unknown>) => ({
  ...contractExample,
  attempts: contractExample.attempts.map((a, i) => (i === position ? { ...a, ...changes } : a)),
})

describe('parseSessionResult', () => {
  it('accepts the contract example', () => {
    expect(parseSessionResult(contractExample)).toEqual({ ok: true, result: contractExample })
  })

  it('orders attempts by index', () => {
    const shuffled = { ...contractExample, attempts: [...contractExample.attempts].reverse() }

    const parsed = parseSessionResult(shuffled)

    expect(parsed.ok && parsed.result.attempts.map((a) => a.index)).toEqual([1, 2, 3, 4, 5])
  })

  it.each([
    ['not an object', 'nope'],
    ['unknown schema version', { ...contractExample, schemaVersion: 2 }],
    ['four attempts', { ...contractExample, attempts: contractExample.attempts.slice(0, 4) }],
    ['six attempts', { ...contractExample, attempts: [...contractExample.attempts, contractExample.attempts[0]] }],
    ['duplicate index', withAttempt(1, { index: 1 })],
    ['index out of range', withAttempt(4, { index: 6 })],
    ['unknown outcome', withAttempt(0, { outcome: 'great' })],
    ['valid without reactionMs', withAttempt(0, { reactionMs: null })],
    ['valid below 100 ms', withAttempt(0, { reactionMs: 99 })],
    ['valid at 2000 ms', withAttempt(0, { reactionMs: 2000 })],
    ['fractional reactionMs', withAttempt(0, { reactionMs: 241.5 })],
    ['false start with reactionMs', withAttempt(1, { reactionMs: 150 })],
    ['timeout with reactionMs', withAttempt(3, { reactionMs: 2100 })],
    ['delay below 1000', withAttempt(2, { delayMs: 999 })],
    ['delay above 3500', withAttempt(2, { delayMs: 3501 })],
  ])('rejects %s', (_label, payload) => {
    expect(parseSessionResult(payload).ok).toBe(false)
  })

  it('accepts the rule boundaries', () => {
    const boundaries = withAttempt(0, { reactionMs: 100, delayMs: 1000 })
    boundaries.attempts[2] = { ...boundaries.attempts[2], reactionMs: 1999, delayMs: 3500 }

    expect(parseSessionResult(boundaries).ok).toBe(true)
  })
})

describe('summarize', () => {
  it('summarises valid attempts only', () => {
    const parsed = parseSessionResult(contractExample)
    if (!parsed.ok) throw new Error('fixture must be valid')

    expect(summarize(parsed.result)).toEqual({ validCount: 3, bestMs: 228, averageMs: 244 })
  })

  it('handles a session without valid attempts', () => {
    const parsed = parseSessionResult({
      schemaVersion: 1,
      attempts: [1, 2, 3, 4, 5].map((index) => ({ index, outcome: 'timeout', reactionMs: null, delayMs: 1000 })),
    })
    if (!parsed.ok) throw new Error('fixture must be valid')

    expect(summarize(parsed.result)).toEqual({ validCount: 0, bestMs: null, averageMs: null })
  })
})
