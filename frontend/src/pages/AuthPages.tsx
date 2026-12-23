import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router'

import { authStore, useAuth } from '../auth/authStore'
import {
  errorsFromApi,
  PASSWORD_MAX,
  PASSWORD_MIN,
  validateCredentials,
  type FieldErrors,
  type Mode,
} from '../auth/credentials'
import { redirectTarget } from '../auth/redirect'
import { usePageTitle } from '../shell/pageTitle'

export function LoginPage() {
  return <AuthForm mode="login" />
}

export function RegisterPage() {
  return <AuthForm mode="register" />
}

function AuthForm({ mode }: { mode: Mode }) {
  const auth = useAuth()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [submitting, setSubmitting] = useState(false)
  const isLogin = mode === 'login'
  usePageTitle(isLogin ? 'Log in' : 'Register')

  // Logged in (also right after a successful submit): go back to where the user came from.
  if (auth.status === 'authenticated') {
    return <Navigate to={redirectTarget(location.state)} replace />
  }

  // A session that ended while logged in (D25); never after a deliberate logout or for a guest.
  const expired = isLogin && auth.status === 'anonymous' && auth.reason === 'expired'

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const clientErrors = validateCredentials(email, password)
    setErrors(clientErrors)
    if (Object.keys(clientErrors).length > 0) return

    setSubmitting(true)
    try {
      const credentials = { email: email.trim(), password }
      await (isLogin ? authStore.login(credentials) : authStore.register(credentials))
    } catch (error) {
      setErrors(errorsFromApi(mode, error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="auth-page">
      <h1>{isLogin ? 'Log in' : 'Register'}</h1>
      {expired && (
        <p role="status" className="notice">
          Your session has expired. Log in again to continue.
        </p>
      )}
      <form className="auth-form" noValidate onSubmit={(event) => void handleSubmit(event)}>
        {errors.form && (
          <p role="alert" className="form-error">
            {errors.form}
          </p>
        )}
        <Field
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
          error={errors.email}
        />
        <Field
          id="password"
          label="Password"
          type="password"
          autoComplete={isLogin ? 'current-password' : 'new-password'}
          value={password}
          onChange={setPassword}
          error={errors.password}
          hint={isLogin ? undefined : `${PASSWORD_MIN}–${PASSWORD_MAX} characters.`}
        />
        {!isLogin && (
          <p className="field-hint">
            Your email and saved results are stored with your account. See <Link to="/privacy">Privacy</Link>.
          </p>
        )}
        <button type="submit" className="primary" disabled={submitting}>
          {submitting ? 'Please wait…' : isLogin ? 'Log in' : 'Create account'}
        </button>
      </form>
      <p className="auth-switch">
        {isLogin ? 'No account yet? ' : 'Already registered? '}
        {/* Keep the redirect target when switching between the two pages. */}
        <Link to={isLogin ? '/register' : '/login'} state={location.state}>
          {isLogin ? 'Register' : 'Log in'}
        </Link>
      </p>
    </section>
  )
}

type FieldProps = {
  id: string
  label: string
  type: string
  autoComplete: string
  value: string
  onChange: (value: string) => void
  error?: string
  hint?: string
}

function Field({ id, label, type, autoComplete, value, onChange, error, hint }: FieldProps) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ')
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={id}
        type={type}
        autoComplete={autoComplete}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
      />
      {hint && (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
    </div>
  )
}
