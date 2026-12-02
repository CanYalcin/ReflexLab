import { useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type Ref } from 'react'

import type { GameEvent } from './bridge'
import { loadingPhase, type LoadingPhase } from './loadingPhase'
import { unityHost, type UnityHost } from './unityHost'

export type UnityGameHandle = {
  /** SendMessage to the bridge GameObject. Returns false while no instance is running. */
  sendMessage(method: string, value?: string | number): boolean
}

type Props = {
  onEvent: (event: GameEvent) => void
  ref?: Ref<UnityGameHandle>
  /** Injected in tests; the app uses the page-lifetime host. */
  host?: UnityHost
}

/**
 * Shows the page-lifetime Unity instance while mounted. Unmounting hides and pauses the game;
 * it never destroys the instance (see unityHost.ts).
 */
export function UnityGame({ onEvent, ref, host = unityHost }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const onEventRef = useRef(onEvent)
  const status = useSyncExternalStore(host.subscribeStatus, host.getStatus)
  // Retry re-attaches: the host clears a failed creation, so the next attach starts a new one on
  // the same canvas. The instance, canvas and bridge listener stay unique (D19).
  const [attachCount, setAttachCount] = useState(0)

  useEffect(() => {
    onEventRef.current = onEvent
  })

  useImperativeHandle(ref, () => ({
    sendMessage: (method, value) => host.sendMessage(method, value),
  }))

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const unsubscribe = host.subscribe((event) => onEventRef.current(event))
    const detach = host.attach(container)
    return () => {
      unsubscribe()
      detach()
    }
  }, [host, attachCount])

  const loading = loadingPhase(status)

  return (
    <div ref={containerRef} className="unity-game" data-status={status.kind}>
      {loading && <LoadingOverlay loading={loading} />}
      {status.kind === 'error' && (
        <div className="unity-overlay unity-error" role="alert">
          <p className="unity-overlay-title">The game couldn&apos;t be loaded.</p>
          <p>Check your connection and try again.</p>
          <button type="button" className="primary" onClick={() => setAttachCount((n) => n + 1)}>
            Retry
          </button>
        </div>
      )}
    </div>
  )
}

function LoadingOverlay({ loading }: { loading: LoadingPhase }) {
  const label =
    loading.phase === 'starting' ? 'Starting the game…' : loading.phase === 'downloading' ? 'Downloading the game…' : 'Loading the game…'
  return (
    <div className="unity-overlay" role="status">
      <p className="unity-overlay-title">{label}</p>
      {loading.phase === 'downloading' ? (
        <>
          <progress className="unity-progress" max={100} value={loading.percent} aria-label="Download progress" />
          {/* The progress bar carries the value for assistive technology; this is the visible copy. */}
          <p className="unity-progress-value" aria-hidden="true">
            {loading.percent}%
          </p>
        </>
      ) : (
        <progress className="unity-progress" aria-label={label} />
      )}
    </div>
  )
}
