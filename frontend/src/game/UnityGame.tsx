import { useEffect, useImperativeHandle, useRef, useSyncExternalStore, type Ref } from 'react'

import type { GameEvent } from './bridge'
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
  }, [host])

  return (
    <div ref={containerRef} className="unity-game">
      {(status.kind === 'loading' || status.kind === 'idle') && (
        <p className="unity-overlay" role="status">
          Loading game… {status.kind === 'loading' ? Math.round(status.progress * 100) : 0}%
        </p>
      )}
      {status.kind === 'error' && (
        <p className="unity-overlay unity-error" role="alert">
          The game failed to load: {status.message}
        </p>
      )}
    </div>
  )
}
