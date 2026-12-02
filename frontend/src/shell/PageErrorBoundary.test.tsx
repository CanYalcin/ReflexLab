import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { App } from '../App'
import { setAuth } from '../test/api'

// /play mounts the Unity game; keep its loader pending so no script is injected.
vi.mock('../game/unityLoader', () => ({ createUnity: vi.fn(() => new Promise(() => {})) }))

// The catch-all page throws, standing in for any page that fails to render.
vi.mock('../pages/NotFoundPage', () => ({
  NotFoundPage: () => {
    throw new Error('internal detail: SELECT * FROM users')
  },
}))

function renderBroken() {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  return render(
    <MemoryRouter initialEntries={['/broken']}>
      <App />
    </MemoryRouter>,
  )
}

describe('page error boundary', () => {
  it('shows a friendly fallback without any error details', async () => {
    await setAuth('anonymous')
    renderBroken()

    const fallback = screen.getByRole('alert')
    expect(within(fallback).getByRole('heading', { level: 1, name: 'Something went wrong' })).toBeInTheDocument()
    expect(within(fallback).getByRole('button', { name: 'Reload page' })).toBeInTheDocument()
    expect(within(fallback).getByRole('link', { name: 'Go to the dashboard' })).toHaveAttribute('href', '/')
    expect(screen.queryByText(/internal detail|SELECT/)).not.toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('Something went wrong · ReflexTest'))
  })

  it('logs the error to the console only', async () => {
    await setAuth('anonymous')
    renderBroken()

    expect(console.error).toHaveBeenCalledWith(
      '[App] The page failed to render',
      expect.objectContaining({ message: 'internal detail: SELECT * FROM users' }),
      expect.anything(),
    )
  })

  it('keeps the header usable and resets when navigating away', async () => {
    await setAuth('anonymous')
    renderBroken()

    const header = screen.getByRole('banner')
    expect(within(header).getByRole('combobox', { name: 'Theme' })).toBeEnabled()
    fireEvent.click(within(header).getByRole('link', { name: 'Play' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Play' })).toBeInTheDocument()
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument()
  })

  it('recovers through its own dashboard link', async () => {
    await setAuth('anonymous')
    renderBroken()

    fireEvent.click(screen.getByRole('link', { name: 'Go to the dashboard' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'ReflexTest' })).toBeInTheDocument()
  })
})
