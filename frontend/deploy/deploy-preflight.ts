// Deployment preflight for GitHub Actions (deploy/deployConfig.ts).
//
//   node deploy/deploy-preflight.ts --target production|preview [--secrets-file <path>]
//
// Reads the job's environment: ENABLE_DEPLOYMENT, GITHUB_REPOSITORY, GITHUB_REF, GITHUB_EVENT_NAME,
// API_ORIGIN, PROXY_AUTH_SECRET, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, and the Unity pin.
// Fails with every problem listed, by name only. With --secrets-file (only after a successful
// check), writes the Worker secrets JSON for `wrangler deploy --secrets-file`, readable only by
// the runner user; the workflow deletes it after the deployment step.

import { writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

import { DEPLOY_TARGETS, isDeployTarget, preflight, workerSecretsJson } from './deployConfig.ts'
import { readPin, UNITY_RELEASE_PIN } from './unityRelease.ts'

const { values } = parseArgs({ options: { target: { type: 'string' }, 'secrets-file': { type: 'string' } } })

try {
  if (!isDeployTarget(values.target)) throw new Error('--target must be "production" or "preview"')
  const target = values.target
  let pin
  try {
    pin = readPin(UNITY_RELEASE_PIN)
  } catch (error) {
    pin = error as Error
  }
  const errors = preflight(target, process.env, pin)
  if (errors.length > 0) throw new Error(`the ${target} deployment cannot run:\n- ${errors.join('\n- ')}`)
  if (values['secrets-file']) writeFileSync(values['secrets-file'], workerSecretsJson(process.env), { mode: 0o600 })
  const spec = DEPLOY_TARGETS[target]
  const tag = pin instanceof Error ? '' : pin.tag
  console.log(`Preflight OK: Worker ${spec.worker}, GitHub Environment ${spec.githubEnvironment}, Unity release ${tag}`)
} catch (error) {
  console.error(`deploy-preflight: ${(error as Error).message}`)
  process.exitCode = 1
}
