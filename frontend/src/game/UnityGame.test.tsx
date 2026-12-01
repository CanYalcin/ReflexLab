import { render, screen, waitFor } from '@testing-library/react'
import { createRef, StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { UNITY_EVENT_NAME } from './bridge'
import { UnityGame, type UnityGameHandle } from './UnityGame'
import { createUnityHost, PAUSE_MESSAGE, RESUME_MESSAGE, type UnityHost } from './unityHost'
import type { UnityInstance } from './unityLoader'

function fakeInstance() {
  return {
    SendMessage: vi.fn<UnityInstance['SendMessage']>(),
    Quit: vi.fn<UnityInstance['Quit']>().mockResolvedValue(undefined),
  }
}

function emit(type: string, payload = '') {
  document.querySelector('canvas')!.dispatchEvent(new CustomEvent(UNITY_EVENT_NAME, { detail: { type, payload } }))
}

let host: UnityHost
afterEach(async () => {
  await host?.destroy()
})

describe('UnityGame', () => {
  it('creates exactly one instance under StrictMode', async () => {
    const create = vi.fn().mockResolvedValue(fakeInstance())
    host = createUnityHost(create)

    render(
      <StrictMode>
        <UnityGame host={host} onEvent={() => {}} />
      </StrictMode>,
    )

    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
    expect(create).toHaveBeenCalledTimes(1)
    expect(document.querySelectorAll('canvas')).toHaveLength(1)
  })

  it('pauses on unmount and resumes the same instance on remount', async () => {
    const instance = fakeInstance()
    const create = vi.fn().mockResolvedValue(instance)
    host = createUnityHost(create)

    const first = render(<UnityGame host={host} onEvent={() => {}} />)
    await waitFor(() => expect(host.getStatus()).toEqual({ kind: 'running' }))
    first.unmount()
    await new Promise((resolve) => setTimeout(resolve, 0)) // leave and return in different ticks
    render(<UnityGame host={host} onEvent={() => {}} />)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(create).toHaveBeenCalledTimes(1)
    expect(instance.Quit).not.toHaveBeenCalled()
    expect(instance.SendMessage.mock.calls.map(([, method]) => method)).toEqual([PAUSE_MESSAGE, RESUME_MESSAGE])
  })

  it('forwards parsed events only while mounted and drops malformed ones', async () => {
    const onEvent = vi.fn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    host = createUnityHost(vi.fn().mockResolvedValue(fakeInstance()))

    const view = render(<UnityGame host={host} onEvent={onEvent} />)
    await waitFor(() => expect(host.getStatus()).toEqual({ kind: 'running' }))
    emit('sessionCompleted', '{"schemaVersion":1,"attempts":[]}')
    emit('sessionCompleted', '{broken')
    view.unmount()
    emit('ready')

    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(onEvent).toHaveBeenCalledWith({ type: 'sessionCompleted', payload: { schemaVersion: 1, attempts: [] } })
    expect(errors).toHaveBeenCalledTimes(1)
  })

  it('receives an event emitted while the instance is still being created', async () => {
    const onEvent = vi.fn()
    host = createUnityHost(
      vi.fn(async (canvas: HTMLCanvasElement) => {
        canvas.dispatchEvent(new CustomEvent(UNITY_EVENT_NAME, { detail: { type: 'ready', payload: '' } }))
        return fakeInstance()
      }),
    )

    render(<UnityGame host={host} onEvent={onEvent} />)

    await waitFor(() => expect(onEvent).toHaveBeenCalledWith({ type: 'ready', payload: null }))
  })

  it('sends messages to the GameBridge object once running', async () => {
    const instance = fakeInstance()
    host = createUnityHost(vi.fn().mockResolvedValue(instance))
    const ref = createRef<UnityGameHandle>()

    render(<UnityGame host={host} ref={ref} onEvent={() => {}} />)
    expect(ref.current?.sendMessage('StartNewSession')).toBe(false)

    await waitFor(() => expect(ref.current?.sendMessage('StartNewSession')).toBe(true))
    expect(instance.SendMessage).toHaveBeenCalledWith('GameBridge', 'StartNewSession')
  })

  it('shows an error when the build fails to load', async () => {
    host = createUnityHost(vi.fn().mockRejectedValue(new Error('Failed to load /unity/Build/ReflexLab.loader.js')))

    render(<UnityGame host={host} onEvent={() => {}} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load')
  })
})
