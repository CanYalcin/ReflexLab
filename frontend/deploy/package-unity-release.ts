// Inspect a Unity production build before it is published as a GitHub Release, and produce its pin.
//
//   node deploy/package-unity-release.ts <ReflexLab build folder> --tag unity-build-v1 \
//     [--unity-version 6000.3.11f1] [--write unity-release.json]
//
// Read-only on the build. Prints each file's size and SHA-256, then the pin JSON (to stdout, or to
// --write). It never uploads, never runs git and never changes the build. docs/unity-release.md.

import { writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

import { createPin, inspectBuild, MAX_ASSET_BYTES, RELEASE_TAG_PATTERN } from './unityRelease.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { tag: { type: 'string' }, 'unity-version': { type: 'string' }, write: { type: 'string' } },
})

try {
  if (positionals.length !== 1) throw new Error('usage: package-unity-release.ts <build folder> --tag unity-build-vN')
  if (!values.tag || !RELEASE_TAG_PATTERN.test(values.tag)) throw new Error('--tag must look like unity-build-v1')
  const { buildDir, assets } = inspectBuild(positionals[0])
  console.error(`Unity production build: ${buildDir}`)
  for (const asset of assets) {
    const share = ((asset.size / MAX_ASSET_BYTES) * 100).toFixed(1)
    console.error(`  ${asset.name.padEnd(28)} ${String(asset.size).padStart(10)} bytes (${share}% of 25 MiB)  sha256 ${asset.sha256}`)
  }
  const pin = JSON.stringify(createPin(values.tag, assets, values['unity-version']), null, 2) + '\n'
  if (values.write) {
    writeFileSync(values.write, pin)
    console.error(`Pin written to ${values.write}. Upload exactly these four files to the release ${values.tag}.`)
  } else {
    process.stdout.write(pin)
  }
} catch (error) {
  console.error(`package-unity-release: ${(error as Error).message}`)
  process.exitCode = 1
}
