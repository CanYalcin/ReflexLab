import { CHART_HEIGHT } from './TrendChart'

// Loading placeholders (N2, D25): static blocks with the shape and size of the content that will
// replace them, so the page does not jump when data arrives. They are hidden from assistive
// technology; the visually hidden "Loading…" status next to them is what screen readers hear.
// No animation.

const Bar = ({ width = '4em' }: { width?: string }) => <span className="placeholder" style={{ width }} />

const ROWS = [0, 1, 2, 3, 4]

/** The dashboard's tiles, outcome chips and trend card. */
export function DashboardPlaceholder() {
  return (
    <div aria-hidden="true">
      <div className="stat-tiles">
        {['time', 'time', 'time', 'count', 'count'].map((kind, index) => (
          <div key={index} className={kind === 'time' ? 'stat-tile stat-tile-time' : 'stat-tile'}>
            <div className="placeholder-label">
              <Bar width="3.5em" />
            </div>
            <div className="placeholder-value">
              <Bar width={kind === 'time' ? '4em' : '2.5em'} />
            </div>
          </div>
        ))}
      </div>
      <p className="outcome-counts">
        <span className="placeholder placeholder-chip" />
        <span className="placeholder placeholder-chip" />
        <span className="placeholder placeholder-chip" />
      </p>
      <div className="card trend-card">
        <h2>Trend</h2>
        <span className="placeholder placeholder-block" style={{ height: CHART_HEIGHT }} />
        <p className="trend-caption">
          <Bar width="16em" />
        </p>
      </div>
    </div>
  )
}

/** The history table's header and a few rows (more rows only extend the page downwards). */
export function HistoryPlaceholder() {
  return (
    <div className="table-scroll card" aria-hidden="true">
      <table className="data-table history-table">
        <thead>
          <tr>
            <th>Played</th>
            <th className="num">Valid</th>
            <th className="num">Best</th>
            <th className="num">Average</th>
            <th className="num col-wide">Too early</th>
            <th className="num col-wide">Too slow</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => (
            <tr key={row}>
              <td>
                <Bar width="9em" />
              </td>
              <td className="num">
                <Bar width="2em" />
              </td>
              <td className="num">
                <Bar width="3.5em" />
              </td>
              <td className="num">
                <Bar width="4em" />
              </td>
              <td className="num col-wide">
                <Bar width="1em" />
              </td>
              <td className="num col-wide">
                <Bar width="1em" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** A session's figures and its five attempts (a session always has five). */
export function SessionPlaceholder() {
  return (
    <div className="card session-card" aria-hidden="true">
      <div className="session-stats">
        {['main', 'side', 'side'].map((kind, index) => (
          <div key={index} className={kind === 'main' ? 'session-stat session-stat-main' : 'session-stat'}>
            <div className="placeholder-label">
              <Bar width="3.5em" />
            </div>
            <div className="placeholder-value">
              <Bar width={kind === 'main' ? '3em' : '2.5em'} />
            </div>
          </div>
        ))}
      </div>
      <table className="attempts-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Outcome</th>
            <th>Reaction</th>
            <th>Delay</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => (
            <tr key={row}>
              <td>{row + 1}</td>
              <td>
                <span className="placeholder placeholder-chip" />
              </td>
              <td>
                <Bar width="3.5em" />
              </td>
              <td>
                <Bar width="4em" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
