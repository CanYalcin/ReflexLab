import { BRIDGE_GAME_OBJECT, parseGameEvent, UNITY_EVENT_NAME, type GameEvent } from './bridge'
import { createUnity, type UnityInstance } from './unityLoader'

// Page-lifetime Unity host (docs/architecture.md, section 4).
//
// Exactly one Unity instance exists per page load. It is created lazily on the first attach
// (the first visit to /play) and then kept alive: when the page that shows the game unmounts,
// the canvas is parked in a hidden holder and Unity is paused; the next attach moves the same
// canvas back and resumes it. Unity's Quit() does not release the instance's WebAssembly memory
// (M1 spike finding), so the instance is never recreated during a page lifetime.

export type UnityStatus =
  | { kind: 'idle' }
  | { kind: 'loading'; progress: number }
  | { kind: 'running' }
  | { kind: 'error'; message: string }

export type GameEventListener = (event: GameEvent) => void
type CreateUnity = typeof createUnity

export const PAUSE_MESSAGE = 'PauseGame'
export const RESUME_MESSAGE = 'ResumeGame'
const HOLDER_ID = 'unity-host-holder'

// Unique ids: after destroy() (HMR), an old canvas may still be quitting while a new host
// creates its own, and Unity resolves canvases through the document.
let canvasCount = 0

const log = (message: string) => {
  if (import.meta.env.DEV) console.info(`[UnityHost] ${message}`)
}

/**
 * Hidden holder that keeps the canvas in the document while it is not shown. Staying attached
 * matters: Unity resolves its canvas through the document (a detached canvas made every Quit()
 * log Emscripten handler errors). visibility:hidden keeps it unfocusable and unclickable, and a
 * fixed size avoids resize churn while hidden.
 */
function holder(): HTMLElement {
  let element = document.getElementById(HOLDER_ID)
  if (!element) {
    element = document.createElement('div')
    element.id = HOLDER_ID
    element.setAttribute('aria-hidden', 'true')
    element.style.cssText =
      'position:fixed;left:-10000px;top:0;width:960px;height:540px;overflow:hidden;visibility:hidden;pointer-events:none'
    document.body.appendChild(element)
  }
  return element
}

export function createUnityHost(create: CreateUnity = createUnity) {
  let canvas: HTMLCanvasElement | null = null
  let instance: UnityInstance | null = null
  let creation: Promise<void> | null = null
  let generation = 0 // bumped by destroy(); stale loads quit themselves
  let slot: HTMLElement | null = null // where the canvas is shown; null while hidden
  let pausedInUnity = false // last state sent to Unity (a new instance starts unpaused)
  let status: UnityStatus = { kind: 'idle' }
  const eventListeners = new Set<GameEventListener>()
  const statusListeners = new Set<() => void>()

  const setStatus = (next: UnityStatus) => {
    status = next
    statusListeners.forEach((listener) => listener())
  }

  const handleUnityEvent = (event: Event) => {
    const result = parseGameEvent((event as CustomEvent<unknown>).detail)
    if (!result.ok) {
      console.error(`[UnityHost] Dropped bridge event: ${result.error}`)
      return
    }
    eventListeners.forEach((listener) => listener(result.event))
  }

  function ensureCanvas(): HTMLCanvasElement {
    if (canvas) return canvas
    const element = document.createElement('canvas')
    element.id = `unity-canvas-${++canvasCount}`
    element.className = 'unity-canvas'
    element.tabIndex = 0
    element.setAttribute('aria-label', 'Reaction test game')
    element.addEventListener('pointerdown', () => element.focus())
    // Installed once per canvas, before the instance exists, so "ready" cannot be missed.
    element.addEventListener(UNITY_EVENT_NAME, handleUnityEvent)
    canvas = element
    return element
  }

  /** Send PauseGame/ResumeGame when Unity's state differs from the canvas visibility. */
  function syncPause() {
    if (!instance) return
    const shouldPause = slot === null
    if (shouldPause === pausedInUnity) return
    instance.SendMessage(BRIDGE_GAME_OBJECT, shouldPause ? PAUSE_MESSAGE : RESUME_MESSAGE)
    pausedInUnity = shouldPause
    log(shouldPause ? 'paused' : 'resumed')
  }

  // Visibility changes within one tick are coalesced: React StrictMode (and a fast remount)
  // runs attach -> detach -> attach synchronously, which must not reach Unity as
  // Resume -> Pause -> Resume (each pause discards the active attempt).
  let syncScheduled = false
  function scheduleSyncPause() {
    if (syncScheduled) return
    syncScheduled = true
    queueMicrotask(() => {
      syncScheduled = false
      syncPause()
    })
  }

  async function start(target: HTMLCanvasElement, token: number) {
    setStatus({ kind: 'loading', progress: 0 })
    try {
      log('creating instance')
      const created = await create(target, (progress) => {
        if (token === generation) setStatus({ kind: 'loading', progress })
      })
      if (token !== generation) {
        log('host destroyed during load; quitting new instance')
        await created.Quit()
        return
      }
      instance = created
      pausedInUnity = false
      setStatus({ kind: 'running' })
      log('instance running')
      syncPause() // the page may have been left while loading
    } catch (error) {
      if (token !== generation) return
      creation = null // the next attach retries
      // Details stay in the console; the page shows a friendly message with Retry (D25).
      console.error('[UnityHost] The game failed to load', error)
      setStatus({ kind: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  return {
    getStatus: (): UnityStatus => status,

    subscribeStatus(listener: () => void): () => void {
      statusListeners.add(listener)
      return () => statusListeners.delete(listener)
    },

    /** Receive parsed bridge events. Returns an unsubscribe function. */
    subscribe(listener: GameEventListener): () => void {
      eventListeners.add(listener)
      return () => eventListeners.delete(listener)
    },

    /** Show the game inside `target`; creates the instance on the first call. Returns detach. */
    attach(target: HTMLElement): () => void {
      const element = ensureCanvas()
      slot = target
      target.prepend(element)
      if (!creation) creation = start(element, generation)
      scheduleSyncPause()
      return () => {
        if (slot !== target) return // a newer attach already owns the canvas
        slot = null
        holder().appendChild(element)
        element.blur()
        scheduleSyncPause()
      }
    },

    /** SendMessage to the bridge GameObject. Returns false while no instance is running. */
    sendMessage(method: string, value?: string | number): boolean {
      if (!instance) return false
      if (value === undefined) instance.SendMessage(BRIDGE_GAME_OBJECT, method)
      else instance.SendMessage(BRIDGE_GAME_OBJECT, method, value)
      return true
    },

    /** Real teardown (HMR dispose, tests): quit the instance and remove the canvas. */
    async destroy(): Promise<void> {
      generation++
      const running = instance
      const element = canvas
      instance = null
      creation = null
      canvas = null
      slot = null
      pausedInUnity = false
      setStatus({ kind: 'idle' })
      if (element) holder().appendChild(element) // stay in the document until Quit() resolves
      if (running) {
        log('quitting instance')
        await running.Quit().catch((error: unknown) => console.error('[UnityHost] Quit failed', error))
        log('instance quit')
      }
      if (element) {
        element.removeEventListener(UNITY_EVENT_NAME, handleUnityEvent)
        element.remove()
      }
    },
  }
}

export type UnityHost = ReturnType<typeof createUnityHost>

/** The page-lifetime host used by the app. */
export const unityHost = createUnityHost()

if (import.meta.hot) {
  // Replacing this module during development is an application teardown for the old host.
  import.meta.hot.dispose(() => {
    void unityHost.destroy()
  })
}
