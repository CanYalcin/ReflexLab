import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { getStats, type Stats } from '../api/stats'
import { useApiResource } from '../api/useApiResource'
import { authStore, useAuth } from '../auth/authStore'
import type { FromState } from '../auth/redirect'
import { MsFigure } from '../components/MsFigure'
import { DashboardPlaceholder } from '../components/Placeholders'
import { CheckingLogin, LoadError, Loading, ServerUnavailable } from '../components/StatusMessages'
import { TrendChart } from '../components/TrendChart'
import { formatRate } from '../format'
import { usePageTitle } from '../shell/pageTitle'

const BACK_HOME: FromState = { from: '/' }

/**
 * `/` is public (D24): guests see an introduction, logged-in users their own statistics.
 * Statistics are requested only while authenticated, so a guest never receives private data.
 */
export function DashboardPage() {
  const auth = useAuth()
  usePageTitle(auth.status === 'authenticated' ? 'Dashboard' : null)

  switch (auth.status) {
    case 'unknown':
      return (
        <section className="dashboard">
          <h1>ReflexTest</h1>
          {/* The game itself needs no server: guests can play while the API wakes up (D22, D26). */}
          <CheckingLogin
            whileWaiting={
              <p>
                You can already <Link to="/play">play</Link> while you wait.
              </p>
            }
          />
        </section>
      )
    case 'unavailable':
      return (
        <section className="dashboard">
          <h1>ReflexTest</h1>
          <ServerUnavailable onRetry={() => void authStore.load()} />
        </section>
      )
    case 'anonymous':
      return <GuestIntro />
    case 'authenticated':
      return <PersonalDashboard />
  }
}

function GuestIntro() {
  return (
    <section className="dashboard dashboard-guest">
      <h1>ReflexTest</h1>
      <p className="lead">
        Test your reaction time: wait for the signal, then click, tap or press Space as fast as you
        can. A session has five attempts.
      </p>
      <p>
        <Link className="button-link primary button-large" to="/play">
          Play
        </Link>
      </p>
      <p className="guest-account">
        <Link to="/login" state={BACK_HOME}>
          Log in
        </Link>{' '}
        or{' '}
        <Link to="/register" state={BACK_HOME}>
          register
        </Link>{' '}
        to save your results and see your statistics.
      </p>
    </section>
  )
}

function PersonalDashboard() {
  const { state, retry } = useApiResource('stats:me', (signal) => getStats(signal))

  return (
    <section className="dashboard">
      <h1>Dashboard</h1>
      {state.status === 'loading' && (
        <>
          <Loading hidden />
          <DashboardPlaceholder />
        </>
      )}
      {state.status === 'error' && <LoadError what="your statistics" onRetry={retry} />}
      {state.status === 'ok' && <StatsView stats={state.data} />}
    </section>
  )
}

function StatsView({ stats }: { stats: Stats }) {
  if (stats.sessionCount === 0) {
    return (
      <p className="status-message">
        No saved sessions yet. <Link to="/play">Play your first game</Link> to see your statistics.
      </p>
    )
  }

  // Reaction times first and larger; counts after them (D25).
  return (
    <>
      <dl className="stat-tiles">
        <Tile label="Best" time>
          <MsFigure value={stats.bestMs} />
        </Tile>
        <Tile label="Average" time>
          <MsFigure value={stats.averageMs} />
        </Tile>
        <Tile label="Median" time>
          <MsFigure value={stats.medianMs} />
        </Tile>
        <Tile label="Sessions">{stats.sessionCount}</Tile>
        <Tile label="Valid rate">{formatRate(stats.validCount, stats.attemptCount)}</Tile>
      </dl>
      <p className="outcome-counts">
        <span className="outcome outcome-valid">{stats.validCount} valid</span>
        <span className="outcome outcome-false-start">{stats.falseStartCount} too early</span>
        <span className="outcome outcome-timeout">{stats.timeoutCount} too slow</span>
        <span className="outcome-total">of {stats.attemptCount} attempts</span>
      </p>
      <section className="card trend-card" aria-labelledby="trend-heading">
        <h2 id="trend-heading">Trend</h2>
        <TrendChart sessions={stats.recentSessions} />
      </section>
      <p>
        <Link className="button-link" to="/history">
          View your history
        </Link>
      </p>
    </>
  )
}

function Tile({ label, time = false, children }: { label: string; time?: boolean; children: ReactNode }) {
  return (
    <div className={time ? 'stat-tile stat-tile-time' : 'stat-tile'}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}
