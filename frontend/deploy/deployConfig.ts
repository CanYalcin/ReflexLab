// Deployment preflight (D27, M7.4): everything a GitHub Actions deployment must prove before it
// runs Wrangler. The workflows' job conditions already gate on the branch, the event and the
// ENABLE_*_DEPLOYMENT repository variable; this checks the same again from inside the job (defence
// in depth), plus the API origin, the secrets' presence and the pinned Unity release. Messages name
// settings, never values: a secret never appears in an error or a log line.

import { isValidProxySecret, parseApiOrigin } from '../edge/apiProxy.ts'
import type { UnityReleasePin } from './unityRelease.ts'

export type DeployTarget = 'production' | 'preview'

export const DEPLOY_REPOSITORY = 'CanYalcin/ReflexLab'
export const DEPLOY_REF = 'refs/heads/main'

/** One row per target: the only Worker, GitHub Environment, event and switch it may use. */
export const DEPLOY_TARGETS: Readonly<
  Record<
    DeployTarget,
    { worker: string; wranglerEnv: string; githubEnvironment: string; event: string; enableVariable: string }
  >
> = {
  production: {
    worker: 'reflextest',
    wranglerEnv: '', // the top-level configuration (`wrangler deploy --env=""`)
    githubEnvironment: 'production',
    event: 'push', // after CI passes on main (.github/workflows/ci.yml)
    enableVariable: 'ENABLE_PRODUCTION_DEPLOYMENT',
  },
  preview: {
    worker: 'reflextest-preview',
    wranglerEnv: 'preview',
    githubEnvironment: 'preview',
    event: 'workflow_dispatch', // manual only (.github/workflows/deploy-preview.yml)
    enableVariable: 'ENABLE_PREVIEW_DEPLOYMENT',
  },
}

export function isDeployTarget(value: unknown): value is DeployTarget {
  return value === 'production' || value === 'preview'
}

/**
 * API_ORIGIN for a target: exactly an https origin on onrender.com (the Render backend, D26). By
 * convention the preview service's name contains "preview" and production's does not, so neither
 * workflow can be pointed at the other environment's backend by mistake.
 */
export function checkApiOrigin(target: DeployTarget, value: string | undefined): string[] {
  if (!value) return [`API_ORIGIN (variable of the GitHub Environment "${DEPLOY_TARGETS[target].githubEnvironment}") is missing`]
  const origin = parseApiOrigin(value)
  if (!origin) return ['API_ORIGIN must be exactly an https:// origin, without path, query or credentials']
  const host = origin.hostname
  const errors: string[] = []
  if (!host.endsWith('.onrender.com')) errors.push('API_ORIGIN must be the Render service (*.onrender.com)')
  if (target === 'preview' && !host.includes('preview')) {
    errors.push('the preview API_ORIGIN must be the preview Render service (its name contains "preview"), never production')
  }
  if (target === 'production' && host.includes('preview')) {
    errors.push('the production API_ORIGIN must not be a preview Render service')
  }
  return errors
}

/** Every reason the deployment must not run; empty when it may. */
export function preflight(target: DeployTarget, env: Readonly<Record<string, string | undefined>>, pin: UnityReleasePin | Error): string[] {
  const spec = DEPLOY_TARGETS[target]
  const errors: string[] = []
  if (env.ENABLE_DEPLOYMENT !== 'true') {
    errors.push(`${target} deployment is disabled: the repository variable ${spec.enableVariable} is not "true"`)
  }
  if (env.GITHUB_REPOSITORY !== DEPLOY_REPOSITORY) errors.push(`only ${DEPLOY_REPOSITORY} deploys (not a fork)`)
  if (env.GITHUB_REF !== DEPLOY_REF) errors.push(`only ${DEPLOY_REF} deploys`)
  if (env.GITHUB_EVENT_NAME !== spec.event) errors.push(`${target} deploys only on "${spec.event}" events`)
  errors.push(...checkApiOrigin(target, env.API_ORIGIN))
  if (!isValidProxySecret(env.PROXY_AUTH_SECRET)) {
    errors.push(
      `PROXY_AUTH_SECRET (GitHub Environment "${spec.githubEnvironment}") is missing or shorter than 32 visible ASCII characters`,
    )
  }
  if (!env.CLOUDFLARE_API_TOKEN) {
    errors.push(`CLOUDFLARE_API_TOKEN (secret of the GitHub Environment "${spec.githubEnvironment}", its own per-Worker token) is missing`)
  }
  if (!/^[0-9a-f]{32}$/.test(env.CLOUDFLARE_ACCOUNT_ID ?? '')) {
    errors.push('CLOUDFLARE_ACCOUNT_ID (repository secret) is missing or not a 32-character account ID')
  }
  if (pin instanceof Error) errors.push(pin.message)
  else if (pin.status !== 'pinned') errors.push('the Unity release pin is unconfigured: pin a GitHub Release first (docs/unity-release.md)')
  return errors
}

/** The Worker secrets for `wrangler deploy --secrets-file` (JSON: no $VAR expansion as in .env). */
export function workerSecretsJson(env: Readonly<Record<string, string | undefined>>): string {
  if (!isValidProxySecret(env.PROXY_AUTH_SECRET)) throw new Error('PROXY_AUTH_SECRET is missing or invalid')
  return JSON.stringify({ PROXY_AUTH_SECRET: env.PROXY_AUTH_SECRET })
}
