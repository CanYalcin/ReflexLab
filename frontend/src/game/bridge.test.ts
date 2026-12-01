import { describe, expect, it } from 'vitest'

import { parseGameEvent } from './bridge'

describe('parseGameEvent', () => {
  it('treats an empty payload as no payload', () => {
    expect(parseGameEvent({ type: 'ready', payload: '' })).toEqual({
      ok: true,
      event: { type: 'ready', payload: null },
    })
  })

  it('parses a JSON payload', () => {
    const payload = { schemaVersion: 1, attempts: [] }

    expect(parseGameEvent({ type: 'sessionCompleted', payload: JSON.stringify(payload) })).toEqual({
      ok: true,
      event: { type: 'sessionCompleted', payload },
    })
  })

  it.each([
    ['null detail', null],
    ['non-object detail', 'ready'],
    ['missing type', { payload: '' }],
    ['empty type', { type: '', payload: '' }],
    ['non-string payload', { type: 'ready', payload: { a: 1 } }],
    ['invalid JSON', { type: 'sessionCompleted', payload: '{not json' }],
  ])('rejects %s', (_label, detail) => {
    expect(parseGameEvent(detail).ok).toBe(false)
  })
})
