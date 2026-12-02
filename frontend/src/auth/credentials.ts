import { ApiError } from '../api/client'
import { formatWait } from '../format'

// Login and registration form rules and error messages (docs/development-plan.md, M4 "Auth UI").
// They mirror the API (contract §4): a valid email and a password of 8–128 characters. The server
// stays authoritative; its 422 is mapped to the same messages. A failed submit is never repeated
// automatically: the user decides when to try again (429 and 503 say when, from Retry-After).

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
  /** Network error, timeout, 502 or 504: often the API waking up after inactivity (D26). */
  unreachable:
    "Can't reach the server. It may be starting up after a period of inactivity, which can take up to a minute. Try again in a moment.",
  serverError: 'Something went wrong on the server. Try again in a moment.',
}

/** 429 (M7.2): the same text whether or not the account exists. */
export function rateLimitedMessage(retryAfterSeconds: number | null): string {
  return retryAfterSeconds === null
    ? 'Too many attempts. Wait a while, then try again.'
    : `Too many attempts. Try again in ${formatWait(retryAfterSeconds)}.`
}

/** 503: the API's password hashing is at capacity (M7.2), or the service is briefly unavailable. */
export function busyMessage(retryAfterSeconds: number | null): string {
  return `The service is busy or briefly unavailable. Try again in ${formatWait(retryAfterSeconds ?? 0)}.`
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
    return Object.keys(errors).length > 0 ? errors : { form: MESSAGES.serverError }
  }
  if (error.status === 429) return { form: rateLimitedMessage(error.retryAfterSeconds) }
  if (error.status === 503) return { form: busyMessage(error.retryAfterSeconds) }
  if (error.status === 502 || error.status === 504) return { form: MESSAGES.unreachable }
  return { form: MESSAGES.serverError }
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
