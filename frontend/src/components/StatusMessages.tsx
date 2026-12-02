import { useEffect, useState, type ReactNode } from 'react'

// Shared loading and error messages for the pages that load data (M5), and the API cold-start
// explanation (M7, D26: the production API sleeps after 15 minutes and takes about a minute to wake).

/** After this long, a pending login check explains that the server may be starting. */
export const WAKING_HINT_DELAY_MS = 5_000

export const WAKING_HINT =
  'The server may be starting up after a period of inactivity. This can take up to a minute.'

/** `hidden`: announced but not shown, when a placeholder already shows that content is coming. */
export function Loading({ children = 'Loading…', hidden = false }: { children?: string; hidden?: boolean }) {
  return (
    <p role="status" className={hidden ? 'visually-hidden' : 'status-message'}>
      {children}
    </p>
  )
}

/**
 * The auth state is still `unknown`. After a few seconds it says why it may take longer, and
 * shows `whileWaiting` (for example a link to play as a guest). No retries happen here: the one
 * login check keeps running (AUTH_CHECK_TIMEOUT_MS).
 */
export function CheckingLogin({ whileWaiting }: { whileWaiting?: ReactNode }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), WAKING_HINT_DELAY_MS)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div role="status" className="status-message">
      <p>Checking your login…</p>
      {slow && <p className="status-hint">{WAKING_HINT}</p>}
      {slow && whileWaiting}
    </div>
  )
}

/** The auth check could not reach the server: never treated as logged out (D23). */
export function ServerUnavailable({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="status-message status-error">
      <p>Can&apos;t reach the server.</p>
      <p className="status-hint">
        It may be starting up after a period of inactivity, which can take up to a minute. Try again in a
        moment.
      </p>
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
