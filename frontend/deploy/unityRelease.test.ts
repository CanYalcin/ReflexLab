// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  assembleRelease,
  assetUrl,
  createPin,
  inspectBuild,
  MAX_ASSET_BYTES,
  readPin,
  RELEASE_ASSETS,
  RELEASE_TAG_PATTERN,
  requirePinned,
  sha256,
  validatePin,
  verifyAssembled,
  type ConfiguredPin,
  type FetchLike,
  type UnityReleasePin,
} from './unityRelease.ts'

const UNCONFIGURED: UnityReleasePin = {
  schemaVersion: 1,
  status: 'unconfigured',
  repository: 'CanYalcin/ReflexLab',
  tag: null,
  assets: [],
}

// Temporary fixtures only: never the real Unity build, never the network.
const dirs: string[] = []
const tempDir = (prefix = 'reflexlab-test-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const CONTENT: Record<string, Buffer> = Object.fromEntries(
  RELEASE_ASSETS.map((name, i) => [name, Buffer.from(`fake ${name} payload ${'x'.repeat(i * 7)}`)]),
)

/** A fake Unity output folder: ReflexLab/Build/<the four files>. */
function fakeBuild(files: Record<string, Buffer> = CONTENT): string {
  const root = join(tempDir(), 'ReflexLab')
  mkdirSync(join(root, 'Build'), { recursive: true })
  writeFileSync(join(root, 'index.html'), '<!doctype html>')
  for (const [name, data] of Object.entries(files)) writeFileSync(join(root, 'Build', name), data)
  return root
}

const pinFor = (files: Record<string, Buffer> = CONTENT): ConfiguredPin =>
  createPin(
    'unity-build-v1',
    RELEASE_ASSETS.map((name) => ({ name, size: files[name].length, sha256: sha256(files[name]) })),
  )

/** A fake public GitHub Release serving `files` (or broken variants). */
function fakeRelease(files: Record<string, Buffer | number> = CONTENT, options: { contentLength?: number } = {}) {
  const fetchImpl = vi.fn<FetchLike>(async (url) => {
    const name = decodeURIComponent(url.split('/').at(-1) ?? '')
    const data = files[name]
    if (data === undefined) return new Response('Not Found', { status: 404 })
    if (typeof data === 'number') return new Response('error', { status: data })
    const headers = options.contentLength === undefined ? {} : { 'Content-Length': String(options.contentLength) }
    return new Response(data, { status: 200, headers })
  })
  return fetchImpl
}

function builtDist(): string {
  const dist = join(tempDir(), 'dist')
  mkdirSync(dist)
  writeFileSync(join(dist, 'index.html'), '<!doctype html>')
  return dist
}

// ---- The pin file ------------------------------------------------------------------------------------

describe('the committed pin file', () => {
  it('is valid and pins exactly the four production files of a release in this repository', () => {
    const pin = requirePinned(readPin(new URL('../unity-release.json', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')))
    expect(pin.repository).toBe('CanYalcin/ReflexLab')
    expect(pin.tag).toMatch(RELEASE_TAG_PATTERN)
    expect(pin.assets.map((asset) => asset.name)).toEqual(RELEASE_ASSETS)
  })

  it('stops a deployment while unconfigured, with a clear explanation', () => {
    expect(() => requirePinned(UNCONFIGURED)).toThrow(/unconfigured: no Unity release is pinned yet/)
  })
})

describe('validatePin', () => {
  const good = () => JSON.parse(JSON.stringify(pinFor())) as Record<string, unknown> & { assets: Record<string, unknown>[] }

  it('accepts a complete pin', () => {
    expect(validatePin(good()).errors).toEqual([])
  })

  it.each<[string, (pin: ReturnType<typeof good>) => void, RegExp]>([
    ['another repository', (p) => (p.repository = 'someone/fork'), /repository must be "CanYalcin\/ReflexLab"/],
    ['a free-form tag', (p) => (p.tag = 'latest'), /tag must look like "unity-build-v1"/],
    ['a version 0 tag', (p) => (p.tag = 'unity-build-v0'), /tag must look like/],
    ['a missing asset', (p) => p.assets.pop(), /missing assets: ReflexLab\.wasm\.br/],
    ['an unexpected asset', (p) => p.assets.push({ name: 'ReflexLab.wasm', size: 1, sha256: 'a'.repeat(64) }), /unexpected assets: ReflexLab\.wasm/],
    ['a duplicate asset', (p) => (p.assets[1] = { ...p.assets[0] }), /duplicate assets/],
    ['an uppercase checksum', (p) => (p.assets[0].sha256 = 'A'.repeat(64)), /sha256 must be 64 lowercase hex/],
    ['a short checksum', (p) => (p.assets[0].sha256 = 'abc'), /sha256 must be 64 lowercase hex/],
    ['an oversized asset', (p) => (p.assets[0].size = MAX_ASSET_BYTES + 1), /exceeds the 25 MiB limit/],
    ['a zero size', (p) => (p.assets[0].size = 0), /size must be a positive integer/],
    ['an unknown key', (p) => (p.url = 'https://example.com'), /unknown key "url"/],
    ['an unknown asset key', (p) => (p.assets[0].url = 'x'), /unknown key "url"/],
    ['another schema version', (p) => (p.schemaVersion = 2), /schemaVersion must be 1/],
    ['an unknown status', (p) => (p.status = 'draft'), /status must be/],
  ])('rejects %s', (_, change, message) => {
    const pin = good()
    change(pin)
    expect(validatePin(pin).errors.join('\n')).toMatch(message)
  })

  it('rejects an unconfigured pin that carries a tag or assets', () => {
    const bad = { schemaVersion: 1, status: 'unconfigured', repository: 'CanYalcin/ReflexLab', tag: 'unity-build-v1', assets: [] }
    expect(validatePin(bad).errors.join()).toMatch(/"tag": null/)
  })
})

describe('assetUrl', () => {
  it('points at the public release download, without any credential', () => {
    expect(assetUrl(pinFor(), 'ReflexLab.wasm.br')).toBe(
      'https://github.com/CanYalcin/ReflexLab/releases/download/unity-build-v1/ReflexLab.wasm.br',
    )
  })
})

// ---- Packaging ------------------------------------------------------------------------------------------

describe('inspectBuild (read-only packaging check)', () => {
  it('reports the size and SHA-256 of exactly the four files, from the ReflexLab folder or its Build/', () => {
    const root = fakeBuild()
    const expected = RELEASE_ASSETS.map((name) => ({ name, size: CONTENT[name].length, sha256: sha256(CONTENT[name]) }))
    expect(inspectBuild(root).assets).toEqual(expected)
    expect(inspectBuild(join(root, 'Build')).assets).toEqual(expected)
  })

  it('does not modify or delete the build', () => {
    const root = fakeBuild()
    const before = readdirSync(join(root, 'Build')).map((name) => [name, readFileSync(join(root, 'Build', name)).toString()])
    inspectBuild(root)
    const after = readdirSync(join(root, 'Build')).map((name) => [name, readFileSync(join(root, 'Build', name)).toString()])
    expect(after).toEqual(before)
  })

  it('rejects a missing file', () => {
    const { ['ReflexLab.data.br']: _missing, ...rest } = CONTENT
    expect(() => inspectBuild(fakeBuild(rest))).toThrow(/missing: ReflexLab\.data\.br/)
  })

  it('rejects unexpected files, such as a Development Build or a differently named output', () => {
    expect(() => inspectBuild(fakeBuild({ ...CONTENT, 'ReflexLab.wasm': Buffer.from('dev') }))).toThrow(/unexpected files: ReflexLab\.wasm/)
    const renamed = Object.fromEntries(RELEASE_ASSETS.map((name) => [name.replace('ReflexLab', 'code-opt-BuildTimes'), CONTENT[name]]))
    expect(() => inspectBuild(fakeBuild(renamed))).toThrow(/missing: .*folder named ReflexLab/)
  })

  it('rejects a file above 25 MiB and an empty file', () => {
    const root = fakeBuild()
    truncateSync(join(root, 'Build', 'ReflexLab.wasm.br'), MAX_ASSET_BYTES + 1)
    writeFileSync(join(root, 'Build', 'ReflexLab.loader.js'), '')
    expect(() => inspectBuild(root)).toThrow(/ReflexLab\.wasm\.br is 26214401 bytes, above the 25 MiB limit/)
    expect(() => inspectBuild(root)).toThrow(/ReflexLab\.loader\.js is empty/)
  })

  it('accepts a file of exactly 25 MiB', () => {
    const root = fakeBuild()
    truncateSync(join(root, 'Build', 'ReflexLab.wasm.br'), MAX_ASSET_BYTES)
    expect(inspectBuild(root).assets.find((a) => a.name === 'ReflexLab.wasm.br')?.size).toBe(MAX_ASSET_BYTES)
  })
})

// ---- Download and assembly --------------------------------------------------------------------------------

describe('assembleRelease', () => {
  it('downloads exactly the four pinned assets, verifies them and copies them into dist/unity/Build', async () => {
    const fetchImpl = fakeRelease()
    const dist = builtDist()
    const tmpRoot = tempDir('reflexlab-downloads-')

    await assembleRelease({ pin: pinFor(), outDir: dist, fetchImpl, tmpRoot })

    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(RELEASE_ASSETS.map((name) => assetUrl(pinFor(), name)))
    for (const name of RELEASE_ASSETS) expect(readFileSync(join(dist, 'unity/Build', name))).toEqual(CONTENT[name])
    expect(readdirSync(tmpRoot)).toEqual([]) // temporary files removed
    expect(verifyAssembled(dist, pinFor())).toEqual([])
  })

  it('sends no credential with the download', async () => {
    const fetchImpl = fakeRelease()
    await assembleRelease({ pin: pinFor(), outDir: builtDist(), fetchImpl, tmpRoot: tempDir() })
    for (const [, init] of fetchImpl.mock.calls) expect(new Headers(init?.headers).has('Authorization')).toBe(false)
  })

  it.each<[string, Record<string, Buffer | number>, RegExp]>([
    ['a checksum mismatch', { ...CONTENT, 'ReflexLab.data.br': Buffer.from(`fake ReflexLab.data.br payload ${'y'.repeat(7)}`) }, /ReflexLab\.data\.br: SHA-256 mismatch/],
    ['an oversized asset', { ...CONTENT, 'ReflexLab.wasm.br': Buffer.concat([CONTENT['ReflexLab.wasm.br'], Buffer.from('extra')]) }, /larger than the pinned .* download stopped/],
    ['a truncated asset', { ...CONTENT, 'ReflexLab.framework.js.br': CONTENT['ReflexLab.framework.js.br'].subarray(1) }, /bytes received, the pin says/],
    ['a missing asset (404)', Object.fromEntries(Object.entries(CONTENT).filter(([name]) => name !== 'ReflexLab.loader.js')), /ReflexLab\.loader\.js: download failed \(HTTP 404\)/],
  ])('fails on %s, copies nothing and leaves no temporary files', async (_, served, message) => {
    const dist = builtDist()
    const tmpRoot = tempDir('reflexlab-downloads-')

    await expect(assembleRelease({ pin: pinFor(), outDir: dist, fetchImpl: fakeRelease(served), tmpRoot })).rejects.toThrow(message)

    expect(existsSync(join(dist, 'unity'))).toBe(false)
    expect(readdirSync(tmpRoot)).toEqual([])
  })

  it('fails when the server announces a different size', async () => {
    const fetchImpl = fakeRelease(CONTENT, { contentLength: 999 })
    await expect(assembleRelease({ pin: pinFor(), outDir: builtDist(), fetchImpl, tmpRoot: tempDir() })).rejects.toThrow(/announces 999 bytes/)
  })

  it('refuses an unconfigured pin before downloading anything', async () => {
    const fetchImpl = fakeRelease()
    await expect(assembleRelease({ pin: UNCONFIGURED, outDir: builtDist(), fetchImpl })).rejects.toThrow(/unconfigured/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('refuses an output that was not built yet', async () => {
    const empty = tempDir()
    await expect(assembleRelease({ pin: pinFor(), outDir: empty, fetchImpl: fakeRelease() })).rejects.toThrow(/run the production build first/)
  })

  it('refuses to mix with the Development Build copied into dist/', async () => {
    const dist = builtDist()
    mkdirSync(join(dist, 'unity/Build'), { recursive: true })
    writeFileSync(join(dist, 'unity/Build', 'ReflexLab.wasm'), 'development build')
    await expect(assembleRelease({ pin: pinFor(), outDir: dist, fetchImpl: fakeRelease() })).rejects.toThrow(/already holds other files \(ReflexLab\.wasm\)/)
  })

  it('never assembles into public/ (the local Development Build)', async () => {
    const publicDir = new URL('../public', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
    const fetchImpl = fakeRelease()
    await expect(assembleRelease({ pin: pinFor(), outDir: publicDir, fetchImpl })).rejects.toThrow(/never assemble into public/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('verifyAssembled reports a file changed after assembly', async () => {
    const dist = builtDist()
    await assembleRelease({ pin: pinFor(), outDir: dist, fetchImpl: fakeRelease(), tmpRoot: tempDir() })
    writeFileSync(join(dist, 'unity/Build', 'ReflexLab.data.br'), Buffer.from(`fake ReflexLab.data.br payload ${'z'.repeat(7)}`))
    expect(verifyAssembled(dist, pinFor()).join()).toMatch(/ReflexLab\.data\.br: SHA-256 differs/)
  })
})
