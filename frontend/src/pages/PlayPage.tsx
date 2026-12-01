import { useSyncExternalStore } from 'react'

import { playSession } from '../game/playSession'
import { summarize, type Attempt, type SessionResult } from '../game/sessionResult'
import { UnityGame } from '../game/UnityGame'

const OUTCOME_LABELS: Record<Attempt['outcome'], string> = {
  valid: 'Valid',
  false_start: 'Too early',
  timeout: 'Too slow',
}

const ignoreEvent = () => {}

export function PlayPage() {
  const state = useSyncExternalStore(playSession.subscribe, playSession.getState)

  return (
    <section className="play">
      <h1>Play</h1>

      <UnityGame onEvent={ignoreEvent} />

      {state.status === 'completed' && <SessionResultView result={state.result} />}
      {state.status === 'invalid' && (
        <p role="alert" className="play-error">
          The game sent an invalid result ({state.error}). It was not used.
        </p>
      )}
      {state.status !== 'playing' && (
        <button type="button" className="play-again" onClick={() => playSession.playAgain()}>
          Play again
        </button>
      )}
    </section>
  )
}

function SessionResultView({ result }: { result: SessionResult }) {
  const summary = summarize(result)
  return (
    <div className="session-result" data-testid="session-result">
      <h2>Session result</h2>
      <p className="session-summary">
        {summary.validCount === 0
          ? 'No valid reactions this time.'
          : `Average ${summary.averageMs} ms · Best ${summary.bestMs} ms · ${summary.validCount}/${result.attempts.length} valid`}
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Outcome</th>
            <th scope="col">Reaction</th>
            <th scope="col">Delay</th>
          </tr>
        </thead>
        <tbody>
          {result.attempts.map((attempt) => (
            <tr key={attempt.index} data-outcome={attempt.outcome}>
              <td>{attempt.index}</td>
              <td>{OUTCOME_LABELS[attempt.outcome]}</td>
              <td>{attempt.reactionMs === null ? '—' : `${attempt.reactionMs} ms`}</td>
              <td>{attempt.delayMs} ms</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="session-note">Results are not saved yet.</p>
    </div>
  )
}
