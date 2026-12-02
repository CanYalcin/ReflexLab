import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createThemeStore, THEME_STORAGE_KEY } from '../theme/themeStore'
import { ThemeSelect } from './ThemeSelect'

const root = document.documentElement

function reset() {
  localStorage.clear()
  delete root.dataset.theme
}

describe('ThemeSelect', () => {
  beforeEach(reset)
  afterEach(reset)

  it('is a labelled select with System, Light and Dark, System by default', () => {
    render(<ThemeSelect store={createThemeStore()} />)
    const select = screen.getByRole('combobox', { name: 'Theme' })
    expect(select).toHaveValue('system')
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['System', 'Light', 'Dark'])
  })

  it('shows a stored choice', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    render(<ThemeSelect store={createThemeStore()} />)
    expect(screen.getByRole('combobox', { name: 'Theme' })).toHaveValue('dark')
  })

  it('applies each choice immediately, in both directions', () => {
    render(<ThemeSelect store={createThemeStore()} />)
    const select = screen.getByRole('combobox', { name: 'Theme' })

    fireEvent.change(select, { target: { value: 'light' } })
    expect(select).toHaveValue('light')
    expect(root.dataset.theme).toBe('light')

    fireEvent.change(select, { target: { value: 'dark' } })
    expect(select).toHaveValue('dark')
    expect(root.dataset.theme).toBe('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')

    fireEvent.change(select, { target: { value: 'system' } })
    expect(select).toHaveValue('system')
    expect(root.dataset.theme).toBeUndefined()
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
  })

  it('keeps every mounted control in step (one store)', () => {
    const store = createThemeStore()
    render(
      <>
        <ThemeSelect store={store} />
        <ThemeSelect store={store} />
      </>,
    )
    const [first, second] = screen.getAllByRole('combobox', { name: 'Theme' })
    fireEvent.change(first, { target: { value: 'dark' } })
    expect(second).toHaveValue('dark')
  })
})
