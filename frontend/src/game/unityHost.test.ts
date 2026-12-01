import { afterEach, describe, expect, it, vi } from 'vitest'

import { UNITY_EVENT_NAME } from './bridge'
import { createUnityHost, PAUSE_MESSAGE, RESUME_MESSAGE, type UnityHost } from './unityHost'
import type { UnityInstance } from './unityLoader'

function fakeInstance() {
  return {
    SendMessage: vi.fn<UnityInstance['SendMessage']>(),
    Quit: vi.fn<UnityInstance['Quit']>().mockResolvedValue(undefined),
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
const messages = (instance: ReturnType<typeof fakeInstance>) =>
  instance.SendMessage.mock.calls.map(([, method]) => method)

function slot() {
  const element = document.createElement('div')
  document.body.appendChild(element)
  return element
}

let host: UnityHost | undefined
afterEach(async () => {
  await host?.destroy()
  host = undefined
  document.body.innerHTML = ''
})

describe('unity host', () => {
  it('creates nothing until the first attach, then exactly one instance', async () => {
    const instance = fakeInstance()
    const create = vi.fn().mockResolvedValue(instance)
    host = createUnityHost(create)

    expect(create).not.toHaveBeenCalled()
    expect(document.querySelectorAll('canvas')).toHaveLength(0)

    host.attach(slot())
    await flush()

    expect(create).toHaveBeenCalledTimes(1)
    expect(host.getStatus()).toEqual({ kind: 'running' })
  })

  it('keeps one instance and one canvas across five leave-and-return cycles', async () => {
    const instance = fakeInstance()
    const create = vi.fn().mockResolvedValue(instance)
    host = createUnityHost(create)
    const page = slot()

    let detach = host.attach(page)
    await flush()
    const canvas = page.querySelector('canvas')
    for (let i = 0; i < 5; i++) {
      detach()
      await flush() // navigation: leave and return happen in different ticks
      expect(page.querySelector('canvas')).toBeNull()
      expect(document.querySelectorAll('canvas')).toHaveLength(1)
      detach = host.attach(page)
      await flush()
      expect(page.querySelector('canvas')).toBe(canvas) // the same element, moved back
    }

    expect(create).toHaveBeenCalledTimes(1)
    expect(instance.Quit).not.toHaveBeenCalled()
    expect(messages(instance)).toEqual(Array(5).fill([PAUSE_MESSAGE, RESUME_MESSAGE]).flat())
  })

  it('parks the hidden canvas in the document, unfocused and invisible', async () => {
    host = createUnityHost(vi.fn().mockResolvedValue(fakeInstance()))
    const detach = host.attach(slot())
    await flush()
    const canvas = document.querySelector('canvas')!
    canvas.focus()

    detach()

    const holder = canvas.parentElement!
    expect(holder.id).toBe('unity-host-holder')
    expect(holder.isConnected).toBe(true)
    expect(holder.style.visibility).toBe('hidden')
    expect(document.activeElement).not.toBe(canvas)
  })

  it('pauses an instance that finishes loading while the page is hidden', async () => {
    const instance = fakeInstance()
    let finish: (value: UnityInstance) => void = () => {}
    host = createUnityHost(vi.fn(() => new Promise<UnityInstance>((resolve) => (finish = resolve))))

    const detach = host.attach(slot())
    detach()
    finish(instance)
    await flush()
    expect(messages(instance)).toEqual([PAUSE_MESSAGE])

    host.attach(slot())
    await flush()
    expect(messages(instance)).toEqual([PAUSE_MESSAGE, RESUME_MESSAGE])
  })

  it('coalesces a same-tick detach and re-attach (StrictMode remount) into no messages', async () => {
    const instance = fakeInstance()
    host = createUnityHost(vi.fn().mockResolvedValue(instance))
    const page = slot()
    const detach = host.attach(page)
    await flush()

    detach()
    host.attach(page)
    await flush()

    expect(messages(instance)).toEqual([])
  })

  it('installs the bridge listener once and delivers each event once per subscriber', async () => {
    const addListener = vi.spyOn(HTMLCanvasElement.prototype, 'addEventListener')
    host = createUnityHost(vi.fn().mockResolvedValue(fakeInstance()))
    const page = slot()
    const received = vi.fn()

    for (let i = 0; i < 5; i++) {
      const unsubscribe = host.subscribe(received)
      const detach = host.attach(page)
      unsubscribe()
      detach()
    }
    const unsubscribe = host.subscribe(received)
    host.attach(page)
    await flush()

    const canvas = document.querySelector('canvas')!
    canvas.dispatchEvent(new CustomEvent(UNITY_EVENT_NAME, { detail: { type: 'ready', payload: '' } }))

    expect(addListener.mock.calls.filter(([type]) => type === UNITY_EVENT_NAME)).toHaveLength(1)
    expect(received).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('quits the instance and removes the canvas only on destroy', async () => {
    const instance = fakeInstance()
    const create = vi.fn().mockResolvedValue(instance)
    host = createUnityHost(create)
    host.attach(slot())
    await flush()

    await host.destroy()

    expect(instance.Quit).toHaveBeenCalledTimes(1)
    expect(document.querySelectorAll('canvas')).toHaveLength(0)
    expect(host.getStatus()).toEqual({ kind: 'idle' })
  })

  it('quits an instance that finishes loading after destroy', async () => {
    const instance = fakeInstance()
    let finish: (value: UnityInstance) => void = () => {}
    host = createUnityHost(vi.fn(() => new Promise<UnityInstance>((resolve) => (finish = resolve))))
    host.attach(slot())

    await host.destroy()
    finish(instance)
    await flush()

    expect(instance.Quit).toHaveBeenCalledTimes(1)
  })

  it('reports a load error and retries on the next attach', async () => {
    const instance = fakeInstance()
    const create = vi.fn().mockRejectedValueOnce(new Error('Failed to load loader')).mockResolvedValueOnce(instance)
    host = createUnityHost(create)

    const detach = host.attach(slot())
    await flush()
    expect(host.getStatus()).toEqual({ kind: 'error', message: 'Failed to load loader' })

    detach()
    host.attach(slot())
    await flush()
    expect(create).toHaveBeenCalledTimes(2)
    expect(host.getStatus()).toEqual({ kind: 'running' })
  })
})
