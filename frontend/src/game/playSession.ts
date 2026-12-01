import type { GameEvent } from './bridge'
import { parseSessionResult, type SessionResult } from './sessionResult'
import { unityHost, type UnityHost } from './unityHost'

// Play-flow state for /play. Like the Unity instance it lives above the route (D19): leaving and
// returning to /play keeps a completed result on screen while Unity is still waiting for
// StartNewSession. M3 only shows the result; saving it is M4.

export type PlayState =
  | { status: 'playing' }
  | { status: 'completed'; result: SessionResult }
  | { status: 'invalid'; error: string }

export function createPlaySessionStore(host: Pick<UnityHost, 'subscribe' | 'sendMessage'>) {
  let state: PlayState = { status: 'playing' }
  let subscribed = false
  const listeners = new Set<() => void>()

  const set = (next: PlayState) => {
    state = next
    listeners.forEach((listener) => listener())
  }

  const handleEvent = (event: GameEvent) => {
    if (event.type !== 'sessionCompleted') return
    const parsed = parseSessionResult(event.payload)
    if (parsed.ok) {
      set({ status: 'completed', result: parsed.result })
    } else {
      console.error('[PlaySession] Invalid sessionCompleted payload', parsed.error, event.payload)
      set({ status: 'invalid', error: parsed.error })
    }
  }

  return {
    getState: (): PlayState => state,

    subscribe(listener: () => void): () => void {
      if (!subscribed) {
        subscribed = true // one host subscription for the page lifetime
        host.subscribe(handleEvent)
      }
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    /** Ask Unity for a new session; returns false while no instance is running. */
    playAgain(): boolean {
      if (!host.sendMessage('StartNewSession')) return false
      set({ status: 'playing' })
      return true
    },
  }
}

export const playSession = createPlaySessionStore(unityHost)
