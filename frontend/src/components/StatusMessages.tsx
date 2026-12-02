// Shared loading and error messages for the pages that load data (M5).

/** `hidden`: announced but not shown, when a placeholder already shows that content is coming. */
export function Loading({ children = 'Loading…', hidden = false }: { children?: string; hidden?: boolean }) {
  return (
    <p role="status" className={hidden ? 'visually-hidden' : 'status-message'}>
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
