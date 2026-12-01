import { describe, expect, it } from 'vitest'

import { ApiError } from '../api/client'
import { errorsFromApi, MESSAGES, validateCredentials } from './credentials'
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
    ['login', new ApiError(500, null), { form: MESSAGES.unreachable }],
    ['register', new TypeError('Failed to fetch'), { form: MESSAGES.unreachable }],
  ] as const)('maps a %s error', (mode, error, expected) => {
    expect(errorsFromApi(mode, error)).toEqual(expected)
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
