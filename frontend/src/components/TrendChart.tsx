import { useId } from 'react'

import type { RecentSession } from '../api/stats'
import { formatDateTime, formatMs } from '../format'
import { useElementWidth } from './useElementWidth'

// Hand-written SVG line chart of the per-session averages of the most recent sessions (D24).
// No chart library. A session without valid attempts (averageMs null) leaves a gap; every point
// is drawn as a dot, so an isolated value stays visible.
//
// The chart is drawn in real pixels (D25): its viewBox follows the measured width of the figure,
// so labels keep their 12 px size and the line its weight on any screen.

export const CHART_HEIGHT = 200
const FALLBACK_WIDTH = 600 // before the first measurement (and in tests without layout)
const PAD = { top: 16, right: 16, bottom: 16, left: 68 }

type Point = { x: number; y: number; session: RecentSession }

export function TrendChart({ sessions }: { sessions: RecentSession[] }) {
  const id = useId()
  const [measure, width] = useElementWidth<HTMLElement>(FALLBACK_WIDTH)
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
  const plotWidth = Math.max(width - PAD.left - PAD.right, 1)
  const plotHeight = CHART_HEIGHT - PAD.top - PAD.bottom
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

  // Guide lines: the slowest, middle and fastest average (one line for a flat chart). Only the
  // outer two carry labels, which keeps the chart quiet.
  const guides = max === min ? [{ value: min, label: true }] : [
    { value: max, label: true },
    { value: (max + min) / 2, label: false },
    { value: min, label: true },
  ]

  const summary =
    `Average reaction time per session for your last ${sessions.length} ` +
    `${sessions.length === 1 ? 'session' : 'sessions'}, oldest to newest: ` +
    (min === max ? `${min} ms.` : `from ${min} ms to ${max} ms.`)

  return (
    <figure className="trend-chart" ref={measure}>
      <svg
        viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
        width="100%"
        height={CHART_HEIGHT}
        role="img"
        aria-labelledby={`${id}-title`}
        className="trend-chart-svg"
      >
        <title id={`${id}-title`}>{summary}</title>
        {guides.map((guide) => (
          <g key={guide.value}>
            <line
              className="trend-guide"
              x1={PAD.left}
              x2={width - PAD.right}
              y1={y(guide.value)}
              y2={y(guide.value)}
            />
            {guide.label && (
              <text x={PAD.left - 8} y={y(guide.value) + 4} textAnchor="end" className="trend-label">
                {guide.value} ms
              </text>
            )}
          </g>
        ))}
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
      <figcaption className="trend-caption">
        Average per session, oldest → newest. <span className="trend-hint">Lower is faster.</span>
      </figcaption>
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
