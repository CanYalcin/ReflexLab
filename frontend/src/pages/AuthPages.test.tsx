import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, type InitialEntry } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { authStore } from '../auth/authStore'
import { AuthNav } from '../components/AuthNav'
import { LoginPage, RegisterPage } from './AuthPages'

const ADA = { id: '11111111-1111-4111-8111-111111111111', email: 'ada@example.com', createdAt: '' }

const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const withRetryAfter = (response: Response, seconds: string) => {
  response.headers.set('Retry-After', seconds)
  return response
}

/** Route fetch calls by "METHOD /path"; anything else fails the test. */
function stubApi(routes: Record<string, () => Response | Promise<Response>>) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`
    const handler = routes[key]
    if (!handler) throw new Error(`unexpected request ${key}`)
    return handler()
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function resetAuth(meStatus: 200 | 401 = 401) {
  stubApi({ 'GET /api/auth/me': () => json(meStatus, meStatus === 200 ? ADA : { detail: 'Not authenticated' }) })
  await authStore.load()
}

function renderAt(entry: InitialEntry) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <AuthNav />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/play" element={<h1>Play</h1>} />
        <Route path="/history" element={<h1>History</h1>} />
      </Routes>
    </MemoryRouter>,
  )
}

const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(async () => {
  await resetAuth()
})

describe('login page', () => {
  it('validates on the client before sending anything', async () => {
    const fetchMock = stubApi({})
    renderAt('/login')

    fill('Email', 'not-an-email')
    fill('Password', 'short')
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument()
    expect(screen.getByText('Password must be 8–128 characters.')).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows the API error for wrong credentials', async () => {
    stubApi({ 'POST /api/auth/login': () => json(401, { detail: 'Invalid email or password' }) })
    renderAt('/login')

    fill('Email', 'ada@example.com')
    fill('Password', 'wrong password')
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.')
  })

  it('shows a general error when the server cannot be reached', async () => {
    stubApi({ 'POST /api/auth/login': () => Promise.reject(new TypeError('Failed to fetch')) })
    renderAt('/login')

    fill('Email', 'ada@example.com')
    fill('Password', 'correct horse battery')
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach the server")
  })

  it('explains a cold start when the server cannot be reached', async () => {
    stubApi({ 'POST /api/auth/login': () => json(502, { detail: 'The service is temporarily unavailable.' }) })
    renderAt('/login')

    fill('Email', 'ada@example.com')
    fill('Password', 'correct horse battery')
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/starting up after a period of inactivity/)
  })

  it('shows a rate limit with its wait, without retrying or hinting at the account (429)', async () => {
    const fetchMock = stubApi({
      'POST /api/auth/login': () => withRetryAfter(json(429, { detail: 'Too many attempts. Try again later.' }), '600'),
    })
    renderAt('/login')

    fill('Email', 'ada@example.com')
    fill('Password', 'correct horse battery')
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Too many attempts. Try again in 10 minutes.')
    expect(alert).not.toHaveTextContent(/Invalid email or password|registered/)
    expect(fetchMock).toHaveBeenCalledTimes(1) // never repeated automatically
    expect(screen.getByRole('button', { name: 'Log in' })).toBeEnabled() // the user decides when
  })

  it('shows a busy service as temporary, not as wrong credentials (503)', async () => {
    stubApi({
      'POST /api/auth/login': () => withRetryAfter(json(503, { detail: 'The service is busy. Try again in a moment.' }), '5'),
    })
    renderAt('/login')

    fill('Email', 'ada@example.com')
    fill('Password', 'correct horse battery')
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The service is busy or briefly unavailable. Try again in 5 seconds.')
    expect(alert).not.toHaveTextContent('Invalid email or password')
    expect(authStore.getState()).toEqual({ status: 'anonymous' }) // the auth state is untouched
  })

  it('sends the trimmed email and redirects back to the previous page', async () => {
    const fetchMock = stubApi({ 'POST /api/auth/login': () => json(200, ADA) })
    renderAt({ pathname: '/login', state: { from: '/history' } })

    fill('Email', '  ada@example.com ')
    fill('Password', 'correct horse battery')
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByRole('heading', { name: 'History' })).toBeInTheDocument()
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(init.body as string)).toEqual({ email: 'ada@example.com', password: 'correct horse battery' })
    expect(screen.getByText('ada@example.com')).toBeInTheDocument()
  })

  it('redirects to /play when there is no previous page', async () => {
    stubApi({ 'POST /api/auth/login': () => json(200, ADA) })
    renderAt('/login')

    fill('Email', 'ada@example.com')
    fill('Password', 'correct horse battery')
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByRole('heading', { name: 'Play' })).toBeInTheDocument()
  })

  it('keeps the redirect target when switching to registration', async () => {
    stubApi({ 'POST /api/auth/register': () => json(201, ADA) })
    renderAt({ pathname: '/login', state: { from: '/history' } })

    const switchLine = screen.getByText(/No account yet/)
    fireEvent.click(within(switchLine).getByRole('link', { name: 'Register' }))
    fill('Email', 'ada@example.com')
    fill('Password', 'correct horse battery')
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByRole('heading', { name: 'History' })).toBeInTheDocument()
  })
})

describe('register page', () => {
  it('shows the registration rate limit with the same generic text (429)', async () => {
    const fetchMock = stubApi({
      'POST /api/auth/register': () => withRetryAfter(json(429, { detail: 'Too many attempts. Try again later.' }), '3600'),
    })
    renderAt('/register')

    fill('Email', 'ada@example.com')
    fill('Password', 'correct horse battery')
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts. Try again in 60 minutes.')
    expect(screen.queryByText(/already registered/)).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shows a taken email next to the field', async () => {
    stubApi({ 'POST /api/auth/register': () => json(409, { detail: 'Email already registered' }) })
    renderAt('/register')

    fill('Email', 'ada@example.com')
    fill('Password', 'correct horse battery')
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByText(/already registered/)).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true')
  })

  it('maps a 422 to the affected field', async () => {
    stubApi({
      'POST /api/auth/register': () =>
        json(422, { detail: [{ loc: ['body', 'email'], msg: 'value is not a valid email address', type: 'value_error' }] }),
    })
    renderAt('/register')

    fill('Email', 'ada@example.co')
    fill('Password', 'correct horse battery')
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument()
  })

  it('sends an authenticated visitor to /play', async () => {
    await resetAuth(200)
    renderAt('/register')

    expect(await screen.findByRole('heading', { name: 'Play' })).toBeInTheDocument()
  })
})

describe('header auth area', () => {
  it('shows log in and register links for anonymous users, pointing back to the page', async () => {
    renderAt('/history')

    fireEvent.click(screen.getByRole('link', { name: 'Log in' }))
    stubApi({ 'POST /api/auth/login': () => json(200, ADA) })
    fill('Email', 'ada@example.com')
    fill('Password', 'correct horse battery')
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByRole('heading', { name: 'History' })).toBeInTheDocument()
  })

  it('shows the email and logs out', async () => {
    await resetAuth(200)
    stubApi({ 'POST /api/auth/logout': () => json(204, null) })
    renderAt('/history')

    expect(screen.getByText('ada@example.com')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))

    expect(await screen.findByRole('link', { name: 'Log in' })).toBeInTheDocument()
  })

  it('keeps the login and says so when logout fails', async () => {
    await resetAuth(200)
    stubApi({ 'POST /api/auth/logout': () => Promise.reject(new TypeError('Failed to fetch')) })
    renderAt('/history')

    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't log out")
    expect(screen.getByText('ada@example.com')).toBeInTheDocument()
  })

  it('shows an unavailable server with a retry, not as logged out', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    stubApi({ 'GET /api/auth/me': () => json(503, { detail: 'unavailable' }) })
    await authStore.load()
    renderAt('/history')

    expect(screen.getByText("Can't reach the server.")).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument()

    stubApi({ 'GET /api/auth/me': () => json(200, ADA) })
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('ada@example.com')).toBeInTheDocument()
  })
})

describe('session-expired notice (D25)', () => {
  const NOTICE = 'Your session has expired. Log in again to continue.'

  it('explains an expired session on the login page, and the next login clears it', async () => {
    await resetAuth(200)
    authStore.markAnonymous() // a request made while logged in answered 401
    renderAt({ pathname: '/login', state: { from: '/history' } })

    expect(screen.getByRole('status')).toHaveTextContent(NOTICE)

    stubApi({ 'POST /api/auth/login': () => json(200, ADA) })
    fill('Email', 'ada@example.com')
    fill('Password', 'correct horse battery')
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByRole('heading', { name: 'History' })).toBeInTheDocument()
    expect(authStore.getState()).toEqual({ status: 'authenticated', user: ADA })
  })

  it('is not shown on the register page', async () => {
    await resetAuth(200)
    authStore.markAnonymous()
    renderAt('/register')

    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
  })

  it('is not shown after a startup 401 (a guest or a cookie that was already gone)', () => {
    renderAt('/login') // beforeEach: /api/auth/me answered 401

    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
  })

  it('is not shown after a deliberate logout', async () => {
    await resetAuth(200)
    stubApi({ 'POST /api/auth/logout': () => json(204, null) })
    renderAt('/history')

    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
    fireEvent.click(await screen.findByRole('link', { name: 'Log in' }))

    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument()
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
  })
})
