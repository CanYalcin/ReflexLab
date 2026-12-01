import { describe, expect, it, vi } from 'vitest'

import type { GameEvent } from './bridge'
import { createPlaySessionStore } from './playSession'

const validPayload = {
  schemaVersion: 1,
  attempts: [1, 2, 3, 4, 5].map((index) => ({ index, outcome: 'valid', reactionMs: 200 + index, delayMs: 1500 })),
}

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

describe('play session store', () => {
  it('stores a valid sessionCompleted result and ignores other events', () => {
    const host = fakeHost()
    const store = createPlaySessionStore(host)
    store.subscribe(() => {})

    host.emit({ type: 'ready', payload: null })
    expect(store.getState()).toEqual({ status: 'playing' })

    host.emit({ type: 'sessionCompleted', payload: validPayload })
    const state = store.getState()
    expect(state.status).toBe('completed')
    expect(state.status === 'completed' && state.result.attempts).toHaveLength(5)
  })

  it('reports an invalid payload instead of using it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const host = fakeHost()
    const store = createPlaySessionStore(host)
    store.subscribe(() => {})

    host.emit({ type: 'sessionCompleted', payload: { schemaVersion: 1, attempts: [] } })

    expect(store.getState()).toEqual({ status: 'invalid', error: 'expected exactly 5 attempts' })
  })

  it('subscribes to the host once however many components listen', () => {
    const host = fakeHost()
    const store = createPlaySessionStore(host)

    const unsubscribe = store.subscribe(() => {})
    unsubscribe()
    store.subscribe(() => {})

    expect(host.subscribe).toHaveBeenCalledTimes(1)
  })

  it('play again sends StartNewSession and clears the result', () => {
    const host = fakeHost()
    const store = createPlaySessionStore(host)
    store.subscribe(() => {})
    host.emit({ type: 'sessionCompleted', payload: validPayload })

    expect(store.playAgain()).toBe(true)

    expect(host.sendMessage).toHaveBeenCalledWith('StartNewSession')
    expect(store.getState()).toEqual({ status: 'playing' })
  })

  it('keeps the result when no Unity instance is running', () => {
    const host = fakeHost(false)
    const store = createPlaySessionStore(host)
    store.subscribe(() => {})
    host.emit({ type: 'sessionCompleted', payload: validPayload })

    expect(store.playAgain()).toBe(false)
    expect(store.getState().status).toBe('completed')
  })
})
