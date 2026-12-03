// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { checkApiOrigin, DEPLOY_TARGETS, preflight, workerSecretsJson, type DeployTarget } from './deployConfig.ts'
import type { UnityReleasePin } from './unityRelease.ts'

// Fake, test-only values with recognisable markers.
const FAKE_SECRET = 'FAKE-proxy-secret-for-tests-0123456789abcdef'
const FAKE_TOKEN = 'FAKE-cloudflare-token-for-tests'
const FAKE_ACCOUNT = '0123456789abcdef0123456789abcdef'
const PRODUCTION_ORIGIN = 'https://reflextest-api.onrender.com'
const PREVIEW_ORIGIN = 'https://reflextest-api-preview.onrender.com'

const PINNED: UnityReleasePin = {
  schemaVersion: 1,
  status: 'pinned',
  repository: 'CanYalcin/ReflexLab',
  tag: 'unity-build-v1',
  assets: [], // preflight only checks the status; validatePin covers the assets
}
const UNCONFIGURED: UnityReleasePin = { schemaVersion: 1, status: 'unconfigured', repository: 'CanYalcin/ReflexLab', tag: null, assets: [] }

function env(target: DeployTarget, changes: Record<string, string | undefined> = {}) {
  return {
    ENABLE_DEPLOYMENT: 'true',
    GITHUB_REPOSITORY: 'CanYalcin/ReflexLab',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: target === 'production' ? 'push' : 'workflow_dispatch',
    API_ORIGIN: target === 'production' ? PRODUCTION_ORIGIN : PREVIEW_ORIGIN,
    PROXY_AUTH_SECRET: FAKE_SECRET,
    CLOUDFLARE_API_TOKEN: FAKE_TOKEN,
    CLOUDFLARE_ACCOUNT_ID: FAKE_ACCOUNT,
    ...changes,
  }
}

describe('preflight', () => {
  it.each<DeployTarget>(['production', 'preview'])('lets a fully configured %s deployment run', (target) => {
    expect(preflight(target, env(target), PINNED)).toEqual([])
  })

  it.each<[DeployTarget, string | undefined]>([
    ['production', undefined],
    ['production', ''],
    ['production', 'TRUE'],
    ['production', 'yes'],
    ['production', '1'],
    ['preview', undefined],
    ['preview', 'false'],
  ])('keeps %s disabled unless the enable flag is exactly "true" (got %j)', (target, flag) => {
    const errors = preflight(target, env(target, { ENABLE_DEPLOYMENT: flag }), PINNED)
    expect(errors.join()).toContain(`${DEPLOY_TARGETS[target].enableVariable} is not "true"`)
  })

  it.each<DeployTarget>(['production', 'preview'])('refuses %s from any branch but main', (target) => {
    for (const ref of ['refs/heads/m7/deployment-tooling', 'refs/pull/14/merge', 'refs/tags/v1']) {
      expect(preflight(target, env(target, { GITHUB_REF: ref }), PINNED).join()).toContain('only refs/heads/main deploys')
    }
  })

  it('refuses production on pull requests and manual runs: it deploys only after CI on a push to main', () => {
    for (const event of ['pull_request', 'pull_request_target', 'workflow_dispatch', 'schedule']) {
      expect(preflight('production', env('production', { GITHUB_EVENT_NAME: event }), PINNED).join()).toContain('only on "push" events')
    }
  })

  it('refuses the preview on anything but a manual run', () => {
    for (const event of ['push', 'pull_request', 'schedule']) {
      expect(preflight('preview', env('preview', { GITHUB_EVENT_NAME: event }), PINNED).join()).toContain('only on "workflow_dispatch" events')
    }
  })

  it('refuses a fork', () => {
    expect(preflight('production', env('production', { GITHUB_REPOSITORY: 'someone/ReflexLab' }), PINNED).join()).toContain('not a fork')
  })

  it('refuses an unconfigured Unity pin, and passes on a pin read error', () => {
    expect(preflight('production', env('production'), UNCONFIGURED).join()).toContain('pin is unconfigured')
    expect(preflight('production', env('production'), new Error('unity-release.json is invalid')).join()).toContain('unity-release.json is invalid')
  })

  it.each<[string, Record<string, string | undefined>, RegExp]>([
    ['a missing proxy secret', { PROXY_AUTH_SECRET: undefined }, /PROXY_AUTH_SECRET .* is missing/],
    ['a short proxy secret', { PROXY_AUTH_SECRET: 'FAKE-short' }, /shorter than 32/],
    ['a missing Cloudflare token', { CLOUDFLARE_API_TOKEN: '' }, /CLOUDFLARE_API_TOKEN \(secret of the GitHub Environment "production", its own per-Worker token\) is missing/],
    ['a malformed account ID', { CLOUDFLARE_ACCOUNT_ID: 'FAKE-account' }, /CLOUDFLARE_ACCOUNT_ID/],
  ])('refuses %s', (_, changes, message) => {
    expect(preflight('production', env('production', changes), PINNED).join('\n')).toMatch(message)
  })

  it('never puts a secret value into a message, however it fails', () => {
    const everythingWrong = {
      ENABLE_DEPLOYMENT: 'nope',
      GITHUB_REPOSITORY: 'x/y',
      GITHUB_REF: 'refs/heads/x',
      GITHUB_EVENT_NAME: 'pull_request',
      API_ORIGIN: `http://user:${FAKE_SECRET}@evil.example`,
      PROXY_AUTH_SECRET: 'FAKE-short-secret',
      CLOUDFLARE_API_TOKEN: '',
      CLOUDFLARE_ACCOUNT_ID: FAKE_TOKEN,
    }
    const text = preflight('production', everythingWrong, UNCONFIGURED).join('\n')
    for (const marker of ['FAKE-proxy', 'FAKE-short-secret', FAKE_TOKEN, 'evil.example']) expect(text).not.toContain(marker)
  })
})

describe('checkApiOrigin', () => {
  it.each<[DeployTarget, string | undefined, RegExp]>([
    ['production', undefined, /API_ORIGIN \(variable of the GitHub Environment "production"\) is missing/],
    ['production', '', /is missing/],
    ['production', 'http://reflextest-api.onrender.com', /exactly an https:\/\/ origin/],
    ['production', 'https://reflextest-api.onrender.com/api', /exactly an https:\/\/ origin/],
    ['production', 'not a url', /exactly an https:\/\/ origin/],
    ['production', 'https://reflextest.canyalcin.work', /must be the Render service/],
    ['production', 'https://reflextest-preview.example.workers.dev', /must be the Render service/],
    ['production', 'https://evil.example', /must be the Render service/],
    ['production', PREVIEW_ORIGIN, /must not be a preview Render service/],
    ['preview', PRODUCTION_ORIGIN, /never production/],
    ['preview', 'https://reflextest-api-preview.example', /must be the Render service/],
  ])('%s refuses %j', (target, value, message) => {
    expect(checkApiOrigin(target, value).join('\n')).toMatch(message)
  })

  it('accepts each environment its own Render service (a trailing slash too)', () => {
    expect(checkApiOrigin('production', PRODUCTION_ORIGIN)).toEqual([])
    expect(checkApiOrigin('production', `${PRODUCTION_ORIGIN}/`)).toEqual([])
    expect(checkApiOrigin('preview', PREVIEW_ORIGIN)).toEqual([])
    expect(checkApiOrigin('preview', 'https://reflextest-api-preview-x1y2.onrender.com')).toEqual([]) // Render's suffix
  })
})

describe('DEPLOY_TARGETS', () => {
  it('maps each target to its own Worker, Wrangler environment and GitHub Environment', () => {
    expect(DEPLOY_TARGETS.production).toMatchObject({ worker: 'reflextest', wranglerEnv: '', githubEnvironment: 'production' })
    expect(DEPLOY_TARGETS.preview).toMatchObject({ worker: 'reflextest-preview', wranglerEnv: 'preview', githubEnvironment: 'preview' })
  })
})

describe('workerSecretsJson', () => {
  it('writes the Worker secret as JSON (no $VAR expansion as in a .env file)', () => {
    expect(JSON.parse(workerSecretsJson({ PROXY_AUTH_SECRET: FAKE_SECRET }))).toEqual({ PROXY_AUTH_SECRET: FAKE_SECRET })
  })

  it('refuses a missing or weak secret, without echoing it', () => {
    expect(() => workerSecretsJson({ PROXY_AUTH_SECRET: 'FAKE-short' })).toThrow(/missing or invalid/)
    expect(() => workerSecretsJson({ PROXY_AUTH_SECRET: 'FAKE-short' })).not.toThrow(/FAKE-short/)
  })
})
