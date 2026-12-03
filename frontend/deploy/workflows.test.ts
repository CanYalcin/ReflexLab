// @vitest-environment node
// Safety properties of the GitHub Actions workflows (M7.4), read from the committed YAML files.
// No YAML parser dependency: each job's block is cut out by indentation and checked as text.
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const workflow = (name: string) => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8')
const CI = workflow('ci.yml')
const PREVIEW = workflow('deploy-preview.yml')

/** The lines of one job (from `  <id>:` to the next two-space key), comments removed. */
function job(text: string, id: string): string {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => line === `  ${id}:`)
  if (start < 0) throw new Error(`job ${id} not found`)
  const end = lines.findIndex((line, i) => i > start && /^ {2}\S/.test(line))
  return lines
    .slice(start, end < 0 ? undefined : end)
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n')
}

/** The job's `if:` expression as one line. */
function condition(block: string): string {
  const match = /\n {4}if: >-\n((?: {6}.*\n)+)/.exec(block + '\n')
  if (!match) throw new Error('no folded if: condition')
  return match[1].replace(/\s+/g, ' ').trim()
}

const secretsUsed = (text: string) => [...new Set([...text.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]))].sort()
const varsUsed = (text: string) => [...new Set([...text.matchAll(/vars\.([A-Z_]+)/g)].map((m) => m[1]))].sort()
const API_ORIGIN_FROM_VARS = 'API_ORIGIN: ${{ vars.API_ORIGIN }}'
const DEPLOY = job(CI, 'deploy-production')
const PREVIEW_JOB = job(PREVIEW, 'deploy-preview')

describe('production deployment (ci.yml, job deploy-production)', () => {
  it('runs only after every CI job passed', () => {
    expect(DEPLOY).toMatch(/\n {4}needs: \[backend, frontend\]\n/)
  })

  it('runs only for pushes to main in this repository, and only when ENABLE_PRODUCTION_DEPLOYMENT is "true"', () => {
    expect(condition(DEPLOY)).toBe(
      "github.event_name == 'push' && github.ref == 'refs/heads/main' && github.repository == 'CanYalcin/ReflexLab' && vars.ENABLE_PRODUCTION_DEPLOYMENT == 'true'",
    )
  })

  it('never runs for pull requests: the condition requires a push event', () => {
    expect(condition(DEPLOY)).not.toMatch(/pull_request|\|\|/)
  })

  it('uses the production GitHub Environment, least privilege and its own non-cancelling concurrency group', () => {
    expect(DEPLOY).toMatch(/\n {4}environment:\n {6}name: production\n/)
    expect(DEPLOY).toMatch(/\n {4}permissions:\n {6}contents: read\n {4}\S/)
    expect(DEPLOY).toMatch(/\n {4}concurrency:\n {6}group: deploy-production\n {6}cancel-in-progress: false\n/)
  })

  it('deploys only the production Worker (top-level config), with the injected API origin and the secrets file', () => {
    const deploys = [...DEPLOY.matchAll(/wrangler deploy[^\n]*/g)].map((m) => m[0])
    expect(deploys).toEqual(['wrangler deploy --env="" --var "API_ORIGIN:$API_ORIGIN" --secrets-file "$RUNNER_TEMP/worker-secrets.json"'])
    expect(DEPLOY).not.toMatch(/--env preview|--name|wrangler delete|wrangler secret/)
  })

  it('downloads and verifies the pinned Unity release, and builds with the production Unity selection', () => {
    expect(DEPLOY).toContain('node deploy/deploy-preflight.ts --target production')
    expect(DEPLOY).toMatch(/VITE_UNITY_BUILD: production\n\s+run: npm run build/)
    expect(DEPLOY).toContain('node deploy/assemble-unity-release.ts --pin unity-release.json --out dist')
    expect(DEPLOY).toContain('node deploy/verify-deploy-output.ts --pin unity-release.json --out dist')
    const order = ['deploy-preflight.ts --target production\n', 'npm run build', 'assemble-unity-release.ts', 'verify-deploy-output.ts', 'wrangler deploy']
    const positions = order.map((step) => DEPLOY.indexOf(step))
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
  })

  it('removes the Worker secrets file even when a step fails', () => {
    expect(DEPLOY).toMatch(/if: always\(\)\n\s+run: rm -f "\$RUNNER_TEMP\/worker-secrets\.json"/)
  })

  it('reads only the deployment secrets it needs: PROXY_AUTH_SECRET and the Cloudflare credentials', () => {
    expect(secretsUsed(DEPLOY)).toEqual(['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'PROXY_AUTH_SECRET'])
  })

  it('reads API_ORIGIN as a GitHub Environment variable, never a secret, in exactly the two steps that need it', () => {
    expect(varsUsed(DEPLOY)).toEqual(['API_ORIGIN', 'ENABLE_PRODUCTION_DEPLOYMENT'])
    expect(DEPLOY).not.toContain('secrets.API_ORIGIN')
    expect(DEPLOY.split(API_ORIGIN_FROM_VARS).length - 1).toBe(2) // preflight and deploy
  })

  it('does not keep the checkout credentials and uses the pinned Wrangler from package-lock.json', () => {
    expect(DEPLOY).toContain('persist-credentials: false')
    expect(DEPLOY).toContain('run: npm ci')
    expect(DEPLOY).not.toMatch(/wrangler@|wrangler-action/)
  })
})

describe('CI jobs and the workflow around the deployment', () => {
  it('keeps the CI jobs free of any secret', () => {
    expect(secretsUsed(job(CI, 'backend'))).toEqual([])
    expect(secretsUsed(job(CI, 'frontend'))).toEqual([])
  })

  it('never cancels a run on main (a deployment may be in progress), only on other branches', () => {
    expect(CI).toMatch(/concurrency:\n {2}group: ci-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: \$\{\{ github\.ref != 'refs\/heads\/main' \}\}/)
  })

  it('keeps read-only default permissions', () => {
    expect(CI).toMatch(/\npermissions:\n {2}contents: read\n/)
  })
})

describe('preview deployment (deploy-preview.yml)', () => {
  it('can only be started by hand', () => {
    const triggers = /\non:\n((?: {2}.*\n)+)/.exec(PREVIEW)?.[1] ?? ''
    expect(triggers.trim()).toBe('workflow_dispatch:')
  })

  it('runs only from main in this repository, and only when ENABLE_PREVIEW_DEPLOYMENT is "true"', () => {
    expect(condition(PREVIEW_JOB)).toBe(
      "github.ref == 'refs/heads/main' && github.repository == 'CanYalcin/ReflexLab' && vars.ENABLE_PREVIEW_DEPLOYMENT == 'true'",
    )
  })

  it('uses only the preview GitHub Environment, so it can never read production secrets', () => {
    expect(PREVIEW_JOB).toMatch(/\n {4}environment:\n {6}name: preview\n/)
    expect(PREVIEW).not.toMatch(/name: production|environment: production|ENABLE_PRODUCTION_DEPLOYMENT/)
    expect(secretsUsed(PREVIEW)).toEqual(['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'PROXY_AUTH_SECRET'])
  })

  it('reads API_ORIGIN as a variable of the preview Environment, in exactly the two steps that need it', () => {
    expect(varsUsed(PREVIEW)).toEqual(['API_ORIGIN', 'ENABLE_PREVIEW_DEPLOYMENT'])
    expect(PREVIEW).not.toContain('secrets.API_ORIGIN')
    expect(PREVIEW_JOB.split(API_ORIGIN_FROM_VARS).length - 1).toBe(2)
  })

  it('can only deploy the preview Worker', () => {
    const deploys = [...PREVIEW.matchAll(/wrangler deploy[^\n]*/g)].map((m) => m[0])
    expect(deploys).toEqual(['wrangler deploy --env preview --var "API_ORIGIN:$API_ORIGIN" --secrets-file "$RUNNER_TEMP/worker-secrets.json"'])
    expect(PREVIEW).not.toMatch(/--env=""|--name|wrangler delete|wrangler secret/)
    expect(PREVIEW).toContain('node deploy/deploy-preflight.ts --target preview')
    expect(PREVIEW).not.toContain('--target production')
  })

  it('tests the frontend and verifies the pinned Unity release before deploying', () => {
    for (const step of ['npm test', 'assemble-unity-release.ts', 'verify-deploy-output.ts']) expect(PREVIEW).toContain(step)
    expect(PREVIEW).toMatch(/if: always\(\)\n\s+run: rm -f "\$RUNNER_TEMP\/worker-secrets\.json"/)
  })

  it('has least privilege and its own concurrency group', () => {
    expect(PREVIEW).toMatch(/\npermissions:\n {2}contents: read\n/)
    expect(PREVIEW).toMatch(/\nconcurrency:\n {2}group: deploy-preview\n {2}cancel-in-progress: false\n/)
  })
})

describe('no workflow prints a secret', () => {
  it.each([
    ['ci.yml', CI],
    ['deploy-preview.yml', PREVIEW],
  ])('%s never echoes or traces secret values', (_, text) => {
    const runLines = text.split('\n').filter((line) => !line.trim().startsWith('#'))
    const body = runLines.join('\n')
    expect(body).not.toMatch(/\b(echo|printf|cat)\b[^\n]*(\$\{\{\s*secrets\.|\$PROXY_AUTH_SECRET|\$CLOUDFLARE_API_TOKEN|\$API_ORIGIN|worker-secrets\.json)/)
    expect(body).not.toMatch(/set -x|ACTIONS_STEP_DEBUG|::debug::/)
    // Secrets and the API origin reach commands only through step environment variables, never
    // inline in a command line (which the log shows).
    expect(body).not.toMatch(/run: .*\$\{\{\s*(secrets\.|vars\.API_ORIGIN)/)
    expect(body).not.toMatch(/^\s+(node|npx)[^\n]*\$\{\{\s*(secrets\.|vars\.API_ORIGIN)/m)
  })
})
