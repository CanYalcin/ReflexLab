import { describe, expect, it } from 'vitest'

import { ApiError } from '../api/client'
import { busyMessage, errorsFromApi, MESSAGES, rateLimitedMessage, validateCredentials } from './credentials'
import { DEFAULT_AFTER_LOGIN, redirectTarget } from './redirect'

describe('validateCredentials', () => {
  it('accepts a valid email and password', () => {
    expect(validateCredentials(' ada@example.com ', 'correct horse')).toEqual({})
  })

  it.each([
    ['', 'correct horse', { email: MESSAGES.emailMissing }],
    ['ada', 'correct horse', { email: MESSAGES.emailInvalid }],
    ['ada@example.com', '', { password: MESSAGES.passwordMissing }],
    ['ada@example.com', 'short', { password: MESSAGES.passwordLength }],
    ['ada@example.com', 'x'.repeat(129), { password: MESSAGES.passwordLength }],
  ])('rejects %j / %j', (email, password, expected) => {
    expect(validateCredentials(email, password)).toEqual(expected)
  })

  it('accepts the password length boundaries', () => {
    expect(validateCredentials('ada@example.com', 'x'.repeat(8))).toEqual({})
    expect(validateCredentials('ada@example.com', 'x'.repeat(128))).toEqual({})
  })
})

describe('errorsFromApi', () => {
  const validation = (...fields: string[]) =>
    new ApiError(422, { detail: fields.map((field) => ({ loc: ['body', field], msg: 'bad', type: 'x' })) })

  it.each([
    ['login', new ApiError(401, null), { form: MESSAGES.invalidCredentials }],
    ['register', new ApiError(409, null), { email: MESSAGES.emailTaken }],
    ['login', validation('email'), { email: MESSAGES.emailInvalid }],
    ['register', validation('email', 'password'), { email: MESSAGES.emailInvalid, password: MESSAGES.passwordLength }],
    ['login', new ApiError(403, null), { form: MESSAGES.originRejected }],
    ['login', new ApiError(500, null), { form: MESSAGES.serverError }],
    ['register', new ApiError(422, { detail: 'not a list' }), { form: MESSAGES.serverError }],
    ['login', new ApiError(502, null), { form: MESSAGES.unreachable }],
    ['login', new ApiError(504, null), { form: MESSAGES.unreachable }],
    ['register', new TypeError('Failed to fetch'), { form: MESSAGES.unreachable }],
    ['login', new DOMException('Request timed out', 'TimeoutError'), { form: MESSAGES.unreachable }],
  ] as const)('maps a %s error', (mode, error, expected) => {
    expect(errorsFromApi(mode, error)).toEqual(expected)
  })

  it('explains a cold start when the server cannot be reached', () => {
    expect(MESSAGES.unreachable).toMatch(/starting up after a period of inactivity/)
  })

  describe('429 rate limit (M7.2)', () => {
    it.each(['login', 'register'] as const)('%s: says when to try again, from Retry-After', (mode) => {
      expect(errorsFromApi(mode, new ApiError(429, { detail: 'x' }, 600))).toEqual({
        form: 'Too many attempts. Try again in 10 minutes.',
      })
    })

    it('without Retry-After, asks to wait a while', () => {
      expect(errorsFromApi('login', new ApiError(429, null))).toEqual({
        form: 'Too many attempts. Wait a while, then try again.',
      })
    })

    it('never mentions the email, the account or the password', () => {
      for (const seconds of [null, 1, 45, 900]) {
        expect(rateLimitedMessage(seconds)).not.toMatch(/email|account|password|registered|exist/i)
      }
    })

    it('is never an authentication failure message', () => {
      expect(errorsFromApi('login', new ApiError(429, null, 30)).form).not.toBe(MESSAGES.invalidCredentials)
    })
  })

  describe('503 busy (M7.2)', () => {
    it('says the service is busy and when to try again', () => {
      expect(errorsFromApi('login', new ApiError(503, null, 5))).toEqual({
        form: 'The service is busy or briefly unavailable. Try again in 5 seconds.',
      })
    })

    it('without Retry-After, asks to try again in a moment', () => {
      expect(busyMessage(null)).toBe('The service is busy or briefly unavailable. Try again in a moment.')
      expect(errorsFromApi('register', new ApiError(503, null)).form).toBe(busyMessage(null))
    })
  })
})

describe('redirectTarget', () => {
  it.each([
    [{ from: '/history' }, '/history'],
    [{ from: '/play?x=1' }, '/play?x=1'],
    [null, DEFAULT_AFTER_LOGIN],
    [{}, DEFAULT_AFTER_LOGIN],
    [{ from: 'https://evil.example' }, DEFAULT_AFTER_LOGIN],
    [{ from: '//evil.example' }, DEFAULT_AFTER_LOGIN],
    [{ from: '/login' }, DEFAULT_AFTER_LOGIN],
    [{ from: '/register?x' }, DEFAULT_AFTER_LOGIN],
  ])('%j -> %s', (state, expected) => {
    expect(redirectTarget(state)).toBe(expected)
  })
})
