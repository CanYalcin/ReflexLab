import { useRef, useState, useSyncExternalStore } from 'react'

import type { GameEvent } from '../game/bridge'
import { UnityGame, type UnityGameHandle } from '../game/UnityGame'
import { unityHost } from '../game/unityHost'

// M1 SPIKE PAGE: shows raw bridge traffic for the integration spike.
// Replaced by the real play flow (validation, saving, results) in M4.
//
// The Unity instance outlives this page, so its traffic is logged by a module-level store that
// subscribes to the host once; page-local state would reset on every visit while Unity keeps its
// state. (M4: the real play-flow state must likewise live above the route.)

type LoggedEvent = GameEvent & { id: number; at: string }
type SpikeState = { events: LoggedEvent[]; sessionDone: boolean }

let state: SpikeState = { events: [], sessionDone: false }
let nextId = 1
let subscribed = false
const listeners = new Set<() => void>()

function update(next: SpikeState) {
  state = next
  listeners.forEach((listener) => listener())
}

function subscribeSpikeLog(listener: () => void) {
  if (!subscribed) {
    subscribed = true
    unityHost.subscribe((event) => {
      const logged = { ...event, id: nextId++, at: new Date().toISOString().slice(11, 23) }
      update({
        events: [logged, ...state.events].slice(0, 50),
        sessionDone: event.type === 'sessionCompleted' ? true : state.sessionDone,
      })
    })
  }
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const getSpikeState = () => state
const ignoreEvent = () => {}

export function PlayPage() {
  const gameRef = useRef<UnityGameHandle>(null)
  const { events, sessionDone } = useSyncExternalStore(subscribeSpikeLog, getSpikeState)
  const [keyboardCheck, setKeyboardCheck] = useState('')

  const playAgain = () => {
    if (gameRef.current?.sendMessage('StartNewSession')) update({ ...state, sessionDone: false })
  }

  return (
    <section className="play-spike">
      <h1>Play</h1>
      <p className="spike-note">
        Integration spike: Unity emits bridge events; nothing is saved yet.
      </p>

      <UnityGame ref={gameRef} onEvent={ignoreEvent} />

      <div className="spike-controls">
        <button type="button" onClick={playAgain} disabled={!sessionDone}>
          Play again
        </button>
        <label>
          Keyboard check (outside the game){' '}
          <input
            data-testid="keyboard-check"
            value={keyboardCheck}
            onChange={(event) => setKeyboardCheck(event.target.value)}
          />
        </label>
      </div>

      <h2>Bridge events</h2>
      <ol className="event-log" data-testid="event-log" reversed>
        {events.map((event) => (
          <li key={event.id} data-event-type={event.type}>
            <code>
              {event.at} {event.type}
              {event.payload !== null && ` ${JSON.stringify(event.payload)}`}
            </code>
          </li>
        ))}
      </ol>
    </section>
  )
}
