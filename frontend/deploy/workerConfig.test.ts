// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { STATIC_SECURITY_HEADERS, UNITY_BROTLI_ASSETS } from '../edge/staticHeaders.ts'
import { unityBuildFiles } from '../src/game/unityBuild.ts'
import {
  headersForPath,
  inlineScriptHashes,
  parseCsp,
  parseHeadersFile,
  parseJsonc,
  patternMatches,
  verifyBuildOutput,
  verifyHeadersFile,
  verifyUnityBrotliAssets,
  verifyWranglerConfig,
} from './workerConfig.ts'

const FRONTEND = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const source = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
const HEADERS_TEXT = source('public/_headers')
const RULES = parseHeadersFile(HEADERS_TEXT)
const WRANGLER_TEXT = source('wrangler.jsonc')
const headersAt = (path: string) => headersForPath(RULES, path)
const csp = () => parseCsp(headersAt('/').get('content-security-policy') ?? '')

type Config = Record<string, unknown> & {
  assets: Record<string, unknown>
  vars: Record<string, unknown>
  env: { preview: Record<string, unknown> & { vars: Record<string, unknown> } }
}
const config = () => parseJsonc(WRANGLER_TEXT) as Config
const verify = (changed: Config) => verifyWranglerConfig(JSON.stringify(changed), FRONTEND)

// ---- wrangler.jsonc ------------------------------------------------------------------------------

describe('wrangler.jsonc', () => {
  it('passes the checks as committed (API_ORIGIN still empty: notes, no errors)', () => {
    const report = verifyWranglerConfig(WRANGLER_TEXT, FRONTEND)
    expect(report.errors).toEqual([])
    expect(report.notes.join()).toMatch(/API_ORIGIN is empty/)
  })

  it('serves dist/ as static assets with the SPA fallback; only the API and the three Unity .br files run the Worker first', () => {
    const { name, main, assets } = config()
    expect(name).toBe('reflextest')
    expect(main).toBe('edge/worker.ts')
    expect(assets).toEqual({
      directory: './dist',
      binding: 'ASSETS',
      not_found_handling: 'single-page-application',
      run_worker_first: [
        '/api',
        '/api/*',
        '/unity/Build/ReflexLab.framework.js.br',
        '/unity/Build/ReflexLab.data.br',
        '/unity/Build/ReflexLab.wasm.br',
      ],
    })
  })

  it.each(['/api', '/api/auth/me', '/api/sessions/abc', ...Object.keys(UNITY_BROTLI_ASSETS)])('runs the Worker first for %s', (path) => {
    expect(config().assets.run_worker_first as string[]).toSatisfy((rules: string[]) =>
      rules.some((rule) => patternMatches(rule, path)),
    )
  })

  it.each([
    '/',
    '/play',
    '/assets/index-abc.js',
    '/unity/Build/ReflexLab.loader.js',
    '/unity/Build/ReflexLab.wasm',
    '/unity/Build/ReflexLab.data',
    '/unity/Build/ReflexLab.framework.js',
    '/unity/Build/Other.br',
    '/unity/Build/nested/ReflexLab.data.br',
    '/unity/Build/ReflexLab.data.br.map',
    '/favicon.svg',
    '/apix',
  ])('never runs the Worker first for the static path %s', (path) => {
    expect((config().assets.run_worker_first as string[]).some((rule) => patternMatches(rule, path))).toBe(false)
  })

  it('keeps production off workers.dev and Version URLs (they would use production secrets)', () => {
    expect(config().workers_dev).toBe(false)
    expect(config().preview_urls).toBe(false)
  })

  it('isolates previews in a separate Worker with its own variables', () => {
    const preview = config().env.preview
    expect(preview.name).toBe('reflextest-preview')
    expect(preview.workers_dev).toBe(true)
    expect(preview.preview_urls).toBe(false)
    expect(preview.vars).toHaveProperty('API_ORIGIN')
    expect(preview).not.toHaveProperty('routes')
  })

  it('holds no secret: PROXY_AUTH_SECRET appears only in comments', () => {
    expect(JSON.stringify(config())).not.toMatch(/PROXY_AUTH_SECRET|secret/i)
  })

  it.each<[string, (c: Config) => void, RegExp]>([
    ['another name', (c) => (c.name = 'reflexlab'), /name must be "reflextest"/],
    ['a missing entry file', (c) => (c.main = 'edge/nope.ts'), /main must be/],
    ['Version URLs on production', (c) => (c.preview_urls = true), /preview_urls must be false/],
    ['workers.dev on production', (c) => (c.workers_dev = true), /workers_dev must be false/],
    ['run_worker_first: true', (c) => (c.assets.run_worker_first = true), /run_worker_first must be exactly/],
    ['/api/* without /api', (c) => (c.assets.run_worker_first = ['/api/*']), /run_worker_first must be exactly/],
    ['static paths through the Worker', (c) => (c.assets.run_worker_first = ['/api', '/api/*', '/unity/*']), /exactly/],
    ['all Unity files through the Worker', (c) => (c.assets.run_worker_first = ['/api', '/api/*', '/unity/Build/*']), /exactly/],
    ['the Unity .br files left to Static Assets', (c) => (c.assets.run_worker_first = ['/api', '/api/*']), /exactly/],
    ['a glob for the Unity .br files', (c) => (c.assets.run_worker_first = ['/api', '/api/*', '/unity/Build/*.br']), /exactly/],
    [
      'only two of the three Unity files',
      (c) => (c.assets.run_worker_first = ['/api', '/api/*', '/unity/Build/ReflexLab.framework.js.br', '/unity/Build/ReflexLab.data.br']),
      /exactly/,
    ],
    [
      'an extra static file',
      (c) => (c.assets.run_worker_first = [...(config().assets.run_worker_first as string[]), '/unity/Build/ReflexLab.loader.js']),
      /exactly/,
    ],
    ['no SPA fallback', (c) => delete c.assets.not_found_handling, /single-page-application/],
    ['another assets directory', (c) => (c.assets.directory = './public'), /assets\.directory/],
    ['another custom domain', (c) => (c.routes = [{ pattern: 'reflexlab.canyalcin.work', custom_domain: true }]), /routes may only hold/],
    ['an http API_ORIGIN', (c) => (c.vars.API_ORIGIN = 'http://reflextest-api.onrender.com'), /https:\/\/ origin/],
    ['API_ORIGIN with a path', (c) => (c.vars.API_ORIGIN = 'https://reflextest-api.onrender.com/api'), /https:\/\/ origin/],
    ['API_ORIGIN pointing at the Worker', (c) => (c.vars.API_ORIGIN = 'https://reflextest.canyalcin.work'), /would loop/],
    ['no preview environment', (c) => delete (c as { env?: unknown }).env, /env\.preview/],
    ['preview without its own vars', (c) => delete (c.env.preview as { vars?: unknown }).vars, /vars are not inherited/],
    ['Version URLs on preview', (c) => (c.env.preview.preview_urls = true), /env\.preview\.preview_urls/],
    ['a secret in vars', (c) => (c.vars.PROXY_AUTH_SECRET = 'x'), /secret-like key/],
    ['a token-like value', (c) => (c.vars.EXTRA = 'Zm9vYmFyYmF6cXV4cXV1eHF1dXhxdXV4cXV1eA_x'), /looks like a secret value/],
  ])('rejects %s', (_, change, message) => {
    const changed = config()
    change(changed)
    expect(verify(changed).errors.join('\n')).toMatch(message)
  })

  it('rejects a preview Worker that uses the production backend', () => {
    const changed = config()
    changed.vars.API_ORIGIN = 'https://reflextest-api.onrender.com'
    changed.env.preview.vars.API_ORIGIN = 'https://reflextest-api.onrender.com/'
    expect(verify(changed).errors.join()).toMatch(/must not use the production API_ORIGIN/)
  })

  it('accepts real, separate backends and the launch custom domain', () => {
    const changed = config()
    changed.vars.API_ORIGIN = 'https://reflextest-api.onrender.com'
    changed.env.preview.vars.API_ORIGIN = 'https://reflextest-api-preview.onrender.com'
    changed.routes = [{ pattern: 'reflextest.canyalcin.work', custom_domain: true }]
    expect(verify(changed)).toEqual({ errors: [], notes: [] })
  })
})

describe('parseJsonc', () => {
  it('reads comments and trailing commas, and keeps // and /* inside strings', () => {
    const text = '{\n // c\n "a": "https://x/*y*/", /* b */ "b": [1, 2,],\n}'
    expect(parseJsonc(text)).toEqual({ a: 'https://x/*y*/', b: [1, 2] })
  })

  it('keeps escaped quotes inside strings', () => {
    expect(parseJsonc('{"a": "say \\"hi\\" // not a comment"}')).toEqual({ a: 'say "hi" // not a comment' })
  })
})

// ---- public/_headers ---------------------------------------------------------------------------

describe('public/_headers', () => {
  it('passes the header checks', () => {
    expect(verifyHeadersFile(HEADERS_TEXT)).toEqual([])
  })

  it('sets exactly the security headers the Worker adds to its own asset responses', () => {
    const site = headersAt('/')
    const expected = Object.fromEntries(Object.entries(STATIC_SECURITY_HEADERS).map(([k, v]) => [k.toLowerCase(), v]))
    expect(Object.fromEntries(site)).toEqual(expected)
  })

  it('fails the check when the two copies drift apart', () => {
    const drifted = HEADERS_TEXT.replace('X-Frame-Options: DENY', 'X-Frame-Options: SAMEORIGIN')
    expect(verifyHeadersFile(drifted).join()).toMatch(/x-frame-options exactly as edge\/staticHeaders\.ts/)
  })

  const files = unityBuildFiles('production')
  it.each([
    [files.framework, 'application/javascript'],
    [files.code, 'application/wasm'],
    [files.data, 'application/octet-stream'],
  ])('serves %s as Brotli with Content-Type %s, revalidated, not transformed', (file, contentType) => {
    const headers = headersAt(`/unity/Build/${file}`)
    expect(headers.get('content-encoding')).toBe('br')
    expect(headers.get('content-type')).toBe(contentType)
    expect(headers.get('cache-control')).toBe('public, max-age=0, must-revalidate, no-transform')
  })

  it('matches the Worker table of pre-compressed files (edge/staticHeaders.ts) header for header', () => {
    for (const [path, contentType] of Object.entries(UNITY_BROTLI_ASSETS)) {
      expect(headersAt(path).get('content-type')).toBe(contentType)
      expect(headersAt(path).get('content-encoding')).toBe('br')
    }
    expect(verifyUnityBrotliAssets()).toEqual([])
  })

  it.each<[string, Record<string, string>, RegExp]>([
    ['a wrong type', { ...UNITY_BROTLI_ASSETS, '/unity/Build/ReflexLab.wasm.br': 'application/octet-stream' }, /must map \/unity\/Build\/ReflexLab\.wasm\.br to application\/wasm/],
    ['a missing file', Object.fromEntries(Object.entries(UNITY_BROTLI_ASSETS).slice(1)), /must map \/unity\/Build\/ReflexLab\.framework\.js\.br/],
    ['an extra file', { ...UNITY_BROTLI_ASSETS, '/unity/Build/ReflexLab.loader.js': 'text/javascript' }, /unknown file: \/unity\/Build\/ReflexLab\.loader\.js/],
  ])('fails the Worker table check on %s', (_, table, message) => {
    expect(verifyUnityBrotliAssets(table).join('\n')).toMatch(message)
  })

  it('serves the uncompressed loader without Content-Encoding, revalidated', () => {
    const headers = headersAt(`/unity/Build/${files.loader}`)
    expect(headers.has('content-encoding')).toBe(false)
    expect(headers.get('cache-control')).toBe('public, max-age=0, must-revalidate')
  })

  it('never claims Brotli for the uncompressed Development Build files', () => {
    for (const file of Object.values(unityBuildFiles('development'))) {
      expect(headersAt(`/unity/Build/${file}`).has('content-encoding')).toBe(false)
    }
  })

  it("caches Vite's content-hashed assets for a year, immutable", () => {
    expect(headersAt('/assets/index-B9f3kL2a.js').get('cache-control')).toBe('public, max-age=31536000, immutable')
  })

  it.each(['/', '/index.html', '/play', '/favicon.svg'])("leaves %s to the default (max-age=0, must-revalidate)", (path) => {
    expect(headersAt(path).has('cache-control')).toBe(false)
  })

  it('keeps HSTS to this host and the CSP strict', () => {
    expect(headersAt('/').get('strict-transport-security')).toBe('max-age=31536000')
    const scriptSrc = csp().get('script-src') ?? []
    expect(scriptSrc).toEqual(expect.arrayContaining(["'self'", "'wasm-unsafe-eval'", ...inlineScriptHashes(source('index.html'))]))
    const policy = headersAt('/').get('content-security-policy') ?? ''
    expect(policy).not.toMatch(/'unsafe-eval'|'unsafe-inline'|https?:|\*/)
    expect(csp().get('connect-src')).toEqual(["'self'"])
    expect(csp().get('frame-ancestors')).toEqual(["'none'"])
  })

  it('stays within the limits (100 rules, 2,000 characters per line)', () => {
    expect(RULES.length).toBeLessThanOrEqual(100)
    for (const line of HEADERS_TEXT.split('\n')) expect(line.length).toBeLessThanOrEqual(2000)
  })
})

describe('parseHeadersFile and headersForPath (documented semantics)', () => {
  const rules = parseHeadersFile(
    ['# comment', '/*', '  X-A: one', '/docs/*', '  X-A: two', '  ! X-B', '/docs/page', '  X-B: three', ''].join('\n'),
  )

  it('applies every matching rule in order, joining a repeated header with ", "', () => {
    expect(headersForPath(rules, '/docs/page').get('x-a')).toBe('one, two')
  })

  it('detaches only what earlier rules added', () => {
    expect(headersForPath(rules, '/docs/page').get('x-b')).toBe('three')
  })

  it('hashes inline scripts exactly and skips external ones', () => {
    const hashes = inlineScriptHashes('<script>a()</script><script type="module" src="/x.js"></script>')
    expect(hashes).toEqual(["'sha256-qVpDBgj7bpq5hMAcGp3AOc79J3Y1Z4HvySTwKrWDoy4='"]) // sha256("a()")
  })
})

// ---- The build output ----------------------------------------------------------------------------

describe('verifyBuildOutput', () => {
  let outDir = ''
  afterEach(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true })
  })

  function output({ headers = HEADERS_TEXT, html = source('index.html') } = {}) {
    outDir = mkdtempSync(join(tmpdir(), 'reflexlab-worker-'))
    writeFileSync(join(outDir, '_headers'), headers)
    writeFileSync(join(outDir, 'index.html'), html)
    mkdirSync(join(outDir, 'assets'))
    writeFileSync(join(outDir, 'assets', 'index-abc.js'), 'fetch("/api/auth/me")')
    return outDir
  }

  function addUnity(dir: string, profile: 'development' | 'production') {
    mkdirSync(join(dir, 'unity/Build'), { recursive: true })
    for (const file of Object.values(unityBuildFiles(profile))) writeFileSync(join(dir, 'unity/Build', file), 'x')
  }

  it('accepts the real configuration with the matching Unity files', () => {
    const dir = output()
    addUnity(dir, 'production')
    expect(verifyBuildOutput(dir, 'production')).toEqual({ errors: [], notes: [] })
  })

  it('only notes that Unity files must be added when the output has none (CI build)', () => {
    const report = verifyBuildOutput(output(), 'production')
    expect(report.errors).toEqual([])
    expect(report.notes.join()).toContain('ReflexLab.wasm.br')
  })

  it('fails a production build whose output holds only the Development Build', () => {
    const dir = output()
    addUnity(dir, 'development')
    expect(verifyBuildOutput(dir, 'production').errors.join()).toMatch(/VITE_UNITY_BUILD=production.*ReflexLab\.data\.br/)
  })

  it('fails when the Pages-only _routes.json is in the output', () => {
    const dir = output()
    writeFileSync(join(dir, '_routes.json'), '{"version":1,"include":["/api/*"],"exclude":[]}')
    expect(verifyBuildOutput(dir, 'development').errors.join()).toMatch(/_routes\.json is a Cloudflare Pages file/)
  })

  it.each([
    ['the Render host', 'const u = "https://reflextest-api.onrender.com"', /onrender/],
    ['the secret variable name', 'PROXY_AUTH_SECRET', /PROXY_AUTH_SECRET/],
    ['the secret header', 'x-reflexlab-proxy-secret', /Proxy-Secret/],
  ])('fails when a client file contains %s', (_, text, message) => {
    const dir = output()
    writeFileSync(join(dir, 'assets', 'leak.js'), text)
    expect(verifyBuildOutput(dir, 'development').errors.join()).toMatch(message)
  })

  it.each(['.dev.vars', '.dev.vars.preview', '.env', '.env.production'])('fails when %s is in the output', (file) => {
    const dir = output()
    writeFileSync(join(dir, file), 'X=1')
    expect(verifyBuildOutput(dir, 'development').errors.join()).toContain(`${file} must never be in the build output`)
  })

  it('fails when the theme script changed but the CSP hash did not', () => {
    const html = source('index.html').replace('reflexlab-theme', 'reflexlab-theme-v2')
    const { errors } = verifyBuildOutput(output({ html }), 'development')
    expect(errors.join()).toContain('lacks the hash of an inline script')
    expect(errors.join()).toContain('allows a hash no inline script has')
  })
})
