import { useSyncExternalStore } from 'react'

// Theme choice (D25, docs/architecture.md section 9). "system" follows prefers-color-scheme;
// "light" and "dark" override it through data-theme on <html>, which index.css turns into
// color-scheme (and so every light-dark() token). The choice is the only localStorage entry: a
// display preference, never session data or a credential. index.html applies a stored choice
// before the first paint with the same key and values.

export type ThemeChoice = 'system' | 'light' | 'dark'

export const THEME_STORAGE_KEY = 'reflexlab-theme'

const isOverride = (value: unknown): value is 'light' | 'dark' => value === 'light' || value === 'dark'

/** Reads localStorage lazily: merely touching it can throw when storage is blocked. */
const browserStorage = (): Storage => window.localStorage

export function createThemeStore(
  getStorage: () => Storage = browserStorage,
  root: HTMLElement = document.documentElement,
) {
  const listeners = new Set<() => void>()

  const read = (): ThemeChoice => {
    try {
      const stored = getStorage().getItem(THEME_STORAGE_KEY)
      return isOverride(stored) ? stored : 'system'
    } catch {
      return 'system' // blocked or unavailable storage: follow the system, no error shown
    }
  }

  const apply = (next: ThemeChoice) => {
    if (next === 'system') delete root.dataset.theme
    else root.dataset.theme = next
    // Keep the head script's pre-CSS hint in step (it only matters before the stylesheet loads).
    const meta = root.ownerDocument.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')
    if (meta) meta.content = next === 'system' ? 'light dark' : next
  }

  let choice = read()
  apply(choice) // agrees with the head script; also corrects an invalid stored value

  return {
    getChoice: (): ThemeChoice => choice,

    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    /** Applies at once, without a reload. If storage fails, it still applies for this page. */
    setChoice(next: ThemeChoice): void {
      try {
        const storage = getStorage()
        if (next === 'system') storage.removeItem(THEME_STORAGE_KEY)
        else storage.setItem(THEME_STORAGE_KEY, next)
      } catch {
        // Not persisted (blocked storage); the choice still holds until the page is reloaded.
      }
      choice = next
      // Switch instantly: without this, elements with hover transitions (buttons) would fade
      // from the old theme's colours while everything else has already changed.
      root.classList.add('theme-switching')
      apply(next)
      requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')))
      listeners.forEach((listener) => listener())
    },
  }
}

export type ThemeStore = ReturnType<typeof createThemeStore>

/** The page-lifetime theme store used by the app. */
export const themeStore = createThemeStore()

export function useThemeChoice(store: ThemeStore = themeStore): ThemeChoice {
  return useSyncExternalStore(store.subscribe, store.getChoice)
}
