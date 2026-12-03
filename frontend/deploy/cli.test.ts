// @vitest-environment node
// The deployment scripts as GitHub Actions runs them: real Node processes (type stripping), with a
// controlled environment. Temporary fixtures only; nothing contacts GitHub or Cloudflare.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it } from 'vitest'

import { RELEASE_ASSETS, sha256 } from './unityRelease.ts'

const FRONTEND = fileURLToPath(new URL('..', import.meta.url))
const FAKE_SECRET = 'FAKE-proxy-secret-for-cli-tests-0123456789'

function run(script: string, args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [`deploy/${script}`, ...args], {
    cwd: FRONTEND,
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', SYSTEMROOT: process.env.SYSTEMROOT ?? '', ...env },
  })
  return { code: result.status, stdout: result.stdout, stderr: result.stderr }
}

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fakeBuild(names: readonly string[] = RELEASE_ASSETS): string {
  const root = join(mkdtempSync(join(tmpdir(), 'reflexlab-cli-')), 'ReflexLab')
  dirs.push(join(root, '..'))
  mkdirSync(join(root, 'Build'), { recursive: true })
  for (const name of names) writeFileSync(join(root, 'Build', name), `payload of ${name}`)
  return root
}

describe('package-unity-release.ts', () => {
  it('prints the pin for a valid build, with sizes and SHA-256', () => {
    const { code, stdout, stderr } = run('package-unity-release.ts', [fakeBuild(), '--tag', 'unity-build-v1', '--unity-version', '6000.3.11f1'])

    expect(code).toBe(0)
    const pin = JSON.parse(stdout)
    expect(pin).toMatchObject({ schemaVersion: 1, status: 'pinned', repository: 'CanYalcin/ReflexLab', tag: 'unity-build-v1', unityVersion: '6000.3.11f1' })
    expect(pin.assets).toEqual(
      RELEASE_ASSETS.map((name) => ({ name, size: `payload of ${name}`.length, sha256: sha256(Buffer.from(`payload of ${name}`)) })),
    )
    expect(stderr).toContain('ReflexLab.wasm.br')
  })

  it('writes the pin to --write', () => {
    const out = join(fakeBuild(), '..', 'pin.json')
    expect(run('package-unity-release.ts', [fakeBuild(), '--tag', 'unity-build-v2', '--write', out]).code).toBe(0)
    expect(JSON.parse(readFileSync(out, 'utf8')).tag).toBe('unity-build-v2')
  })

  it('fails on a missing file or a bad tag', () => {
    const missing = run('package-unity-release.ts', [fakeBuild(RELEASE_ASSETS.slice(1)), '--tag', 'unity-build-v1'])
    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('missing: ReflexLab.loader.js')
    expect(run('package-unity-release.ts', [fakeBuild(), '--tag', 'v1']).code).toBe(1)
  })
})

describe('with the committed pin', () => {
  const fullEnv = {
    ENABLE_DEPLOYMENT: 'true',
    GITHUB_REPOSITORY: 'CanYalcin/ReflexLab',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'push',
    API_ORIGIN: 'https://reflextest-api.onrender.com',
    PROXY_AUTH_SECRET: FAKE_SECRET,
    CLOUDFLARE_API_TOKEN: 'FAKE-token',
    CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  }

  it('deploy-preflight.ts accepts a complete environment and names the pinned release, without printing a secret', () => {
    const { tag } = JSON.parse(readFileSync(join(FRONTEND, 'unity-release.json'), 'utf8'))
    const { code, stdout, stderr } = run('deploy-preflight.ts', ['--target', 'production'], fullEnv)
    expect(code).toBe(0)
    expect(stdout).toContain(`Unity release ${tag}`)
    expect(stdout + stderr).not.toContain(FAKE_SECRET)
  })
})

// The unconfigured state through the real scripts, with a temporary pin: never the network.
describe('with an unconfigured pin', () => {
  function unconfiguredPin(): string {
    const dir = mkdtempSync(join(tmpdir(), 'reflexlab-cli-pin-'))
    dirs.push(dir)
    const path = join(dir, 'unity-release.json')
    writeFileSync(path, JSON.stringify({ schemaVersion: 1, status: 'unconfigured', repository: 'CanYalcin/ReflexLab', tag: null, assets: [] }))
    return path
  }

  it('assemble-unity-release.ts refuses before downloading anything', () => {
    const dist = mkdtempSync(join(tmpdir(), 'reflexlab-cli-dist-'))
    dirs.push(dist)
    writeFileSync(join(dist, 'index.html'), '<!doctype html>')
    const { code, stderr } = run('assemble-unity-release.ts', ['--pin', unconfiguredPin(), '--out', dist])
    expect(code).toBe(1)
    expect(stderr).toContain('unconfigured: no Unity release is pinned yet')
  })

  it('verify-deploy-output.ts refuses', () => {
    expect(run('verify-deploy-output.ts', ['--pin', unconfiguredPin(), '--out', 'dist']).stderr).toContain('unconfigured')
  })
})

describe('deploy-preflight.ts', () => {
  it('lists every missing setting by name, prints no secret and writes no secrets file', () => {
    const secretsFile = join(mkdtempSync(join(tmpdir(), 'reflexlab-cli-secrets-')), 'worker-secrets.json')
    dirs.push(join(secretsFile, '..'))
    const { code, stdout, stderr } = run('deploy-preflight.ts', ['--target', 'preview', '--secrets-file', secretsFile], {
      PROXY_AUTH_SECRET: 'FAKE-short',
      CLOUDFLARE_API_TOKEN: 'FAKE-token-value',
    })

    expect(code).toBe(1)
    for (const expected of ['ENABLE_PREVIEW_DEPLOYMENT is not "true"', 'only refs/heads/main deploys', 'API_ORIGIN', 'PROXY_AUTH_SECRET', 'CLOUDFLARE_ACCOUNT_ID']) {
      expect(stderr).toContain(expected)
    }
    expect(stdout + stderr).not.toMatch(/FAKE-short|FAKE-token-value/)
    expect(() => readFileSync(secretsFile)).toThrow()
  })

  it('rejects an unknown target', () => {
    expect(run('deploy-preflight.ts', ['--target', 'staging']).stderr).toContain('--target must be "production" or "preview"')
  })
})
