// Unity production build distribution (D26, D27, M7.4): the pin file, packaging and verified
// download/assembly. Node built-ins only. Unity binaries never enter Git: they are GitHub Release
// assets, pinned in unity-release.json by tag and SHA-256, and copied into dist/ at deploy time.
// Procedure: docs/unity-release.md.

import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { unityBuildFiles, UNITY_BUILD_DIR } from '../src/game/unityBuild.ts'

/** This frontend's public/ directory: the local Development Build is in public/unity/Build. */
const PUBLIC_DIR = resolve(fileURLToPath(new URL('../public', import.meta.url)))

/** The pin file, committed next to wrangler.jsonc. */
export const UNITY_RELEASE_PIN = 'unity-release.json'
/** Releases come only from this public repository. */
export const RELEASE_REPOSITORY = 'CanYalcin/ReflexLab'
/** Release tags: unity-build-v1, unity-build-v2, … (one immutable tag per Unity build). */
export const RELEASE_TAG_PATTERN = /^unity-build-v[1-9]\d*$/
/** Workers Static Assets serves files of up to 25 MiB (Wrangler: "assets with sizes of up to 25 MiB"). */
export const MAX_ASSET_BYTES = 25 * 1024 * 1024
/** Exactly these four files, in this order: the production build (src/game/unityBuild.ts). */
export const RELEASE_ASSETS: readonly string[] = Object.values(unityBuildFiles('production'))

export type PinnedAsset = { name: string; size: number; sha256: string }
export type UnconfiguredPin = { schemaVersion: 1; status: 'unconfigured'; repository: string; tag: null; assets: [] }
export type ConfiguredPin = {
  schemaVersion: 1
  status: 'pinned'
  repository: string
  tag: string
  unityVersion?: string
  assets: PinnedAsset[]
}
export type UnityReleasePin = UnconfiguredPin | ConfiguredPin

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const SHA256 = /^[0-9a-f]{64}$/

// ---- The pin file ------------------------------------------------------------------------------------

/** Validate a parsed pin file. Strict: unknown keys, missing assets and odd values are errors. */
export function validatePin(value: unknown): { pin: UnityReleasePin; errors: [] } | { pin: null; errors: string[] } {
  const errors: string[] = []
  if (!isObject(value)) return { pin: null, errors: ['the pin must be a JSON object'] }
  const allowed = new Set(['schemaVersion', 'status', 'repository', 'tag', 'unityVersion', 'assets'])
  for (const key of Object.keys(value)) if (!allowed.has(key)) errors.push(`unknown key "${key}"`)
  if (value.schemaVersion !== 1) errors.push('schemaVersion must be 1')
  if (value.repository !== RELEASE_REPOSITORY) errors.push(`repository must be "${RELEASE_REPOSITORY}"`)

  if (value.status === 'unconfigured') {
    if (value.tag !== null) errors.push('an unconfigured pin has "tag": null')
    if (!Array.isArray(value.assets) || value.assets.length > 0) errors.push('an unconfigured pin has "assets": []')
    if (value.unityVersion !== undefined) errors.push('an unconfigured pin has no unityVersion')
  } else if (value.status === 'pinned') {
    if (typeof value.tag !== 'string' || !RELEASE_TAG_PATTERN.test(value.tag)) {
      errors.push('tag must look like "unity-build-v1"')
    }
    if (value.unityVersion !== undefined && (typeof value.unityVersion !== 'string' || !value.unityVersion)) {
      errors.push('unityVersion must be a non-empty string if present')
    }
    if (!Array.isArray(value.assets)) errors.push('assets must be an array')
    else {
      const names = value.assets.map((asset) => (isObject(asset) ? asset.name : undefined))
      const missing = RELEASE_ASSETS.filter((name) => !names.includes(name))
      const unexpected = names.filter((name) => typeof name !== 'string' || !RELEASE_ASSETS.includes(name))
      const duplicates = names.filter((name, i) => names.indexOf(name) !== i)
      if (missing.length > 0) errors.push(`missing assets: ${missing.join(', ')}`)
      if (unexpected.length > 0) errors.push(`unexpected assets: ${unexpected.map(String).join(', ')}`)
      if (duplicates.length > 0) errors.push(`duplicate assets: ${duplicates.map(String).join(', ')}`)
      for (const asset of value.assets) {
        if (!isObject(asset)) continue
        const label = String(asset.name)
        for (const key of Object.keys(asset)) if (!['name', 'size', 'sha256'].includes(key)) errors.push(`${label}: unknown key "${key}"`)
        if (!Number.isSafeInteger(asset.size) || (asset.size as number) < 1) errors.push(`${label}: size must be a positive integer`)
        else if ((asset.size as number) > MAX_ASSET_BYTES) errors.push(`${label}: ${asset.size} bytes exceeds the 25 MiB limit`)
        if (typeof asset.sha256 !== 'string' || !SHA256.test(asset.sha256)) errors.push(`${label}: sha256 must be 64 lowercase hex digits`)
      }
    }
  } else {
    errors.push('status must be "unconfigured" or "pinned"')
  }
  return errors.length > 0 ? { pin: null, errors } : { pin: value as UnityReleasePin, errors: [] }
}

/** Read and validate the pin file; throws with every problem listed. */
export function readPin(path: string): UnityReleasePin {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`${path}: not readable JSON (${(error as Error).message})`)
  }
  const result = validatePin(parsed)
  if (result.pin === null) throw new Error(`${path} is invalid:\n- ${result.errors.join('\n- ')}`)
  return result.pin
}

/** A deployment needs a pinned release; an unconfigured pin stops it with an explanation. */
export function requirePinned(pin: UnityReleasePin): ConfiguredPin {
  if (pin.status !== 'pinned') {
    throw new Error(
      `${UNITY_RELEASE_PIN} is unconfigured: no Unity release is pinned yet. Create the GitHub Release ` +
        'and pin it first (docs/unity-release.md).',
    )
  }
  return pin
}

/** The public download URL of one pinned asset (no token needed for a public repository). */
export function assetUrl(pin: ConfiguredPin, name: string): string {
  return `https://github.com/${pin.repository}/releases/download/${encodeURIComponent(pin.tag)}/${encodeURIComponent(name)}`
}

export function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

export function sha256File(path: string): string {
  return sha256(readFileSync(path))
}

// ---- Packaging (local, before the GitHub Release) ----------------------------------------------------

/**
 * Inspect a Unity production build: the build output folder (named ReflexLab, containing Build/)
 * or its Build/ folder. Exactly the four expected files, none larger than 25 MiB. Read-only.
 */
export function inspectBuild(input: string): { buildDir: string; assets: PinnedAsset[] } {
  const root = resolve(input)
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`${input} is not a directory`)
  const buildDir = existsSync(join(root, 'Build')) && statSync(join(root, 'Build')).isDirectory() ? join(root, 'Build') : root
  const entries = readdirSync(buildDir)
  const errors: string[] = []
  const missing = RELEASE_ASSETS.filter((name) => !entries.includes(name))
  const unexpected = entries.filter((name) => !RELEASE_ASSETS.includes(name))
  if (missing.length > 0) {
    errors.push(`missing: ${missing.join(', ')} (build into a folder named ReflexLab with Brotli compression)`)
  }
  if (unexpected.length > 0) errors.push(`unexpected files: ${unexpected.join(', ')}`)
  const assets: PinnedAsset[] = []
  for (const name of RELEASE_ASSETS) {
    if (!entries.includes(name)) continue
    const path = join(buildDir, name)
    if (!statSync(path).isFile()) {
      errors.push(`${name} is not a file`)
      continue
    }
    const size = statSync(path).size
    if (size === 0) errors.push(`${name} is empty`)
    if (size > MAX_ASSET_BYTES) errors.push(`${name} is ${size} bytes, above the 25 MiB limit (${MAX_ASSET_BYTES})`)
    assets.push({ name, size, sha256: sha256File(path) })
  }
  if (errors.length > 0) throw new Error(`${buildDir} is not a valid production build:\n- ${errors.join('\n- ')}`)
  return { buildDir, assets }
}

/** The pin for a release about to be created with these assets. */
export function createPin(tag: string, assets: PinnedAsset[], unityVersion?: string): ConfiguredPin {
  const pin: ConfiguredPin = { schemaVersion: 1, status: 'pinned', repository: RELEASE_REPOSITORY, tag, assets }
  if (unityVersion) pin.unityVersion = unityVersion
  const result = validatePin(pin)
  if (result.pin === null) throw new Error(`cannot pin this release:\n- ${result.errors.join('\n- ')}`)
  return pin
}

// ---- Download and assembly (CI) -----------------------------------------------------------------------

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

/** Download one asset into memory, refusing anything larger than pinned, then verify size and hash. */
export async function downloadAsset(url: string, expected: PinnedAsset, fetchImpl: FetchLike = fetch): Promise<Uint8Array> {
  const response = await fetchImpl(url, { redirect: 'follow' })
  if (!response.ok || !response.body) throw new Error(`${expected.name}: download failed (HTTP ${response.status})`)
  const declared = response.headers.get('content-length')
  if (declared !== null && Number(declared) !== expected.size) {
    throw new Error(`${expected.name}: the server announces ${declared} bytes, the pin ${expected.size}`)
  }
  const chunks: Uint8Array[] = []
  let received = 0
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    received += chunk.byteLength
    if (received > expected.size || received > MAX_ASSET_BYTES) {
      throw new Error(`${expected.name}: larger than the pinned ${expected.size} bytes; download stopped`)
    }
    chunks.push(chunk)
  }
  if (received !== expected.size) throw new Error(`${expected.name}: ${received} bytes received, the pin says ${expected.size}`)
  const data = Buffer.concat(chunks)
  const actual = sha256(data)
  if (actual !== expected.sha256) throw new Error(`${expected.name}: SHA-256 mismatch (got ${actual}, pinned ${expected.sha256})`)
  return data
}

/**
 * Download the pinned release, verify every asset, then copy all four into <outDir>/unity/Build.
 * Nothing is copied unless all four verified. Refuses an output that is not a built dist/, that
 * lies inside public/ (the local Development Build), or that already holds other Unity files.
 * Temporary files are removed whether or not the assembly succeeds.
 */
export async function assembleRelease(options: {
  pin: UnityReleasePin
  outDir: string
  fetchImpl?: FetchLike
  tmpRoot?: string
  log?: (line: string) => void
}): Promise<PinnedAsset[]> {
  const pin = requirePinned(options.pin)
  const log = options.log ?? (() => {})
  const outDir = resolve(options.outDir)
  if (outDir === PUBLIC_DIR || outDir.startsWith(PUBLIC_DIR + sep)) {
    throw new Error(`${outDir}: never assemble into public/ (the local Development Build lives there)`)
  }
  if (!existsSync(join(outDir, 'index.html'))) throw new Error(`${outDir} has no index.html: run the production build first`)
  const target = join(outDir, UNITY_BUILD_DIR)
  if (existsSync(target)) {
    const foreign = readdirSync(target).filter((name) => !RELEASE_ASSETS.includes(name))
    if (foreign.length > 0) {
      throw new Error(`${relative(process.cwd(), target) || target} already holds other files (${foreign.join(', ')}): build without the Development Build`)
    }
  }

  const temp = mkdtempSync(join(options.tmpRoot ?? tmpdir(), 'reflexlab-unity-'))
  try {
    for (const asset of pin.assets) {
      const data = await downloadAsset(assetUrl(pin, asset.name), asset, options.fetchImpl)
      writeFileSync(join(temp, asset.name), data)
      log(`verified ${asset.name}  ${asset.size} bytes  sha256 ${asset.sha256}`)
    }
    mkdirSync(target, { recursive: true })
    for (const asset of pin.assets) copyFileSync(join(temp, asset.name), join(target, asset.name))
    log(`assembled ${pin.assets.length} files from ${pin.tag} into ${basename(outDir)}/${UNITY_BUILD_DIR}`)
    return pin.assets
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

/** Check assembled files against the pin: present, same size, same SHA-256. Errors, never throws. */
export function verifyAssembled(outDir: string, pin: ConfiguredPin): string[] {
  const errors: string[] = []
  const target = join(resolve(outDir), UNITY_BUILD_DIR)
  for (const asset of pin.assets) {
    const path = join(target, asset.name)
    if (!existsSync(path)) {
      errors.push(`${asset.name} is missing from ${UNITY_BUILD_DIR}`)
      continue
    }
    const size = statSync(path).size
    if (size !== asset.size) errors.push(`${asset.name}: ${size} bytes, pinned ${asset.size}`)
    else if (sha256File(path) !== asset.sha256) errors.push(`${asset.name}: SHA-256 differs from the pin`)
  }
  return errors
}
