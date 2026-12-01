import { ApiError } from '../api/client'

// Login and registration form rules and error messages (docs/development-plan.md, M4 "Auth UI").
// They mirror the API (contract §4): a valid email and a password of 8–128 characters. The server
// stays authoritative; its 422 is mapped to the same messages.

export type Mode = 'login' | 'register'
export type FieldErrors = { email?: string; password?: string; form?: string }

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 128
export const MESSAGES = {
  emailMissing: 'Enter your email address.',
  emailInvalid: 'Enter a valid email address.',
  passwordMissing: 'Enter your password.',
  passwordLength: `Password must be ${PASSWORD_MIN}–${PASSWORD_MAX} characters.`,
  invalidCredentials: 'Invalid email or password.',
  emailTaken: 'This email is already registered. Log in instead?',
  originRejected: 'The server refused the request. Open the app at its usual address and try again.',
  unreachable: "Can't reach the server. Try again in a moment.",
}

export function validateCredentials(email: string, password: string): FieldErrors {
  const errors: FieldErrors = {}
  const trimmed = email.trim()
  if (!trimmed) errors.email = MESSAGES.emailMissing
  else if (!EMAIL_PATTERN.test(trimmed)) errors.email = MESSAGES.emailInvalid
  if (!password) errors.password = MESSAGES.passwordMissing
  else if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    errors.password = MESSAGES.passwordLength
  }
  return errors
}

export function errorsFromApi(mode: Mode, error: unknown): FieldErrors {
  if (!(error instanceof ApiError)) return { form: MESSAGES.unreachable }
  if (error.status === 401 && mode === 'login') return { form: MESSAGES.invalidCredentials }
  if (error.status === 409 && mode === 'register') return { email: MESSAGES.emailTaken }
  if (error.status === 403) return { form: MESSAGES.originRejected }
  if (error.status === 422) {
    const fields = new Set(validationFields(error.body))
    const errors: FieldErrors = {}
    if (fields.has('email')) errors.email = MESSAGES.emailInvalid
    if (fields.has('password')) errors.password = MESSAGES.passwordLength
    return Object.keys(errors).length > 0 ? errors : { form: MESSAGES.unreachable }
  }
  return { form: MESSAGES.unreachable }
}

/** Field names from FastAPI's 422 body: detail[].loc = ["body", "<field>", ...]. */
function validationFields(body: unknown): string[] {
  const detail = (body as { detail?: unknown } | null)?.detail
  if (!Array.isArray(detail)) return []
  return detail.flatMap((item: unknown) => {
    const loc = (item as { loc?: unknown } | null)?.loc
    return Array.isArray(loc) && typeof loc[1] === 'string' ? [loc[1]] : []
  })
}
