import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'

import { usePageTitle } from './pageTitle'

/**
 * Catches a render error in the routed page (D25). The header stays outside, so navigation keeps
 * working; any navigation resets the boundary. Details go to the console only, never to the page.
 */
export function PageErrorBoundary({ children }: { children: ReactNode }) {
  const location = useLocation()
  return <ErrorBoundary resetKey={location.key}>{children}</ErrorBoundary>
}

type Props = { resetKey: string; children: ReactNode }
type State = { failed: boolean; resetKey: string }

class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKey: this.props.resetKey }

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true }
  }

  /** A navigation (new location key) clears the failure, so the next page renders normally. */
  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('[App] The page failed to render', error, info.componentStack)
  }

  render() {
    return this.state.failed ? <PageErrorFallback /> : this.props.children
  }
}

function PageErrorFallback() {
  usePageTitle('Something went wrong')
  return (
    <section className="page-error" role="alert">
      <h1>Something went wrong</h1>
      <p>This page couldn&apos;t be shown. Reload the page, or go to the dashboard.</p>
      <p className="actions">
        <button type="button" className="primary" onClick={() => window.location.reload()}>
          Reload page
        </button>
        <Link className="button-link" to="/">
          Go to the dashboard
        </Link>
      </p>
    </section>
  )
}
