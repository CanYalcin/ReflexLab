import { canRetryManually, submitSession, type SessionSubmission, type SubmitOutcome } from '../api/sessions'
import { authStore, type AuthStore } from '../auth/authStore'
import type { GameEvent } from './bridge'
import {
  browserSessionStorage,
  clearPending,
  loadPending,
  savePending,
  type KeyValueStorage,
  type StoredState,
} from './pendingSubmission'
import { parseSessionResult, type SessionResult } from './sessionResult'
import { unityHost, type UnityHost } from './unityHost'

// Play flow above the route (D19, D22; docs/api-contract.md §6.3).
//
// - PostgreSQL is the permanent store of saved sessions. sessionStorage holds only the one
//   pending (unconfirmed) submission, removed as soon as the server confirms it; the summary of
//   a saved result lives in memory only.
// - An authenticated player's result is submitted automatically. A guest's waits for login and
//   is bound to that user before its first request. Nothing is sent while auth is unknown or
//   unavailable, and a submission bound to one account is never sent under another.
// - Retries reuse the same UUID and payload: 3 automatic retries (1/2/4 s) for network errors,
//   timeouts and 5xx, then a manual Retry. Any other status is never retried automatically:
//   409/422 are terminal, 403 and unexpected statuses offer a manual Retry.
// - A result is never silently replaced: a new game starts only through "Play again" (saved) or
//   "Discard and play again" (unsaved). After a reload, the play page does not mount the game
//   while a restored submission is unresolved (`restored`).

export const START_NEW_SESSION = 'StartNewSession'
export const RETRY_DELAYS_MS: readonly number[] = [1000, 2000, 4000]

/** What the play page shows about persistence. */
export type SaveStatus =
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'checkingLogin' }
  | { kind: 'serverUnavailable' }
  /** `owned`: bound to an account already (after a 401 or a logout), not a guest result. */
  | { kind: 'loginRequired'; owned: boolean }
  | { kind: 'otherAccount' }
  | { kind: 'failed' }
  | { kind: 'rejected'; status: number }

export type PlayState =
  | { status: 'playing' }
  | { status: 'invalid'; error: string }
  /** `id` is the session's client UUID (its id in PostgreSQL once saved). */
  | { status: 'completed'; id: string; result: SessionResult; save: SaveStatus; restored: boolean }

type Phase = StoredState | { state: 'saved' }

type Entry = {
  id: string
  result: SessionResult
  ownerId: string | null
  /** Restored from sessionStorage after a reload: no Unity instance exists yet. */
  restored: boolean
  phase: Phase
}

export type PlaySessionDeps = {
  host: Pick<UnityHost, 'subscribe' | 'sendMessage'>
  auth: Pick<AuthStore, 'getState' | 'subscribe' | 'markAnonymous' | 'load'>
  submit?: (submission: SessionSubmission) => Promise<SubmitOutcome>
  storage?: KeyValueStorage
  newId?: () => string
  retryDelaysMs?: readonly number[]
  sleep?: (ms: number) => Promise<void>
}

export function createPlaySessionStore(deps: PlaySessionDeps) {
  const { host, auth } = deps
  const submit = deps.submit ?? submitSession
  const storage = deps.storage ?? browserSessionStorage
  const newId = deps.newId ?? (() => crypto.randomUUID())
  const retryDelays = deps.retryDelaysMs ?? RETRY_DELAYS_MS
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))

  let entry: Entry | null = null
  let invalidError: string | null = null
  let cycle: object | null = null // token of the running submission round; null when idle
  let started = false
  let snapshot: PlayState = { status: 'playing' }
  const listeners = new Set<() => void>()

  function computeSave(current: Entry): SaveStatus {
    const { phase } = current
    if (phase.state === 'saved') return { kind: 'saved' }
    if (cycle) return { kind: 'saving' }
    if (phase.state === 'failed') return { kind: 'failed' }
    if (phase.state === 'rejected') return { kind: 'rejected', status: phase.status }
    const state = auth.getState()
    switch (state.status) {
      case 'unknown':
        return { kind: 'checkingLogin' }
      case 'unavailable':
        return { kind: 'serverUnavailable' }
      case 'anonymous':
        return { kind: 'loginRequired', owned: current.ownerId !== null }
      case 'authenticated':
        return current.ownerId !== null && current.ownerId !== state.user.id
          ? { kind: 'otherAccount' }
          : { kind: 'saving' } // a round is about to start
    }
  }

  function publish() {
    snapshot = entry
      ? {
          status: 'completed',
          id: entry.id,
          result: entry.result,
          save: computeSave(entry),
          restored: entry.restored,
        }
      : invalidError !== null
        ? { status: 'invalid', error: invalidError }
        : { status: 'playing' }
    listeners.forEach((listener) => listener())
  }

  /** Mirror the unconfirmed submission to sessionStorage. A saved result is never stored. */
  function persist() {
    if (!entry || entry.phase.state === 'saved') return
    savePending(storage, { id: entry.id, result: entry.result, ownerId: entry.ownerId, ...entry.phase })
  }

  function setPhase(phase: Phase) {
    if (!entry) return
    entry = { ...entry, phase }
    persist()
    publish()
  }

  function ownerIsAuthenticated(current: Entry): boolean {
    const state = auth.getState()
    return state.status === 'authenticated' && state.user.id === current.ownerId
  }

  /** Start a submission round if the pending submission may be sent now. */
  function maybeSubmit() {
    if (!entry || entry.phase.state !== 'pending' || cycle) return
    const state = auth.getState()
    if (state.status !== 'authenticated') return // never while unknown, unavailable or anonymous
    if (entry.ownerId === null) {
      entry = { ...entry, ownerId: state.user.id } // bind before the first request
      persist()
    } else if (entry.ownerId !== state.user.id) {
      return // bound to another account: never sent here
    }
    void runCycle(entry.id)
  }

  async function runCycle(id: string) {
    const token = {}
    cycle = token
    publish()
    const active = () => cycle === token
    const stop = () => {
      if (active()) cycle = null
    }

    for (let attempt = 0; ; attempt++) {
      const current = entry
      if (!active()) return
      if (!current || current.id !== id || current.phase.state !== 'pending' || !ownerIsAuthenticated(current)) {
        stop() // logged out or switched account between retries: wait as a pending submission
        publish()
        return
      }

      let outcome: SubmitOutcome
      try {
        outcome = await submit({ id, ...current.result })
      } catch {
        outcome = { kind: 'retryable' }
      }
      if (!active()) return

      switch (outcome.kind) {
        case 'saved':
          stop()
          finishSaved()
          return
        case 'unauthorized':
          stop()
          publish()
          auth.markAnonymous() // the pending submission waits for its owner to log in again
          return
        case 'rejected':
          stop()
          setPhase({ state: 'rejected', status: outcome.status })
          return
        case 'retryable':
          if (attempt >= retryDelays.length) {
            stop()
            setPhase({ state: 'failed' })
            return
          }
          await sleep(retryDelays[attempt])
      }
    }
  }

  function finishSaved() {
    if (!entry) return
    clearPending(storage) // the browser record only; the session is now in PostgreSQL
    entry = { ...entry, phase: { state: 'saved' } }
    if (!ownerIsAuthenticated(entry)) {
      clearForNextPlayer() // the owner logged out while the request was in flight
      return
    }
    publish()
  }

  /** Logout: remove a saved summary from the screen (privacy in a shared tab). UI only. */
  function clearForNextPlayer() {
    entry = null
    invalidError = null
    host.sendMessage(START_NEW_SESSION) // Unity waits in Completed; let the next person play
    publish()
  }

  function handleAuthChange() {
    const state = auth.getState()
    const switchedAway =
      state.status === 'anonymous' || (state.status === 'authenticated' && state.user.id !== entry?.ownerId)
    if (entry?.phase.state === 'saved' && switchedAway) {
      clearForNextPlayer()
      return
    }
    maybeSubmit()
    publish()
  }

  function handleEvent(event: GameEvent) {
    if (event.type !== 'sessionCompleted') return
    if (entry && entry.phase.state !== 'saved') {
      // Unity cannot complete a session before StartNewSession, so this should never happen.
      console.error('[PlaySession] Ignored a new result while the current one is unresolved')
      return
    }
    const parsed = parseSessionResult(event.payload)
    if (!parsed.ok) {
      console.error('[PlaySession] Invalid sessionCompleted payload', parsed.error, event.payload)
      entry = null
      invalidError = parsed.error
      publish()
      return
    }
    const state = auth.getState()
    entry = {
      id: newId(),
      result: parsed.result,
      ownerId: state.status === 'authenticated' ? state.user.id : null,
      restored: false,
      phase: { state: 'pending' },
    }
    invalidError = null
    persist() // before any request
    maybeSubmit()
    publish()
  }

  /** Clear the current result and let a new game start. */
  function resolve(beforeClear?: () => void): boolean {
    const restored = entry?.restored ?? false
    // A restored result has no Unity instance yet: clearing it mounts the game, which starts in
    // Idle. Otherwise Unity waits in Completed for StartNewSession; keep the result if it cannot
    // be sent (no instance running).
    if (!restored && !host.sendMessage(START_NEW_SESSION)) return false
    beforeClear?.()
    entry = null
    invalidError = null
    publish()
    return true
  }

  function start() {
    if (started) return
    started = true // one host and auth subscription for the page lifetime
    host.subscribe(handleEvent)
    auth.subscribe(handleAuthChange)
    const stored = loadPending(storage)
    if (stored) {
      const { id, result, ownerId, ...phase } = stored
      entry = { id, result, ownerId, restored: true, phase }
    }
    maybeSubmit()
    publish()
  }

  return {
    getState: (): PlayState => snapshot,

    subscribe(listener: () => void): () => void {
      start()
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    /** Subscribe to the game and auth, and restore a pending submission. Idempotent. */
    start,

    /** After a saved result (or an invalid one): start a new game. */
    playAgain(): boolean {
      if (entry && entry.phase.state !== 'saved') return false
      return resolve()
    },

    /** Drop the unsaved result locally (never a request, never a database change), then play. */
    discardAndPlayAgain(): boolean {
      if (!entry || entry.phase.state === 'saved' || cycle) return false
      return resolve(() => clearPending(storage))
    },

    /** Manual retry: after exhausted retries, a 403 or an unexpected status; and of the auth check. */
    retry(): void {
      if (entry && !cycle) {
        const { phase } = entry
        if (phase.state === 'failed' || (phase.state === 'rejected' && canRetryManually(phase.status))) {
          setPhase({ state: 'pending' })
        }
      }
      if (auth.getState().status === 'unavailable') void auth.load()
      maybeSubmit()
      publish()
    },
  }
}

export type PlaySessionStore = ReturnType<typeof createPlaySessionStore>

/** The page-lifetime play store used by the app. main.tsx calls start() before the first render. */
export const playSession = createPlaySessionStore({ host: unityHost, auth: authStore })
