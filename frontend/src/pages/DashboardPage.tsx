import { Link } from 'react-router'

import { getStats, type Stats } from '../api/stats'
import { useApiResource } from '../api/useApiResource'
import { authStore, useAuth } from '../auth/authStore'
import type { FromState } from '../auth/redirect'
import { LoadError, Loading, ServerUnavailable } from '../components/StatusMessages'
import { TrendChart } from '../components/TrendChart'
import { formatMs, formatRate } from '../format'

const BACK_HOME: FromState = { from: '/' }

/**
 * `/` is public (D24): guests see an introduction, logged-in users their own statistics.
 * Statistics are requested only while authenticated, so a guest never receives private data.
 */
export function DashboardPage() {
  const auth = useAuth()

  switch (auth.status) {
    case 'unknown':
      return (
        <section className="dashboard">
          <h1>Reflex Lab</h1>
          <Loading>Checking your login…</Loading>
        </section>
      )
    case 'unavailable':
      return (
        <section className="dashboard">
          <h1>Reflex Lab</h1>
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
      <h1>Reflex Lab</h1>
      <p>
        Test your reaction time: wait for the signal, then click, tap or press Space as fast as you
        can. A session has five attempts.
      </p>
      <p>
        <Link className="button-link primary" to="/play">
          Play
        </Link>
      </p>
      <p>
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
      {state.status === 'loading' && <Loading />}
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

  return (
    <>
      <dl className="stat-tiles">
        <Tile label="Sessions" value={String(stats.sessionCount)} />
        <Tile label="Best" value={formatMs(stats.bestMs)} />
        <Tile label="Average" value={formatMs(stats.averageMs)} />
        <Tile label="Median" value={formatMs(stats.medianMs)} />
        <Tile label="Valid rate" value={formatRate(stats.validCount, stats.attemptCount)} />
      </dl>
      <p className="outcome-counts">
        {stats.validCount} valid · {stats.falseStartCount} too early · {stats.timeoutCount} too slow
        (of {stats.attemptCount} attempts)
      </p>
      <h2>Trend</h2>
      <TrendChart sessions={stats.recentSessions} />
      <p>
        <Link to="/history">View your history</Link>
      </p>
    </>
  )
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat-tile">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}
