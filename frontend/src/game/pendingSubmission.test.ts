import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  browserSessionStorage,
  clearPending,
  loadPending,
  savePending,
  STORAGE_KEY,
  type PendingSubmission,
} from './pendingSubmission'

const result = {
  schemaVersion: 1 as const,
  attempts: [1, 2, 3, 4, 5].map((index) => ({
    index,
    outcome: 'timeout' as const,
    reactionMs: null,
    delayMs: 1000,
  })),
}
const submission: PendingSubmission = {
  id: '7f1c2b9e-4a7d-4e38-9b6a-2f3c1d0e5a11',
  result,
  ownerId: null,
  state: 'pending',
}

afterEach(() => {
  window.sessionStorage.clear()
})

describe('pending submission storage', () => {
  it('round-trips through sessionStorage with exactly the approved fields', () => {
    savePending(browserSessionStorage, { ...submission, ownerId: 'owner', state: 'rejected', status: 409 })

    expect(JSON.parse(window.sessionStorage.getItem(STORAGE_KEY)!)).toEqual({
      id: submission.id,
      result,
      ownerId: 'owner',
      state: 'rejected',
      status: 409,
    })
    expect(loadPending(browserSessionStorage)).toEqual({
      ...submission,
      ownerId: 'owner',
      state: 'rejected',
      status: 409,
    })
  })

  it('keeps an unexpected status code (and nothing else) for a rejected submission', () => {
    savePending(browserSessionStorage, { ...submission, state: 'rejected', status: 404 })

    expect(loadPending(browserSessionStorage)).toEqual({ ...submission, state: 'rejected', status: 404 })
  })

  it('stores no status for pending and failed submissions', () => {
    savePending(browserSessionStorage, { ...submission, state: 'failed' })

    expect(Object.keys(JSON.parse(window.sessionStorage.getItem(STORAGE_KEY)!))).toEqual([
      'id',
      'result',
      'ownerId',
      'state',
    ])
  })

  it('clears the record', () => {
    savePending(browserSessionStorage, submission)
    clearPending(browserSessionStorage)

    expect(loadPending(browserSessionStorage)).toBeNull()
  })

  it.each([
    ['not JSON', '{'],
    ['not an object', '42'],
    ['bad id', JSON.stringify({ ...submission, id: 'nope' })],
    ['invalid result', JSON.stringify({ ...submission, result: { schemaVersion: 2 } })],
    ['bad owner', JSON.stringify({ ...submission, ownerId: 7 })],
    ['unknown state', JSON.stringify({ ...submission, state: 'saved' })],
    ['rejected without a status', JSON.stringify({ ...submission, state: 'rejected' })],
    ['rejected with a non-numeric status', JSON.stringify({ ...submission, state: 'rejected', status: '409' })],
    ['rejected with an impossible status', JSON.stringify({ ...submission, state: 'rejected', status: 700 })],
  ])('drops a corrupt record (%s)', (_label, raw) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    window.sessionStorage.setItem(STORAGE_KEY, raw)

    expect(loadPending(browserSessionStorage)).toBeNull()
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('keeps working when sessionStorage is blocked', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })

    expect(() => savePending(browserSessionStorage, submission)).not.toThrow()
  })
})
