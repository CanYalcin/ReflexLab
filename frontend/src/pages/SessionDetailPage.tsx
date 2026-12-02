import { Link, useLocation, useParams } from 'react-router'

import { getSession } from '../api/sessions'
import { useApiResource } from '../api/useApiResource'
import { AttemptsTable, SessionSummaryLine } from '../components/AttemptsTable'
import { LoadError, Loading } from '../components/StatusMessages'
import { formatDateTime } from '../format'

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

  return (
    <section className="session-detail">
      <p>
        <Link to={back}>← Back to history</Link>
      </p>
      {notFound ? (
        <>
          <h1>Session not found</h1>
          <p className="status-message">
            This session does not exist or is not yours. <Link to="/history">Go to your history</Link>
          </p>
        </>
      ) : state.status === 'loading' ? (
        <>
          <h1>Session</h1>
          <Loading />
        </>
      ) : state.status === 'error' ? (
        <>
          <h1>Session</h1>
          <LoadError what="this session" onRetry={retry} />
        </>
      ) : (
        <>
          <h1>Session of {formatDateTime(state.data.createdAt)}</h1>
          <SessionSummaryLine
            validCount={state.data.validCount}
            attemptCount={state.data.attempts.length}
            bestMs={state.data.bestMs}
            averageMs={state.data.averageMs}
          />
          <AttemptsTable attempts={state.data.attempts} />
        </>
      )}
    </section>
  )
}
