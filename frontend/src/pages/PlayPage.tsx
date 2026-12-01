import { useSyncExternalStore } from 'react'
import { Link } from 'react-router'

import { canRetryManually } from '../api/sessions'
import type { FromState } from '../auth/redirect'
import { playSession as defaultStore, type PlaySessionStore, type SaveStatus } from '../game/playSession'
import { summarize, type Attempt, type SessionResult } from '../game/sessionResult'
import { UnityGame } from '../game/UnityGame'

const OUTCOME_LABELS: Record<Attempt['outcome'], string> = {
  valid: 'Valid',
  false_start: 'Too early',
  timeout: 'Too slow',
}

const ignoreEvent = () => {}
const BACK_TO_PLAY: FromState = { from: '/play' }

export function PlayPage({ store = defaultStore }: { store?: PlaySessionStore }) {
  const state = useSyncExternalStore(store.subscribe, store.getState)

  // After a reload, a restored pending submission must be saved or discarded first: a fresh
  // Unity instance starts in Idle and would accept input (D22). Not mounting the game also means
  // no instance is created until then.
  const gameHidden = state.status === 'completed' && state.restored

  return (
    <section className="play">
      <h1>Play</h1>

      {gameHidden ? (
        <p className="play-note" data-testid="game-hidden">
          Your last result was restored. The game continues once it is saved or discarded.
        </p>
      ) : (
        <UnityGame onEvent={ignoreEvent} />
      )}

      {state.status === 'completed' && (
        <SessionResultView result={state.result} save={state.save} store={store} />
      )}
      {state.status === 'invalid' && (
        <>
          <p role="alert" className="play-error">
            The game sent an invalid result ({state.error}). It was not used.
          </p>
          <button type="button" className="play-again" onClick={() => store.playAgain()}>
            Play again
          </button>
        </>
      )}
    </section>
  )
}

function SessionResultView({
  result,
  save,
  store,
}: {
  result: SessionResult
  save: SaveStatus
  store: PlaySessionStore
}) {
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
      <SaveStatusLine save={save} />
      <div className="play-actions">
        {(save.kind === 'failed' ||
          save.kind === 'serverUnavailable' ||
          (save.kind === 'rejected' && canRetryManually(save.status))) && (
          <button type="button" onClick={() => store.retry()}>
            Retry
          </button>
        )}
        {save.kind === 'saved' && (
          <button type="button" className="play-again" onClick={() => store.playAgain()}>
            Play again
          </button>
        )}
        {save.kind !== 'saved' && save.kind !== 'saving' && (
          <button type="button" className="play-again" onClick={() => store.discardAndPlayAgain()}>
            Discard and play again
          </button>
        )}
      </div>
    </div>
  )
}

const REJECTED_MESSAGES: Record<number, string> = {
  409: 'This result cannot be saved: its id already belongs to another account.',
  422: 'The server rejected this result as invalid, so it cannot be saved.',
  403: 'The server refused the request (origin check). Open the app at its usual address, then retry.',
}

const rejectedMessage = (status: number) =>
  REJECTED_MESSAGES[status] ??
  `The server gave an unexpected answer (HTTP ${status}), so this result is not saved. Retry later, or discard it.`

function SaveStatusLine({ save }: { save: SaveStatus }) {
  const message = (() => {
    switch (save.kind) {
      case 'saving':
        return <>Saving…</>
      case 'saved':
        return <>Saved to your account.</>
      case 'checkingLogin':
        return <>Checking your login before saving…</>
      case 'serverUnavailable':
        return <>Can&apos;t reach the server, so this result is not saved yet.</>
      case 'loginRequired':
        return save.owned ? (
          <>
            Not saved. <Link to="/login" state={BACK_TO_PLAY}>Log in</Link> again with the account
            that played it to save it.
          </>
        ) : (
          <>
            Not saved. <Link to="/login" state={BACK_TO_PLAY}>Log in</Link> or{' '}
            <Link to="/register" state={BACK_TO_PLAY}>register</Link> to save this result.
          </>
        )
      case 'otherAccount':
        return (
          <>
            This result was played with a different account, so it is not saved here. Log in with
            that account to save it, or discard it.
          </>
        )
      case 'failed':
        return <>Could not save this result.</>
      case 'rejected':
        return <>{rejectedMessage(save.status)}</>
    }
  })()
  const isProblem = save.kind === 'failed' || save.kind === 'rejected' || save.kind === 'serverUnavailable'
  return (
    <p
      className={`session-note save-status save-${save.kind}`}
      role={isProblem ? 'alert' : 'status'}
      data-testid="save-status"
    >
      {message}
    </p>
  )
}
