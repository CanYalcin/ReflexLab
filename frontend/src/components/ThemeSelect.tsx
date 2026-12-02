import { themeStore as defaultStore, useThemeChoice, type ThemeChoice, type ThemeStore } from '../theme/themeStore'

const OPTIONS: { value: ThemeChoice; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

const isThemeChoice = (value: string): value is ThemeChoice => OPTIONS.some((option) => option.value === value)

/** Header theme control (D25): System follows the OS; Light and Dark override it. */
export function ThemeSelect({ store = defaultStore }: { store?: ThemeStore }) {
  const choice = useThemeChoice(store)
  return (
    <label className="theme-select">
      <span className="theme-select-label">Theme</span>
      <select
        value={choice}
        onChange={(event) => {
          if (isThemeChoice(event.target.value)) store.setChoice(event.target.value)
        }}
      >
        {OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}
