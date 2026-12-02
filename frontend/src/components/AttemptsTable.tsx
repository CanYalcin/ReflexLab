import type { Attempt } from '../game/sessionResult'

// The attempts of one session: shown after a game (play page) and on the session detail page.

const OUTCOME_LABELS: Record<Attempt['outcome'], string> = {
  valid: 'Valid',
  false_start: 'Too early',
  timeout: 'Too slow',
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
            <td>{OUTCOME_LABELS[attempt.outcome]}</td>
            <td>{attempt.reactionMs === null ? '—' : `${attempt.reactionMs} ms`}</td>
            <td>{attempt.delayMs} ms</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** "Average 244 ms · Best 228 ms · 3/5 valid", or a note when nothing was valid. */
export function SessionSummaryLine({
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
    <p className="session-summary">
      {validCount === 0
        ? 'No valid reactions this time.'
        : `Average ${averageMs} ms · Best ${bestMs} ms · ${validCount}/${attemptCount} valid`}
    </p>
  )
}
