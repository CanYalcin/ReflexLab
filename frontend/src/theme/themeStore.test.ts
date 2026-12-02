import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import indexHtml from '../../index.html?raw'
import { createThemeStore, THEME_STORAGE_KEY } from './themeStore'

const root = document.documentElement

function resetDocument() {
  localStorage.clear()
  delete root.dataset.theme
  document.head.querySelector('meta[name="color-scheme"]')?.remove()
}

/** A storage whose every access throws, like a blocked localStorage. */
const blockedStorage = (): Storage => {
  throw new DOMException('blocked', 'SecurityError')
}

describe('theme store', () => {
  beforeEach(resetDocument)
  afterEach(resetDocument)

  it('defaults to System without a stored choice, leaving the theme to the OS', () => {
    const store = createThemeStore()
    expect(store.getChoice()).toBe('system')
    expect(root.dataset.theme).toBeUndefined()
  })

  it.each(['light', 'dark'] as const)('restores a stored %s choice and applies it', (stored) => {
    localStorage.setItem(THEME_STORAGE_KEY, stored)
    const store = createThemeStore()
    expect(store.getChoice()).toBe(stored)
    expect(root.dataset.theme).toBe(stored)
  })

  it('treats an invalid stored value as System', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'sepia')
    root.dataset.theme = 'sepia'
    const store = createThemeStore()
    expect(store.getChoice()).toBe('system')
    expect(root.dataset.theme).toBeUndefined()
  })

  it('switches in both directions at once, storing Light and Dark and removing the key for System', () => {
    const store = createThemeStore()
    const listener = vi.fn()
    store.subscribe(listener)

    store.setChoice('dark')
    expect(root.dataset.theme).toBe('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')

    store.setChoice('light')
    expect(root.dataset.theme).toBe('light')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')

    store.setChoice('system')
    expect(root.dataset.theme).toBeUndefined()
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()

    expect(listener).toHaveBeenCalledTimes(3)
    expect(store.getChoice()).toBe('system')
  })

  it('switches without transitions, then restores them', async () => {
    const store = createThemeStore()
    store.setChoice('dark')
    expect(root).toHaveClass('theme-switching')

    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(root).not.toHaveClass('theme-switching')
  })

  it('keeps the pre-CSS color-scheme hint in step with the choice', () => {
    const meta = document.createElement('meta')
    meta.name = 'color-scheme'
    meta.content = 'light dark'
    document.head.append(meta)
    const store = createThemeStore()

    store.setChoice('dark')
    expect(meta.content).toBe('dark')
    store.setChoice('system')
    expect(meta.content).toBe('light dark')
  })

  it('falls back to System when storage is blocked, and still applies a choice for the page', () => {
    const store = createThemeStore(blockedStorage)
    expect(store.getChoice()).toBe('system')

    expect(() => store.setChoice('dark')).not.toThrow()
    expect(store.getChoice()).toBe('dark')
    expect(root.dataset.theme).toBe('dark')
  })

  it('stores nothing but the theme key', () => {
    const store = createThemeStore()
    store.setChoice('light')
    expect(Object.keys(localStorage)).toEqual([THEME_STORAGE_KEY])
  })
})

describe('index.html head script', () => {
  const headScript = /<script>([\s\S]*?)<\/script>/.exec(indexHtml)?.[1] ?? ''

  function runHeadScript() {
    // Runs the inline script against the test document, as the browser does before the first paint.
    new Function(headScript)()
  }

  beforeEach(() => {
    resetDocument()
    const meta = document.createElement('meta')
    meta.name = 'color-scheme'
    meta.content = 'light dark'
    document.head.append(meta)
  })
  afterEach(resetDocument)

  it('uses the same storage key as the store', () => {
    expect(headScript).toContain(`'${THEME_STORAGE_KEY}'`)
  })

  it.each(['light', 'dark'] as const)('applies a stored %s choice, agreeing with the store', (stored) => {
    localStorage.setItem(THEME_STORAGE_KEY, stored)
    runHeadScript()
    expect(root.dataset.theme).toBe(stored)
    expect(document.head.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')!.content).toBe(stored)
    expect(createThemeStore().getChoice()).toBe(stored)
  })

  it('leaves System (no attribute) for a missing or invalid value', () => {
    runHeadScript()
    expect(root.dataset.theme).toBeUndefined()
    localStorage.setItem(THEME_STORAGE_KEY, 'sepia')
    runHeadScript()
    expect(root.dataset.theme).toBeUndefined()
  })

  it('does not throw when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    expect(runHeadScript).not.toThrow()
    expect(root.dataset.theme).toBeUndefined()
  })
})
