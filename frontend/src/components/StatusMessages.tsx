// Shared loading and error messages for the pages that load data (M5).

export function Loading({ children = 'Loading…' }: { children?: string }) {
  return (
    <p role="status" className="status-message">
      {children}
    </p>
  )
}

/** The auth check could not reach the server: never treated as logged out (D23). */
export function ServerUnavailable({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="status-message status-error">
      <p>Can&apos;t reach the server.</p>
      <button type="button" onClick={onRetry}>
        Retry
      </button>
    </div>
  )
}

export function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div role="alert" className="status-message status-error">
      <p>Couldn&apos;t load {what}.</p>
      <button type="button" onClick={onRetry}>
        Retry
      </button>
    </div>
  )
}
