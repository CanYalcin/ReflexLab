import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { User } from '../api/auth'
import type { SessionSubmission, SubmitOutcome } from '../api/sessions'
import type { AuthState } from '../auth/authStore'
import type { GameEvent } from './bridge'
import { STORAGE_KEY, type KeyValueStorage } from './pendingSubmission'
import { createPlaySessionStore, START_NEW_SESSION } from './playSession'

const ID = '7f1c2b9e-4a7d-4e38-9b6a-2f3c1d0e5a11'
const ADA: User = { id: '11111111-1111-4111-8111-111111111111', email: 'ada@example.com', createdAt: '' }
const GRACE: User = { id: '22222222-2222-4222-8222-222222222222', email: 'grace@example.com', createdAt: '' }

const validPayload = {
  schemaVersion: 1,
  attempts: [1, 2, 3, 4, 5].map((index) => ({ index, outcome: 'valid', reactionMs: 200 + index, delayMs: 1500 })),
}
const completed: GameEvent = { type: 'sessionCompleted', payload: validPayload }

const authenticated = (user: User): AuthState => ({ status: 'authenticated', user })
const ANONYMOUS: AuthState = { status: 'anonymous' }

function fakeHost(running = true) {
  let listener: ((event: GameEvent) => void) | null = null
  return {
    subscribe: vi.fn((l: (event: GameEvent) => void) => {
      listener = l
      return () => {}
    }),
    sendMessage: vi.fn(() => running),
    emit: (event: GameEvent) => listener?.(event),
  }
}

function fakeAuth(initial: AuthState) {
  let state = initial
  const listeners = new Set<() => void>()
  const auth = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set(next: AuthState) {
      state = next
      listeners.forEach((listener) => listener())
    },
    markAnonymous: vi.fn(() => {
      if (state.status === 'authenticated') auth.set(ANONYMOUS)
    }),
    load: vi.fn(async () => {}),
  }
  return auth
}

function memoryStorage(initial: Record<string, unknown> | null = null) {
  const map = new Map<string, string>()
  if (initial) map.set(STORAGE_KEY, JSON.stringify(initial))
  const storage: KeyValueStorage & { record: () => unknown } = {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => void map.set(key, value),
    remove: (key) => void map.delete(key),
    record: () => {
      const raw = map.get(STORAGE_KEY)
      return raw === undefined ? null : JSON.parse(raw)
    },
  }
  return storage
}

type Submit = (submission: SessionSubmission) => Promise<SubmitOutcome>

function setup({
  auth: initialAuth = authenticated(ADA),
  submit = async () => ({ kind: 'saved' }),
  stored = null,
  running = true,
}: {
  auth?: AuthState
  submit?: Submit
  stored?: Record<string, unknown> | null
  running?: boolean
} = {}) {
  const host = fakeHost(running)
  const auth = fakeAuth(initialAuth)
  const storage = memoryStorage(stored)
  const submitMock = vi.fn(submit)
  const store = createPlaySessionStore({ host, auth, submit: submitMock, storage, newId: () => ID })
  store.start()
  return { host, auth, storage, submit: submitMock, store }
}

/** Run pending promise callbacks (and timers due now) under fake timers. */
const flush = () => vi.advanceTimersByTimeAsync(0)
const saveKind = (store: ReturnType<typeof setup>['store']) => {
  const state = store.getState()
  return state.status === 'completed' ? state.save : null
}
const outcome = (value: SubmitOutcome): Submit => async () => value

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('results from Unity', () => {
  it('ignores events other than sessionCompleted', () => {
    const { host, store, submit } = setup()

    host.emit({ type: 'ready', payload: null })

    expect(store.getState()).toEqual({ status: 'playing' })
    expect(submit).not.toHaveBeenCalled()
  })

  it('reports an invalid payload and neither stores nor submits it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { host, store, storage, submit } = setup()

    host.emit({ type: 'sessionCompleted', payload: { schemaVersion: 1, attempts: [] } })
    await flush()

    expect(store.getState()).toEqual({ status: 'invalid', error: 'expected exactly 5 attempts' })
    expect(storage.record()).toBeNull()
    expect(submit).not.toHaveBeenCalled()
  })

  it('subscribes to the host once however many components listen', () => {
    const { host, store } = setup()

    const unsubscribe = store.subscribe(() => {})
    unsubscribe()
    store.subscribe(() => {})

    expect(host.subscribe).toHaveBeenCalledTimes(1)
  })
})

describe('authenticated player', () => {
  it('stores the pending submission before sending it, then removes it once saved', async () => {
    const { host, store, storage, submit } = setup({
      submit: async () => {
        // The browser record exists, bound to the player, before the request goes out.
        expect(storage.record()).toEqual({ id: ID, result: validPayload, ownerId: ADA.id, state: 'pending' })
        return { kind: 'saved' }
      },
    })

    host.emit(completed)
    expect(saveKind(store)).toEqual({ kind: 'saving' })
    await flush()

    expect(submit).toHaveBeenCalledExactlyOnceWith({ id: ID, ...validPayload })
    expect(saveKind(store)).toEqual({ kind: 'saved' })
    expect(storage.record()).toBeNull() // the browser record only: the session is in PostgreSQL
  })

  it('retries network errors, timeouts and 5xx after 1, 2 and 4 seconds with the same body, then fails', async () => {
    const { host, store, storage, submit } = setup({ submit: outcome({ kind: 'retryable' }) })

    host.emit(completed)
    await flush()
    expect(submit).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(999)
    expect(submit).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(submit).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2000)
    expect(submit).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(4000)
    expect(submit).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(submit).toHaveBeenCalledTimes(4)
    expect(new Set(submit.mock.calls.map(([body]) => JSON.stringify(body)))).toEqual(
      new Set([JSON.stringify({ id: ID, ...validPayload })]),
    )
    expect(saveKind(store)).toEqual({ kind: 'failed' })
    expect(storage.record()).toMatchObject({ id: ID, ownerId: ADA.id, state: 'failed' })
  })

  it('counts a retry that gets 200 after a lost response as saved', async () => {
    const answers: SubmitOutcome[] = [{ kind: 'retryable' }, { kind: 'saved' }]
    const { host, store, storage } = setup({ submit: async () => answers.shift()! })

    host.emit(completed)
    await flush()
    await vi.advanceTimersByTimeAsync(1000)

    expect(saveKind(store)).toEqual({ kind: 'saved' })
    expect(storage.record()).toBeNull()
  })

  it('manual Retry after exhausted retries runs the same schedule with the same UUID', async () => {
    const { host, store, submit } = setup({ submit: outcome({ kind: 'retryable' }) })
    host.emit(completed)
    await vi.advanceTimersByTimeAsync(10_000)
    submit.mockImplementation(outcome({ kind: 'saved' }))

    store.retry()
    await flush()

    expect(submit).toHaveBeenCalledTimes(5)
    expect(submit).toHaveBeenLastCalledWith({ id: ID, ...validPayload })
    expect(saveKind(store)).toEqual({ kind: 'saved' })
  })

  it.each([409, 422, 403] as const)('treats %i as terminal and persists it', async (status) => {
    const { host, store, storage, submit } = setup({ submit: outcome({ kind: 'rejected', status }) })

    host.emit(completed)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(submit).toHaveBeenCalledTimes(1)
    expect(saveKind(store)).toEqual({ kind: 'rejected', status })
    expect(storage.record()).toMatchObject({ id: ID, state: 'rejected', status })
  })

  it('allows a manual retry after 403 but not after 409 or 422', async () => {
    const forbidden = setup({ submit: outcome({ kind: 'rejected', status: 403 }) })
    forbidden.host.emit(completed)
    await flush()
    forbidden.submit.mockImplementation(outcome({ kind: 'saved' }))
    forbidden.store.retry()
    await flush()
    expect(saveKind(forbidden.store)).toEqual({ kind: 'saved' })

    const conflict = setup({ submit: outcome({ kind: 'rejected', status: 409 }) })
    conflict.host.emit(completed)
    await flush()
    conflict.store.retry()
    await flush()
    expect(conflict.submit).toHaveBeenCalledTimes(1)
  })

  it('sends one request at a time', async () => {
    const pending = deferred<SubmitOutcome>()
    const { host, auth, store, submit } = setup({ submit: () => pending.promise })

    host.emit(completed)
    auth.set(authenticated(ADA)) // an auth notification while the request is in flight
    store.retry()
    await flush()
    expect(submit).toHaveBeenCalledTimes(1)

    pending.resolve({ kind: 'saved' })
    await flush()
    expect(saveKind(store)).toEqual({ kind: 'saved' })
  })

  it('on 401 waits for the owner to log in again, then resubmits the same UUID', async () => {
    const answers: SubmitOutcome[] = [{ kind: 'unauthorized' }, { kind: 'saved' }]
    const { host, auth, store, storage, submit } = setup({ submit: async () => answers.shift()! })

    host.emit(completed)
    await flush()
    expect(auth.markAnonymous).toHaveBeenCalledOnce()
    expect(saveKind(store)).toEqual({ kind: 'loginRequired', owned: true })
    expect(storage.record()).toMatchObject({ ownerId: ADA.id, state: 'pending' })

    auth.set(authenticated(ADA))
    await flush()

    expect(submit).toHaveBeenCalledTimes(2)
    expect(submit).toHaveBeenLastCalledWith({ id: ID, ...validPayload })
    expect(saveKind(store)).toEqual({ kind: 'saved' })
  })
})

describe('guest player', () => {
  it('keeps the result unbound and sends nothing while anonymous', async () => {
    const { host, store, storage, submit } = setup({ auth: ANONYMOUS })

    host.emit(completed)
    await vi.advanceTimersByTimeAsync(10_000)

    expect(submit).not.toHaveBeenCalled()
    expect(saveKind(store)).toEqual({ kind: 'loginRequired', owned: false })
    expect(storage.record()).toEqual({ id: ID, result: validPayload, ownerId: null, state: 'pending' })
  })

  it('binds the result to the user who logs in before the first request', async () => {
    const { host, auth, store, storage, submit } = setup({
      auth: ANONYMOUS,
      submit: async () => {
        expect(storage.record()).toMatchObject({ ownerId: GRACE.id })
        return { kind: 'saved' }
      },
    })
    host.emit(completed)

    auth.set(authenticated(GRACE))
    await flush()

    expect(submit).toHaveBeenCalledExactlyOnceWith({ id: ID, ...validPayload })
    expect(saveKind(store)).toEqual({ kind: 'saved' })
  })
})

describe('auth not resolved', () => {
  it('waits while unknown, then binds and submits once authenticated', async () => {
    const { host, auth, store, submit } = setup({ auth: { status: 'unknown' } })

    host.emit(completed)
    await flush()
    expect(submit).not.toHaveBeenCalled()
    expect(saveKind(store)).toEqual({ kind: 'checkingLogin' })

    auth.set(authenticated(ADA))
    await flush()
    expect(submit).toHaveBeenCalledOnce()
  })

  it('never treats unavailable as anonymous and offers a retry of the auth check', async () => {
    const { host, auth, store, submit } = setup({ auth: { status: 'unavailable' } })

    host.emit(completed)
    await flush()
    expect(submit).not.toHaveBeenCalled()
    expect(saveKind(store)).toEqual({ kind: 'serverUnavailable' })

    store.retry()
    expect(auth.load).toHaveBeenCalledOnce()
  })
})

describe('logout and account changes', () => {
  it('clears a saved summary from the screen only and lets the next person play', async () => {
    const { host, auth, store, storage, submit } = setup()
    host.emit(completed)
    await flush()
    host.sendMessage.mockClear()

    auth.set(ANONYMOUS)

    expect(store.getState()).toEqual({ status: 'playing' })
    expect(host.sendMessage).toHaveBeenCalledExactlyOnceWith(START_NEW_SESSION)
    expect(submit).toHaveBeenCalledOnce() // no other request: nothing is deleted anywhere
    expect(storage.record()).toBeNull()
  })

  it('keeps an unsaved submission bound to its owner across logout', async () => {
    const { host, auth, store, storage } = setup({ submit: outcome({ kind: 'retryable' }) })
    host.emit(completed)
    await vi.advanceTimersByTimeAsync(10_000)

    auth.set(ANONYMOUS)

    expect(saveKind(store)).toEqual({ kind: 'failed' })
    expect(storage.record()).toMatchObject({ ownerId: ADA.id, state: 'failed' })
  })

  it('never submits another account’s pending submission', async () => {
    const { host, auth, store, submit } = setup({ submit: outcome({ kind: 'unauthorized' }) })
    host.emit(completed)
    await flush()
    submit.mockClear()

    auth.set(authenticated(GRACE))
    await vi.advanceTimersByTimeAsync(10_000)

    expect(submit).not.toHaveBeenCalled()
    expect(saveKind(store)).toEqual({ kind: 'otherAccount' })
  })

  it('stops retrying when the owner logs out between retries', async () => {
    const { host, auth, store, submit } = setup({ submit: outcome({ kind: 'retryable' }) })
    host.emit(completed)
    await flush()

    auth.set(ANONYMOUS)
    await vi.advanceTimersByTimeAsync(10_000)

    expect(submit).toHaveBeenCalledTimes(1)
    expect(saveKind(store)).toEqual({ kind: 'loginRequired', owned: true })
  })

  it('clears the summary when a save completes after the owner logged out', async () => {
    const pending = deferred<SubmitOutcome>()
    const { host, auth, store, storage } = setup({ submit: () => pending.promise })
    host.emit(completed)
    auth.set(ANONYMOUS)

    pending.resolve({ kind: 'saved' })
    await flush()

    expect(store.getState()).toEqual({ status: 'playing' })
    expect(storage.record()).toBeNull()
  })
})

describe('resolving a result', () => {
  it('discard removes only the local data and starts a new game', async () => {
    const { host, store, storage, submit } = setup({ auth: ANONYMOUS })
    host.emit(completed)

    expect(store.discardAndPlayAgain()).toBe(true)

    expect(storage.record()).toBeNull()
    expect(host.sendMessage).toHaveBeenCalledWith(START_NEW_SESSION)
    expect(submit).not.toHaveBeenCalled()
    expect(store.getState()).toEqual({ status: 'playing' })
  })

  it('refuses "Play again" while unsaved and "Discard" while saving', async () => {
    const pending = deferred<SubmitOutcome>()
    const { host, store } = setup({ submit: () => pending.promise })
    host.emit(completed)

    expect(store.playAgain()).toBe(false)
    expect(store.discardAndPlayAgain()).toBe(false)
    pending.resolve({ kind: 'saved' })
    await flush()
    expect(store.playAgain()).toBe(true)
  })

  it('never silently replaces an unresolved result', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { host, store, storage } = setup({ auth: ANONYMOUS })
    host.emit(completed)

    host.emit({ ...completed, payload: { ...validPayload, attempts: [...validPayload.attempts].reverse() } })

    expect(storage.record()).toMatchObject({ id: ID, result: validPayload })
    expect(store.getState()).toMatchObject({ status: 'completed', result: validPayload })
  })

  it('keeps the result when no Unity instance is running', async () => {
    const { host, store } = setup({ running: false })
    host.emit(completed)
    await flush()

    expect(store.playAgain()).toBe(false)
    expect(store.getState().status).toBe('completed')
  })
})

describe('after a page reload', () => {
  const stored = (changes: Record<string, unknown> = {}) => ({
    id: ID,
    result: validPayload,
    ownerId: ADA.id,
    state: 'pending',
    ...changes,
  })

  it('resubmits a pending submission with the same UUID and keeps the game hidden', async () => {
    const { store, submit } = setup({ stored: stored() })
    expect(store.getState()).toMatchObject({ status: 'completed', restored: true })
    await flush()

    expect(submit).toHaveBeenCalledExactlyOnceWith({ id: ID, ...validPayload })
    expect(store.getState()).toMatchObject({ restored: true, save: { kind: 'saved' } })
  })

  it('clears a restored result without messaging Unity (no instance exists yet)', async () => {
    const { host, store } = setup({ stored: stored() })
    await flush()

    expect(store.playAgain()).toBe(true)

    expect(host.sendMessage).not.toHaveBeenCalled()
    expect(store.getState()).toEqual({ status: 'playing' })
  })

  it('shows a failed submission with Retry instead of sending it', async () => {
    const { store, submit } = setup({ stored: stored({ state: 'failed' }) })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(submit).not.toHaveBeenCalled()
    expect(saveKind(store)).toEqual({ kind: 'failed' })

    store.retry()
    await flush()
    expect(submit).toHaveBeenCalledOnce()
  })

  it('shows a rejected submission without sending it', async () => {
    const { store, submit } = setup({ stored: stored({ state: 'rejected', status: 422 }) })
    await vi.advanceTimersByTimeAsync(10_000)

    expect(submit).not.toHaveBeenCalled()
    expect(saveKind(store)).toEqual({ kind: 'rejected', status: 422 })
  })

  it('does not send a restored submission bound to another account', async () => {
    const { store, submit } = setup({ auth: authenticated(GRACE), stored: stored() })
    await vi.advanceTimersByTimeAsync(10_000)

    expect(submit).not.toHaveBeenCalled()
    expect(saveKind(store)).toEqual({ kind: 'otherAccount' })
  })
})

describe('unexpected HTTP statuses', () => {
  it('neither treats them like 5xx nor retries them automatically', async () => {
    const { host, store, storage, submit } = setup({ submit: outcome({ kind: 'rejected', status: 404 }) })

    host.emit(completed)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(submit).toHaveBeenCalledOnce()
    expect(saveKind(store)).toEqual({ kind: 'rejected', status: 404 })
    expect(storage.record()).toEqual({ id: ID, result: validPayload, ownerId: ADA.id, state: 'rejected', status: 404 })
  })

  it('offers a manual retry with the same UUID', async () => {
    const { host, store, submit } = setup({ submit: outcome({ kind: 'rejected', status: 404 }) })
    host.emit(completed)
    await flush()
    submit.mockImplementation(outcome({ kind: 'saved' }))

    store.retry()
    await flush()

    expect(submit).toHaveBeenCalledTimes(2)
    expect(submit).toHaveBeenLastCalledWith({ id: ID, ...validPayload })
    expect(saveKind(store)).toEqual({ kind: 'saved' })
  })

  it('restores the error after a reload without sending a request', async () => {
    const { store, submit } = setup({
      stored: { id: ID, result: validPayload, ownerId: ADA.id, state: 'rejected', status: 404 },
    })
    await vi.advanceTimersByTimeAsync(10_000)

    expect(submit).not.toHaveBeenCalled()
    expect(saveKind(store)).toEqual({ kind: 'rejected', status: 404 })
  })
})

describe('logout: saved result versus unresolved pending submission', () => {
  const startNewSessionCalls = (host: ReturnType<typeof fakeHost>) =>
    host.sendMessage.mock.calls.filter((call: unknown[]) => call[0] === START_NEW_SESSION).length

  it.each<[string, SubmitOutcome]>([
    ['failed (retries exhausted)', { kind: 'retryable' }],
    ['rejected 422', { kind: 'rejected', status: 422 }],
    ['rejected with an unexpected status', { kind: 'rejected', status: 404 }],
  ])('keeps a %s submission exactly as it was and does not reset Unity', async (_label, answer) => {
    const { host, auth, store, storage } = setup({ submit: outcome(answer) })
    host.emit(completed)
    await vi.advanceTimersByTimeAsync(10_000)
    const recordBefore = storage.record()
    const saveBefore = saveKind(store)
    host.sendMessage.mockClear()

    auth.set(ANONYMOUS)

    expect(storage.record()).toEqual(recordBefore) // UUID, payload, owner and state untouched
    expect(saveKind(store)).toEqual(saveBefore)
    expect(startNewSessionCalls(host)).toBe(0) // Unity stays in Completed: no new game possible
  })

  it('keeps a pending submission that is waiting for its owner and does not reset Unity', async () => {
    const { host, auth, store, storage } = setup({ submit: outcome({ kind: 'unauthorized' }) })
    host.emit(completed)
    await flush() // 401: now anonymous, the submission waits bound to Ada
    auth.set(authenticated(ADA))
    auth.set(ANONYMOUS) // e.g. logged in again, then out, before it could be resent
    host.sendMessage.mockClear()

    auth.set(ANONYMOUS)

    expect(storage.record()).toEqual({ id: ID, result: validPayload, ownerId: ADA.id, state: 'pending' })
    expect(store.getState()).toMatchObject({ status: 'completed', result: validPayload })
    expect(startNewSessionCalls(host)).toBe(0)
  })

  it('keeps the submission when logout happens while its request is in flight and fails', async () => {
    const pending = deferred<SubmitOutcome>()
    const { host, auth, store, storage } = setup({ submit: () => pending.promise })
    host.emit(completed)
    auth.set(ANONYMOUS)

    pending.resolve({ kind: 'retryable' })
    await vi.advanceTimersByTimeAsync(10_000)

    expect(storage.record()).toEqual({ id: ID, result: validPayload, ownerId: ADA.id, state: 'pending' })
    expect(saveKind(store)).toEqual({ kind: 'loginRequired', owned: true })
    expect(startNewSessionCalls(host)).toBe(0)
  })

  it('ignores a new result after logout while a submission is unresolved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { host, auth, storage } = setup({ submit: outcome({ kind: 'retryable' }) })
    host.emit(completed)
    await vi.advanceTimersByTimeAsync(10_000)
    auth.set(ANONYMOUS)

    host.emit({ ...completed, payload: { ...validPayload, attempts: [...validPayload.attempts].reverse() } })

    expect(storage.record()).toMatchObject({ id: ID, ownerId: ADA.id, state: 'failed' })
  })

  it('resets Unity exactly once when a saved summary is cleared', async () => {
    const { host, auth } = setup()
    host.emit(completed)
    await flush()
    host.sendMessage.mockClear()

    auth.set(ANONYMOUS)
    auth.set(ANONYMOUS)

    expect(startNewSessionCalls(host)).toBe(1)
  })
})
