import { useParams } from 'react-router'

import { HealthStatus } from '../components/HealthStatus'

// Placeholder pages for the M1 walking skeleton. Each is replaced by its real
// implementation in later milestones (see docs/development-plan.md).

export function DashboardPage() {
  return (
    <section>
      <h1>Dashboard</h1>
      <HealthStatus />
    </section>
  )
}

export function LoginPage() {
  return <h1>Log in</h1>
}

export function RegisterPage() {
  return <h1>Register</h1>
}

export function PlayPage() {
  return <h1>Play</h1>
}

export function HistoryPage() {
  return <h1>History</h1>
}

export function SessionDetailPage() {
  const { sessionId } = useParams()
  return <h1>Session {sessionId}</h1>
}

export function NotFoundPage() {
  return <h1>Page not found</h1>
}
