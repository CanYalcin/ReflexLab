import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import type { SubmitOutcome } from '../api/sessions'
import type { AuthState } from '../auth/authStore'
import type { GameEvent } from '../game/bridge'
import { STORAGE_KEY, type KeyValueStorage } from '../game/pendingSubmission'
import { createPlaySessionStore } from '../game/playSession'
import { PlayPage } from './PlayPage'

// The page mounts the real UnityGame; keep its loader pending so no script is injected.
vi.mock('../game/unityLoader', () => ({ createUnity: vi.fn(() => new Promise(() => {})) }))

const ID = '7f1c2b9e-4a7d-4e38-9b6a-2f3c1d0e5a11'
const ADA = { id: '11111111-1111-4111-8111-111111111111', email: 'ada@example.com', createdAt: '' }
const result = {
  schemaVersion: 1,
  attempts: [1, 2, 3, 4, 5].map((index) => ({ index, outcome: 'valid', reactionMs: 240, delayMs: 1500 })),
}

function setup({
  auth = { status: 'authenticated', user: ADA },
  stored = null,
  submit = async () => ({ kind: 'saved' }),
}: {
  auth?: AuthState
  stored?: Record<string, unknown> | null
  submit?: () => Promise<SubmitOutcome>
} = {}) {
  let emit: (event: GameEvent) => void = () => {}
  const map = new Map<string, string>()
  if (stored) map.set(STORAGE_KEY, JSON.stringify(stored))
  const storage: KeyValueStorage = {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => void map.set(key, value),
    remove: (key) => void map.delete(key),
  }
  const store = createPlaySessionStore({
    host: {
      subscribe: (listener) => {
        emit = listener
        return () => {}
      },
      sendMessage: vi.fn(() => true),
    },
    auth: {
      getState: () => auth,
      subscribe: () => () => {},
      markAnonymous: vi.fn(),
      load: vi.fn(async () => {}),
    },
    submit: vi.fn(submit),
    storage,
    newId: () => ID,
    sleep: () => new Promise(() => {}),
  })
  store.start()
  render(
    <MemoryRouter>
      <PlayPage store={store} />
    </MemoryRouter>,
  )
  return { emit: (event: GameEvent) => emit(event), map }
}

const game = () => document.querySelector('.unity-game')
const status = () => screen.getByTestId('save-status')
const stored = (changes: Record<string, unknown> = {}) => ({
  id: ID,
  result,
  ownerId: ADA.id,
  state: 'pending',
  ...changes,
})

describe('play page', () => {
  it('shows the game when there is no result', () => {
    setup()

    expect(game()).not.toBeNull()
    expect(screen.queryByTestId('session-result')).not.toBeInTheDocument()
  })

  it('saves an authenticated player’s result automatically', async () => {
    const { emit } = setup()

    emit({ type: 'sessionCompleted', payload: result })

    expect(await screen.findByText(/Saved to your account\./)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View session' })).toHaveAttribute('href', `/history/${ID}`)
    expect(screen.getByRole('button', { name: 'Play again' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Discard and play again' })).not.toBeInTheDocument()
  })

  it('asks a guest to log in or register to save, with links back to /play', async () => {
    const { emit } = setup({ auth: { status: 'anonymous' } })

    emit({ type: 'sessionCompleted', payload: result })

    expect(await screen.findByText(/to save this result/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'View session' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login')
    expect(screen.getByRole('link', { name: 'register' })).toHaveAttribute('href', '/register')
    expect(screen.getByRole('button', { name: 'Discard and play again' })).toBeInTheDocument()
  })

  it('does not mount the game while a restored submission is unresolved', async () => {
    const { map } = setup({ auth: { status: 'anonymous' }, stored: stored({ ownerId: null }) })

    expect(game()).toBeNull()
    expect(screen.getByTestId('game-hidden')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Discard and play again' }))

    expect(game()).not.toBeNull()
    expect(map.has(STORAGE_KEY)).toBe(false)
  })

  it('shows a restored failed submission with Retry and Discard', () => {
    setup({ stored: stored({ state: 'failed' }) })

    expect(status()).toHaveTextContent('Could not save this result.')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Discard and play again' })).toBeInTheDocument()
  })

  it.each([
    [409, 'belongs to another account', false],
    [422, 'rejected this result as invalid', false],
    [403, 'origin check', true],
    [429, 'Too many requests right now', true],
    [404, 'unexpected answer (HTTP 404)', true],
  ])('explains a rejected %i (Retry offered: %s)', (code, text, retry) => {
    setup({ stored: stored({ state: 'rejected', status: code }) })

    expect(status()).toHaveTextContent(text)
    expect(screen.queryByRole('button', { name: 'Retry' }) !== null).toBe(retry)
    expect(screen.getByRole('button', { name: 'Discard and play again' })).toBeInTheDocument()
  })

  it('tells an unavailable server apart from a logged-out user', () => {
    setup({ auth: { status: 'unavailable' }, stored: stored() })

    expect(status()).toHaveTextContent("Can't reach the server")
    expect(status()).toHaveTextContent('starting up after a period of inactivity')
    expect(screen.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })

  it('explains that the login check before saving can take up to a minute', () => {
    setup({ auth: { status: 'unknown' }, stored: stored() })

    expect(status()).toHaveTextContent('Checking your login before saving…')
    expect(status()).toHaveTextContent('up to a minute')
    // Nothing is offered that could drop or resend the result while waiting.
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
  })

  it('says when a result belongs to another account', () => {
    setup({ stored: stored({ ownerId: '22222222-2222-4222-8222-222222222222' }) })

    expect(status()).toHaveTextContent('played with a different account')
  })

  it('shows the invalid-result error with Play again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { emit } = setup()

    emit({ type: 'sessionCompleted', payload: { schemaVersion: 1, attempts: [] } })

    expect(await screen.findByRole('alert')).toHaveTextContent('invalid result')
    expect(screen.getByRole('button', { name: 'Play again' })).toBeInTheDocument()
  })

  it('shows the timing disclaimer below the game', () => {
    setup()
    expect(screen.getByText(/measured with your browser's clock/)).toHaveTextContent('not laboratory-grade')
  })

  it('keeps the timing disclaimer while a restored result hides the game', () => {
    setup({ auth: { status: 'anonymous' }, stored: stored({ ownerId: null }) })
    expect(screen.getByText(/measured with your browser's clock/)).toBeInTheDocument()
  })

  it('presents the result as figures and labelled outcome chips', async () => {
    const mixed = {
      schemaVersion: 1,
      attempts: [
        { index: 1, outcome: 'valid', reactionMs: 241, delayMs: 2310 },
        { index: 2, outcome: 'false_start', reactionMs: null, delayMs: 1875 },
        { index: 3, outcome: 'valid', reactionMs: 263, delayMs: 3120 },
        { index: 4, outcome: 'timeout', reactionMs: null, delayMs: 1450 },
        { index: 5, outcome: 'valid', reactionMs: 228, delayMs: 2790 },
      ],
    }
    const { emit } = setup()
    emit({ type: 'sessionCompleted', payload: mixed })

    const card = await screen.findByRole('region', { name: 'Session result' })
    const figure = (term: string) => within(card).getByText(term, { selector: 'dt' }).nextElementSibling
    expect(figure('Average')).toHaveTextContent('244 ms')
    expect(figure('Best')).toHaveTextContent('228 ms')
    expect(figure('Valid')).toHaveTextContent('3/5')

    const chips = Array.from(card.querySelectorAll('.outcome'))
    expect(chips.map((chip) => [chip.textContent, chip.className])).toEqual([
      ['Valid', 'outcome outcome-valid'],
      ['Too early', 'outcome outcome-false-start'],
      ['Valid', 'outcome outcome-valid'],
      ['Too slow', 'outcome outcome-timeout'],
      ['Valid', 'outcome outcome-valid'],
    ])
  })

  it('says when no reaction was valid', async () => {
    const { emit } = setup()
    const timeouts = [1, 2, 3, 4, 5].map((index) => ({ index, outcome: 'timeout', reactionMs: null, delayMs: 1500 }))
    emit({ type: 'sessionCompleted', payload: { schemaVersion: 1, attempts: timeouts } })

    expect(await screen.findByText('No valid reactions this time.')).toBeInTheDocument()
  })

  it.each([
    ['saving', () => new Promise<SubmitOutcome>(() => {}), 'save-saving', 'status'],
    ['saved', async (): Promise<SubmitOutcome> => ({ kind: 'saved' }), 'save-saved', 'status'],
    ['rejected', async (): Promise<SubmitOutcome> => ({ kind: 'rejected', status: 422 }), 'save-rejected', 'alert'],
  ] as const)('marks the %s state for styling and assistive technology', async (_label, submit, className, role) => {
    const { emit } = setup({ submit })
    emit({ type: 'sessionCompleted', payload: result })

    await waitFor(() => expect(status()).toHaveClass('save-status', className))
    expect(status()).toHaveAttribute('role', role)
  })
})
