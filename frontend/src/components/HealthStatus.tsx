import { useEffect, useState } from 'react'

import { getHealth, type Health } from '../api/health'

type State = { kind: 'loading' } | { kind: 'loaded'; health: Health } | { kind: 'unreachable' }

export function HealthStatus() {
  const [state, setState] = useState<State>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    getHealth(controller.signal)
      .then((health) => setState({ kind: 'loaded', health }))
      .catch(() => {
        if (!controller.signal.aborted) setState({ kind: 'unreachable' })
      })
    return () => controller.abort()
  }, [])

  return (
    <p role="status" className="health">
      {state.kind === 'loading' && 'Checking API…'}
      {state.kind === 'loaded' &&
        `API: ${state.health.status} · Database: ${state.health.database}`}
      {state.kind === 'unreachable' && 'API: unreachable'}
    </p>
  )
}
