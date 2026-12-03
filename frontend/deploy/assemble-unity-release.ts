// Download the pinned Unity release, verify it and copy it into the production output (CI).
//
//   node deploy/assemble-unity-release.ts [--pin unity-release.json] [--out dist]
//
// Run after `VITE_UNITY_BUILD=production npm run build`. Downloads the four pinned assets from the
// public GitHub Release (no token), checks names, sizes and SHA-256, and only then copies them to
// <out>/unity/Build. Fails on an unconfigured pin. docs/unity-release.md.

import { parseArgs } from 'node:util'

import { assembleRelease, readPin, UNITY_RELEASE_PIN } from './unityRelease.ts'

const { values } = parseArgs({ options: { pin: { type: 'string' }, out: { type: 'string' } } })

try {
  const pin = readPin(values.pin ?? UNITY_RELEASE_PIN)
  await assembleRelease({ pin, outDir: values.out ?? 'dist', log: (line) => console.log(line) })
} catch (error) {
  console.error(`assemble-unity-release: ${(error as Error).message}`)
  process.exitCode = 1
}
