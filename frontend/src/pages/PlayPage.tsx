import { useSyncExternalStore } from 'react'
import { Link } from 'react-router'

import { canRetryManually } from '../api/sessions'
import type { FromState } from '../auth/redirect'
import { playSession as defaultStore, type PlaySessionStore, type SaveStatus } from '../game/playSession'
import { AttemptsTable, SessionStats } from '../components/AttemptsTable'
import { summarize, type SessionResult } from '../game/sessionResult'
import { UnityGame } from '../game/UnityGame'
import { usePageTitle } from '../shell/pageTitle'

const ignoreEvent = () => {}
const BACK_TO_PLAY: FromState = { from: '/play' }

export function PlayPage({ store = defaultStore }: { store?: PlaySessionStore }) {
  const state = useSyncExternalStore(store.subscribe, store.getState)
  usePageTitle('Play')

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
      {/* Architecture §5: the measurement's limits, shown to the player (D25). */}
      <p className="timing-note">
        Reaction times are measured with your browser&apos;s clock and include delays from your
        display, device and input hardware. Use them to compare your own results on the same device,
        for fun; they are not laboratory-grade measurements.
      </p>

      {state.status === 'completed' && (
        <SessionResultView id={state.id} result={state.result} save={state.save} store={store} />
      )}
      {state.status === 'invalid' && (
        <>
          <p role="alert" className="play-error">
            The game sent an invalid result ({state.error}). It was not used.
          </p>
          <button type="button" className="play-again primary" onClick={() => store.playAgain()}>
            Play again
          </button>
        </>
      )}
    </section>
  )
}

function SessionResultView({
  id,
  result,
  save,
  store,
}: {
  id: string
  result: SessionResult
  save: SaveStatus
  store: PlaySessionStore
}) {
  const summary = summarize(result)
  return (
    <section className="session-result" data-testid="session-result" aria-labelledby="session-result-heading">
      <h2 id="session-result-heading">Session result</h2>
      <SessionStats
        validCount={summary.validCount}
        attemptCount={result.attempts.length}
        bestMs={summary.bestMs}
        averageMs={summary.averageMs}
      />
      <AttemptsTable attempts={result.attempts} />
      <SaveStatusLine save={save} sessionId={id} />
      <div className="play-actions">
        {(save.kind === 'failed' ||
          save.kind === 'serverUnavailable' ||
          (save.kind === 'rejected' && canRetryManually(save.status))) && (
          <button type="button" className="primary" onClick={() => store.retry()}>
            Retry
          </button>
        )}
        {save.kind === 'saved' && (
          <button type="button" className="play-again primary" onClick={() => store.playAgain()}>
            Play again
          </button>
        )}
        {save.kind !== 'saved' && save.kind !== 'saving' && (
          <button type="button" className="play-again" onClick={() => store.discardAndPlayAgain()}>
            Discard and play again
          </button>
        )}
      </div>
    </section>
  )
}

const REJECTED_MESSAGES: Record<number, string> = {
  409: 'This result cannot be saved: its id already belongs to another account.',
  422: 'The server rejected this result as invalid, so it cannot be saved.',
  403: 'The server refused the request (origin check). Open the app at its usual address, then retry.',
  429: 'Too many requests right now, so this result is not saved yet. Retry in a moment, or discard it.',
}

const rejectedMessage = (status: number) =>
  REJECTED_MESSAGES[status] ??
  `The server gave an unexpected answer (HTTP ${status}), so this result is not saved. Retry later, or discard it.`

function SaveStatusLine({ save, sessionId }: { save: SaveStatus; sessionId: string }) {
  const message = (() => {
    switch (save.kind) {
      case 'saving':
        return <>Saving…</>
      case 'saved':
        return (
          <>
            Saved to your account.{' '}
            <Link className="save-link" to={`/history/${sessionId}`}>
              View session
            </Link>
          </>
        )
      case 'checkingLogin':
        return <>Checking your login before saving… This can take up to a minute if the server is starting up.</>
      case 'serverUnavailable':
        return (
          <>
            Can&apos;t reach the server, so this result is not saved yet. It may be starting up after a period
            of inactivity; retry in a moment.
          </>
        )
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
        return (
          <>
            Could not save this result. The server may be busy or starting up after a period of inactivity;
            retry in a moment.
          </>
        )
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
