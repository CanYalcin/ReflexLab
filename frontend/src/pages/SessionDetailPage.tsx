import { Link, useLocation, useParams } from 'react-router'

import { getSession } from '../api/sessions'
import { useApiResource } from '../api/useApiResource'
import { AttemptsTable, SessionStats } from '../components/AttemptsTable'
import { SessionPlaceholder } from '../components/Placeholders'
import { LoadError, Loading } from '../components/StatusMessages'
import { formatDateTime } from '../format'
import { usePageTitle } from '../shell/pageTitle'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The history page that linked here (`/history?page=N`), or the first page. */
function backTarget(state: unknown): string {
  const from = typeof state === 'object' && state !== null ? (state as { from?: unknown }).from : null
  return typeof from === 'string' && /^\/history(\?|$)/.test(from) ? from : '/history'
}

/** `/history/:id` (login required): one of the caller's sessions with its attempts. */
export function SessionDetailPage() {
  const { sessionId = '' } = useParams()
  const location = useLocation()
  const back = backTarget(location.state)
  const validId = UUID_PATTERN.test(sessionId)
  // An id that is not a UUID cannot exist: show "not found" without a request.
  const { state, retry } = useApiResource(validId ? `session:${sessionId}` : null, (signal) =>
    getSession(sessionId, signal),
  )

  const notFound = !validId || (state.status === 'error' && state.httpStatus === 404)
  usePageTitle(notFound ? 'Session not found' : 'Session')

  return (
    <section className="session-detail">
      <p className="back-link">
        <Link to={back}>← Back to history</Link>
      </p>
      {notFound ? (
        <div className="card empty-state">
          <h1>Session not found</h1>
          <p>This session doesn&apos;t exist, or it belongs to another account.</p>
          <p className="actions">
            <Link className="button-link primary" to="/history">
              Go to your history
            </Link>
            <Link className="button-link" to="/play">
              Play a game
            </Link>
          </p>
        </div>
      ) : state.status === 'loading' ? (
        <>
          <h1>Session</h1>
          <p className="page-subtitle" aria-hidden="true">
            <span className="placeholder" style={{ width: '11em' }} />
          </p>
          <Loading hidden />
          <SessionPlaceholder />
        </>
      ) : state.status === 'error' ? (
        <>
          <h1>Session</h1>
          <LoadError what="this session" onRetry={retry} />
        </>
      ) : (
        <>
          {/* The date is a subtitle, so the heading keeps the loading placeholder's height. */}
          <h1>Session</h1>
          <p className="page-subtitle">
            <time dateTime={state.data.createdAt}>{formatDateTime(state.data.createdAt)}</time>
          </p>
          <div className="card session-card">
            <SessionStats
              validCount={state.data.validCount}
              attemptCount={state.data.attempts.length}
              bestMs={state.data.bestMs}
              averageMs={state.data.averageMs}
            />
            <AttemptsTable attempts={state.data.attempts} />
          </div>
        </>
      )}
    </section>
  )
}
