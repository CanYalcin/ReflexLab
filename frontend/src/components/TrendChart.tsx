import { useId } from 'react'

import type { RecentSession } from '../api/stats'
import { formatDateTime, formatMs } from '../format'

// Hand-written SVG line chart of the per-session averages of the most recent sessions (D24).
// No chart library. A session without valid attempts (averageMs null) leaves a gap; every point
// is drawn as a dot, so an isolated value stays visible.

const WIDTH = 600
const HEIGHT = 180
const PAD = { top: 16, right: 16, bottom: 16, left: 64 }

type Point = { x: number; y: number; session: RecentSession }

export function TrendChart({ sessions }: { sessions: RecentSession[] }) {
  const id = useId()
  const values = sessions.flatMap((s) => (s.averageMs === null ? [] : [s.averageMs]))

  if (values.length === 0) {
    return (
      <p className="status-message">
        No valid reactions yet, so there is no trend to show. Play a game to start one.
      </p>
    )
  }

  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1 // a flat line sits in the middle
  const plotWidth = WIDTH - PAD.left - PAD.right
  const plotHeight = HEIGHT - PAD.top - PAD.bottom
  const x = (index: number) =>
    PAD.left + (sessions.length === 1 ? plotWidth / 2 : (index / (sessions.length - 1)) * plotWidth)
  const y = (value: number) =>
    max === min ? PAD.top + plotHeight / 2 : PAD.top + ((max - value) / span) * plotHeight

  // Split into runs of consecutive sessions with a value; each run becomes one line segment.
  const runs: Point[][] = []
  let run: Point[] = []
  sessions.forEach((session, index) => {
    if (session.averageMs === null) {
      if (run.length) runs.push(run)
      run = []
    } else {
      run.push({ x: x(index), y: y(session.averageMs), session })
    }
  })
  if (run.length) runs.push(run)
  const points = runs.flat()

  const summary =
    `Average reaction time per session for your last ${sessions.length} ` +
    `${sessions.length === 1 ? 'session' : 'sessions'}, oldest to newest: ` +
    (min === max ? `${min} ms.` : `from ${min} ms to ${max} ms.`)

  return (
    <figure className="trend-chart">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-labelledby={`${id}-title`}
        className="trend-chart-svg"
      >
        <title id={`${id}-title`}>{summary}</title>
        <text x={PAD.left - 8} y={y(max) + 4} textAnchor="end" className="trend-label">
          {max} ms
        </text>
        {max !== min && (
          <text x={PAD.left - 8} y={y(min) + 4} textAnchor="end" className="trend-label">
            {min} ms
          </text>
        )}
        {runs
          .filter((segment) => segment.length > 1)
          .map((segment) => (
            <polyline
              key={segment[0].session.id}
              className="trend-line"
              fill="none"
              points={segment.map((p) => `${p.x},${p.y}`).join(' ')}
            />
          ))}
        {points.map((p) => (
          <circle key={p.session.id} className="trend-point" cx={p.x} cy={p.y} r={4} />
        ))}
      </svg>
      <figcaption className="trend-caption">Average per session, oldest → newest</figcaption>
      <ol className="visually-hidden">
        {sessions.map((s) => (
          <li key={s.id}>
            {formatDateTime(s.createdAt)}: {s.averageMs === null ? 'no valid reaction' : formatMs(s.averageMs)}
          </li>
        ))}
      </ol>
    </figure>
  )
}
