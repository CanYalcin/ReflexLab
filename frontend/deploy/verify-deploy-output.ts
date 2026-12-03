// Final check of the assembled production output before Wrangler uploads it (CI).
//
//   node deploy/verify-deploy-output.ts [--pin unity-release.json] [--out dist]
//
// wrangler.jsonc, _headers, the CSP hash and leaks (as after every build), the production Unity file
// names, and the assembled files against the pin (present, same size, same SHA-256).

import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

import { readPin, requirePinned, UNITY_RELEASE_PIN, verifyAssembled } from './unityRelease.ts'
import { verifyBuildOutput, verifyWranglerConfig, WRANGLER_CONFIG } from './workerConfig.ts'

const { values } = parseArgs({ options: { pin: { type: 'string' }, out: { type: 'string' } } })

try {
  const outDir = values.out ?? 'dist'
  const pin = requirePinned(readPin(values.pin ?? UNITY_RELEASE_PIN))
  const wrangler = verifyWranglerConfig(readFileSync(WRANGLER_CONFIG, 'utf8'), process.cwd())
  const output = verifyBuildOutput(outDir, 'production')
  const errors = [...wrangler.errors, ...output.errors, ...verifyAssembled(outDir, pin)]
  if (output.notes.length > 0) errors.push(...output.notes.map((note) => `expected the Unity files: ${note}`))
  if (errors.length > 0) throw new Error(`the output is not deployable:\n- ${errors.join('\n- ')}`)
  console.log(`Deployable: ${outDir} with the production Unity build ${pin.tag} (all checksums match)`)
} catch (error) {
  console.error(`verify-deploy-output: ${(error as Error).message}`)
  process.exitCode = 1
}
