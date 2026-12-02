import { Link, useLocation, useSearchParams } from 'react-router'

import { HISTORY_PAGE_SIZE, listSessions, type SessionPage } from '../api/sessions'
import { useApiResource } from '../api/useApiResource'
import { HistoryPlaceholder } from '../components/Placeholders'
import { LoadError, Loading } from '../components/StatusMessages'
import { formatDateTime, formatMs, formatShortDateTime } from '../format'
import { usePageTitle } from '../shell/pageTitle'

/** `?page=N`: a positive whole number; anything else resolves to page 1 (D24). */
function parsePage(value: string | null): number {
  if (value === null || !/^[1-9]\d*$/.test(value)) return 1
  const page = Number(value)
  return Number.isSafeInteger(page) ? page : 1
}

/** `/history` (login required): the caller's saved sessions, newest first, 20 per page. */
export function HistoryPage() {
  usePageTitle('History')
  const [searchParams] = useSearchParams()
  const page = parsePage(searchParams.get('page'))
  const offset = (page - 1) * HISTORY_PAGE_SIZE
  const { state, retry } = useApiResource(`history:${page}`, (signal) =>
    listSessions({ limit: HISTORY_PAGE_SIZE, offset }, signal),
  )

  return (
    <section className="history">
      <h1>History</h1>
      {state.status === 'loading' && (
        <>
          <Loading hidden />
          <HistoryPlaceholder />
        </>
      )}
      {state.status === 'error' && <LoadError what="your history" onRetry={retry} />}
      {state.status === 'ok' && <HistoryContent data={state.data} page={page} />}
    </section>
  )
}

function HistoryContent({ data, page }: { data: SessionPage; page: number }) {
  const location = useLocation()
  const { items, total, offset } = data

  if (total === 0) {
    return (
      <p className="status-message">
        No saved sessions yet. <Link to="/play">Play a game</Link> to start your history.
      </p>
    )
  }
  if (items.length === 0) {
    return (
      <p className="status-message">
        No sessions on this page. <Link to="/history">Go to page 1</Link>
      </p>
    )
  }

  // Detail pages return here (same page) through router state; the URL keeps ?page for reloads.
  const backTo = { from: location.pathname + location.search }
  const first = offset + 1
  const last = offset + items.length

  // Narrow screens (D25): a short date, and the false-start and timeout columns hidden by CSS
  // (those counts stay on the detail page). If the table is still too wide, it scrolls inside its
  // own focusable region, never the page.
  return (
    <>
      <div className="table-scroll card" role="region" aria-label="Saved sessions" tabIndex={0}>
        <table className="data-table history-table">
          <thead>
            <tr>
              <th scope="col">Played</th>
              <th scope="col" className="num">
                Valid
              </th>
              <th scope="col" className="num">
                Best
              </th>
              <th scope="col" className="num">
                Average
              </th>
              <th scope="col" className="num col-wide">
                Too early
              </th>
              <th scope="col" className="num col-wide">
                Too slow
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((session) => (
              <tr key={session.id}>
                <td>
                  <Link to={`/history/${session.id}`} state={backTo}>
                    <time dateTime={session.createdAt}>
                      <span className="date-long">{formatDateTime(session.createdAt)}</span>
                      <span className="date-short">{formatShortDateTime(session.createdAt)}</span>
                    </time>
                  </Link>
                </td>
                <td className="num">{session.validCount}/5</td>
                <td className="num">{formatMs(session.bestMs)}</td>
                <td className="num history-average">{formatMs(session.averageMs)}</td>
                <td className="num col-wide">{session.falseStartCount}</td>
                <td className="num col-wide">{session.timeoutCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <nav className="pagination" aria-label="History pages">
        {page > 1 ? (
          <Link className="button-link" to={`/history?page=${page - 1}`}>
            <span aria-hidden="true">←</span> Previous
          </Link>
        ) : (
          <span className="button-link disabled" aria-disabled="true">
            <span aria-hidden="true">←</span> Previous
          </span>
        )}
        <span className="pagination-range">
          Sessions {first}–{last} of {total}
        </span>
        {last < total ? (
          <Link className="button-link" to={`/history?page=${page + 1}`}>
            Next <span aria-hidden="true">→</span>
          </Link>
        ) : (
          <span className="button-link disabled" aria-disabled="true">
            Next <span aria-hidden="true">→</span>
          </span>
        )}
      </nav>
    </>
  )
}
