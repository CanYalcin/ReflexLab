import type { Attempt } from '../game/sessionResult'
import { MsFigure } from './MsFigure'

// One session's result: shown after a game (play page) and on the session detail page.

const OUTCOME_LABELS: Record<Attempt['outcome'], string> = {
  valid: 'Valid',
  false_start: 'Too early',
  timeout: 'Too slow',
}

const OUTCOME_CLASSES: Record<Attempt['outcome'], string> = {
  valid: 'outcome-valid',
  false_start: 'outcome-false-start',
  timeout: 'outcome-timeout',
}

/** A labelled outcome chip: the text carries the meaning, the colour (as in the game) supports it. */
export function OutcomeChip({ outcome }: { outcome: Attempt['outcome'] }) {
  return <span className={`outcome ${OUTCOME_CLASSES[outcome]}`}>{OUTCOME_LABELS[outcome]}</span>
}

export function AttemptsTable({ attempts }: { attempts: Attempt[] }) {
  return (
    <table className="attempts-table">
      <thead>
        <tr>
          <th scope="col">#</th>
          <th scope="col">Outcome</th>
          <th scope="col">Reaction</th>
          <th scope="col">Delay</th>
        </tr>
      </thead>
      <tbody>
        {attempts.map((attempt) => (
          <tr key={attempt.index} data-outcome={attempt.outcome}>
            <td>{attempt.index}</td>
            <td>
              <OutcomeChip outcome={attempt.outcome} />
            </td>
            <td>{attempt.reactionMs === null ? '—' : `${attempt.reactionMs} ms`}</td>
            <td>{attempt.delayMs} ms</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** The result of one session as figures: average first, then best and valid attempts (play and detail pages). */
export function SessionStats({
  validCount,
  attemptCount,
  bestMs,
  averageMs,
}: {
  validCount: number
  attemptCount: number
  bestMs: number | null
  averageMs: number | null
}) {
  return (
    <>
      <dl className="session-stats">
        <div className="session-stat session-stat-main">
          <dt>Average</dt>
          <dd>
            <MsFigure value={averageMs} />
          </dd>
        </div>
        <div className="session-stat">
          <dt>Best</dt>
          <dd>
            <MsFigure value={bestMs} />
          </dd>
        </div>
        <div className="session-stat">
          <dt>Valid</dt>
          <dd>
            {validCount}/{attemptCount}
          </dd>
        </div>
      </dl>
      {validCount === 0 && <p className="session-note">No valid reactions this time.</p>}
    </>
  )
}
