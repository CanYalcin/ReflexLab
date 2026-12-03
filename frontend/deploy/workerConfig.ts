// Cloudflare Workers deployment checks (D27): wrangler.jsonc, public/_headers, the CSP hash of the
// inline theme script, the Unity files of the selected build, and leaks in the build output. Runs
// at the end of every `vite build` (workerDeployChecks in vite.config.ts), so CI and the deployment
// fail on drift instead of shipping a Worker or page that would break or expose something.

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'

import type { Plugin } from 'vite'

import { parseApiOrigin } from '../edge/apiProxy.ts'
import { STATIC_SECURITY_HEADERS, UNITY_BROTLI_ASSETS, UNITY_BROTLI_CACHE_CONTROL } from '../edge/staticHeaders.ts'
import { unityBuildFiles, UNITY_BUILD_DIR, UNITY_BUILD_ENV, type UnityBuildProfile } from '../src/game/unityBuild.ts'

export const WRANGLER_CONFIG = 'wrangler.jsonc'
export const WORKER_NAME = 'reflextest'
export const PREVIEW_ENV = 'preview'
export const PREVIEW_WORKER_NAME = 'reflextest-preview'
export const PUBLIC_HOSTNAME = 'reflextest.canyalcin.work'
export const WORKER_ENTRY = 'edge/worker.ts'
export const API_ROUTES = ['/api', '/api/*']
/** The three pre-compressed Unity files, by exact path; the Worker sends them with encodeBody: "manual". */
export const UNITY_BROTLI_ROUTES = (({ framework, data, code }) => [framework, data, code])(unityBuildFiles('production')).map(
  (file) => `/${UNITY_BUILD_DIR}/${file}`,
)
/** assets.run_worker_first, exactly: nothing else may run the Worker before the static files. */
export const WORKER_FIRST_ROUTES = [...API_ROUTES, ...UNITY_BROTLI_ROUTES]

export type Report = { errors: string[]; notes: string[] }

// ---- wrangler.jsonc ------------------------------------------------------------------------------

/** JSON with // and /* comments and trailing commas, as Wrangler reads wrangler.jsonc. */
export function parseJsonc(text: string): unknown {
  // Pass 1: drop comments outside strings. Pass 2: drop commas before } or ] outside strings.
  const strip = (input: string, step: (i: number, out: string[]) => number | null) => {
    const out: string[] = []
    let inString = false
    for (let i = 0; i < input.length; i++) {
      const c = input[i]
      if (inString) {
        out.push(c)
        if (c === '\\') out.push(input[++i] ?? '')
        else if (c === '"') inString = false
        continue
      }
      if (c === '"') {
        inString = true
        out.push(c)
        continue
      }
      const skipTo = step(i, out)
      if (skipTo === null) out.push(c)
      else i = skipTo
    }
    return out.join('')
  }
  const noComments = strip(text, (i) => {
    if (text[i] === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i)
      return end < 0 ? text.length : end - 1
    }
    if (text[i] === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      if (end < 0) throw new Error('unterminated /* comment')
      return end + 1
    }
    return null
  })
  const noTrailingCommas = strip(noComments, (i) =>
    noComments[i] === ',' && /^\s*[}\]]/.test(noComments.slice(i + 1)) ? i : null,
  )
  return JSON.parse(noTrailingCommas)
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const sameSet = (a: unknown, b: string[]) =>
  Array.isArray(a) && a.length === b.length && b.every((item) => a.includes(item))

/** Secrets never belong in wrangler.jsonc: no secret-named keys, no token-like values. */
function findSecrets(value: unknown, path: string, found: string[]): void {
  if (typeof value === 'string') {
    if (/^[A-Za-z0-9_\-+/=]{32,}$/.test(value)) found.push(`${path} looks like a secret value`)
    return
  }
  if (Array.isArray(value)) value.forEach((item, i) => findSecrets(item, `${path}[${i}]`, found))
  else if (isObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (/secret|password|token|private|credential/i.test(key)) found.push(`${path}.${key} is a secret-like key`)
      findSecrets(child, `${path}.${key}`, found)
    }
  }
}

function checkApiOrigin(vars: unknown, label: string, report: Report): string | null {
  const value = isObject(vars) ? vars.API_ORIGIN : undefined
  if (typeof value !== 'string') {
    report.errors.push(`${label}: vars.API_ORIGIN must be set (vars are not inherited by environments)`)
    return null
  }
  if (value === '') {
    report.notes.push(`${label}: API_ORIGIN is empty in the file (fail closed); the deploy workflow injects it from its GitHub Environment`)
    return null
  }
  const origin = parseApiOrigin(value)
  if (!origin) report.errors.push(`${label}: API_ORIGIN must be exactly an https:// origin (got "${value}")`)
  else if (origin.hostname === PUBLIC_HOSTNAME || origin.hostname.endsWith('.workers.dev')) {
    report.errors.push(`${label}: API_ORIGIN must be the Render backend, not a Worker URL (it would loop)`)
  }
  return value.replace(/\/$/, '')
}

/** Check wrangler.jsonc against the D27 design. `frontendDir` resolves `main`. */
export function verifyWranglerConfig(text: string, frontendDir: string): Report {
  const report: Report = { errors: [], notes: [] }
  const fail = (message: string) => report.errors.push(message)
  let config: unknown
  try {
    config = parseJsonc(text)
  } catch (error) {
    fail(`${WRANGLER_CONFIG} is not valid JSONC: ${(error as Error).message}`)
    return report
  }
  if (!isObject(config)) {
    fail(`${WRANGLER_CONFIG} must be an object`)
    return report
  }

  if (config.name !== WORKER_NAME) fail(`name must be "${WORKER_NAME}"`)
  if (config.main !== WORKER_ENTRY) fail(`main must be "${WORKER_ENTRY}"`)
  else if (!existsSync(join(frontendDir, WORKER_ENTRY))) fail(`main points to a missing file: ${WORKER_ENTRY}`)
  if (typeof config.compatibility_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(config.compatibility_date)) {
    fail('compatibility_date must be a YYYY-MM-DD date')
  }
  // Production: no workers.dev URL and no Version URLs (they run against production secrets).
  if (config.workers_dev !== false) fail('workers_dev must be false for production')
  if (config.preview_urls !== false) fail('preview_urls must be false (Version URLs use production secrets)')

  const assets = config.assets
  if (!isObject(assets)) fail('assets must be configured')
  else {
    if (assets.directory !== './dist' && assets.directory !== 'dist') fail('assets.directory must be the Vite output, ./dist')
    if (assets.binding !== 'ASSETS') fail('assets.binding must be "ASSETS"')
    if (assets.not_found_handling !== 'single-page-application') {
      fail('assets.not_found_handling must be "single-page-application" (React Router)')
    }
    if (!sameSet(assets.run_worker_first, WORKER_FIRST_ROUTES)) {
      fail(
        `assets.run_worker_first must be exactly ${JSON.stringify(WORKER_FIRST_ROUTES)}: ` +
          'the API and the three pre-compressed Unity files by exact path; other static files must not run the Worker',
      )
    }
  }

  if (config.routes === undefined && config.route === undefined) {
    report.notes.push(`No custom domain yet: ${PUBLIC_HOSTNAME} is added at launch`)
  } else if (
    config.route !== undefined ||
    !Array.isArray(config.routes) ||
    config.routes.length !== 1 ||
    !isObject(config.routes[0]) ||
    config.routes[0].pattern !== PUBLIC_HOSTNAME ||
    config.routes[0].custom_domain !== true
  ) {
    fail(`routes may only hold the custom domain { "pattern": "${PUBLIC_HOSTNAME}", "custom_domain": true }`)
  }
  const production = checkApiOrigin(config.vars, 'production', report)

  const envs = isObject(config.env) ? config.env : {}
  const extra = Object.keys(envs).filter((name) => name !== PREVIEW_ENV)
  if (extra.length > 0) fail(`unexpected environments: ${extra.join(', ')}`)
  const preview = envs[PREVIEW_ENV]
  if (!isObject(preview)) fail(`env.${PREVIEW_ENV} (the isolated preview Worker) must be configured`)
  else {
    if (preview.name !== PREVIEW_WORKER_NAME) fail(`env.${PREVIEW_ENV}.name must be "${PREVIEW_WORKER_NAME}"`)
    if (preview.workers_dev !== true) fail(`env.${PREVIEW_ENV}.workers_dev must be true (its only URL)`)
    if (preview.preview_urls !== false) fail(`env.${PREVIEW_ENV}.preview_urls must be false`)
    if (preview.routes !== undefined || preview.route !== undefined) fail(`env.${PREVIEW_ENV} must not have routes`)
    if (preview.assets !== undefined) fail(`env.${PREVIEW_ENV} must inherit assets, not override them`)
    const previewOrigin = checkApiOrigin(preview.vars, `env.${PREVIEW_ENV}`, report)
    if (production && previewOrigin && production === previewOrigin) {
      fail('the preview Worker must not use the production API_ORIGIN (production backend and database)')
    }
  }

  const secrets: string[] = []
  findSecrets(config, WRANGLER_CONFIG, secrets)
  for (const finding of secrets) fail(`${finding}: secrets are set with \`wrangler secret put\`, never in the file`)
  return report
}

// ---- _headers (https://developers.cloudflare.com/workers/static-assets/headers/) ----------------

export type HeaderRule = { pattern: string; lines: Array<{ name: string; value: string } | { detach: string }> }

/** Parse a _headers file: a URL pattern line, then indented `Name: value` or `! Name` lines. */
export function parseHeadersFile(text: string): HeaderRule[] {
  const rules: HeaderRule[] = []
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    if (!/^\s/.test(raw)) {
      rules.push({ pattern: raw.trim(), lines: [] })
      continue
    }
    const rule = rules.at(-1)
    if (!rule) throw new Error(`_headers: header line before any URL pattern: ${raw.trim()}`)
    const line = raw.trim()
    if (line.startsWith('!')) {
      rule.lines.push({ detach: line.slice(1).trim().toLowerCase() })
      continue
    }
    const colon = line.indexOf(':')
    if (colon <= 0) throw new Error(`_headers: not a "Name: value" line: ${line}`)
    rule.lines.push({ name: line.slice(0, colon).trim().toLowerCase(), value: line.slice(colon + 1).trim() })
  }
  return rules
}

/** A URL pattern (`*` splat, `:name` placeholder) against a path. */
export function patternMatches(pattern: string, path: string): boolean {
  const regex = pattern
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]\w*/g, '[^/]+'))
    .join('.*')
  return new RegExp(`^${regex}$`).test(path)
}

/**
 * The headers added for `path`, as documented: every matching rule applies in file order, a header
 * set twice is joined with ", ", and `! Name` removes what earlier rules added.
 */
export function headersForPath(rules: HeaderRule[], path: string): Map<string, string> {
  const headers = new Map<string, string>()
  for (const rule of rules) {
    if (!patternMatches(rule.pattern, path)) continue
    for (const line of rule.lines) {
      if ('detach' in line) headers.delete(line.detach)
      else headers.set(line.name, headers.has(line.name) ? `${headers.get(line.name)}, ${line.value}` : line.value)
    }
  }
  return headers
}

export function parseCsp(policy: string): Map<string, string[]> {
  const directives = new Map<string, string[]>()
  for (const part of policy.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/)
    if (name) directives.set(name.toLowerCase(), values)
  }
  return directives
}

/** CSP source expressions ('sha256-…') for every inline <script> in the HTML, in order. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = []
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(match[1])) continue
    hashes.push(`'sha256-${createHash('sha256').update(match[2], 'utf8').digest('base64')}'`)
  }
  return hashes
}

/** The Unity production files' headers, as public/_headers and edge/staticHeaders.ts must set them. */
export const UNITY_BROTLI_TYPES: Record<string, string> = {
  [unityBuildFiles('production').framework]: 'application/javascript',
  [unityBuildFiles('production').code]: 'application/wasm',
  [unityBuildFiles('production').data]: 'application/octet-stream',
}
export const UNITY_BROTLI_CACHE = UNITY_BROTLI_CACHE_CONTROL

/**
 * The Worker's table of pre-compressed Unity files (edge/staticHeaders.ts) against the production
 * file names (src/game/unityBuild.ts), which are also the exact run_worker_first routes.
 */
export function verifyUnityBrotliAssets(assets: Readonly<Record<string, string>> = UNITY_BROTLI_ASSETS): string[] {
  const errors: string[] = []
  const expected = Object.entries(UNITY_BROTLI_TYPES).map(([file, type]) => [`/${UNITY_BUILD_DIR}/${file}`, type])
  for (const [path, type] of expected) {
    if (assets[path] !== type) errors.push(`edge/staticHeaders.ts UNITY_BROTLI_ASSETS must map ${path} to ${type}`)
  }
  for (const path of Object.keys(assets)) {
    if (!UNITY_BROTLI_ROUTES.includes(path)) errors.push(`edge/staticHeaders.ts UNITY_BROTLI_ASSETS has an unknown file: ${path}`)
  }
  return errors
}

/** Check the rules of a _headers file (independent of any build output). */
export function verifyHeadersFile(text: string): string[] {
  const errors: string[] = []
  const rules = parseHeadersFile(text)
  const site = headersForPath(rules, '/')
  const expected = new Map(Object.entries(STATIC_SECURITY_HEADERS).map(([name, value]) => [name.toLowerCase(), value]))
  for (const [name, value] of expected) {
    if (site.get(name) !== value) errors.push(`_headers /* must set ${name} exactly as edge/staticHeaders.ts does`)
  }
  for (const name of site.keys()) {
    if (!expected.has(name)) errors.push(`_headers /* sets ${name}, which edge/staticHeaders.ts lacks (the Worker would not add it)`)
  }
  for (const [file, type] of Object.entries(UNITY_BROTLI_TYPES)) {
    const headers = headersForPath(rules, `/${UNITY_BUILD_DIR}/${file}`)
    if (headers.get('content-encoding') !== 'br') errors.push(`_headers: ${file} needs Content-Encoding: br`)
    if (headers.get('content-type') !== type) errors.push(`_headers: ${file} needs Content-Type: ${type}`)
    if (headers.get('cache-control') !== UNITY_BROTLI_CACHE) errors.push(`_headers: ${file} needs Cache-Control: ${UNITY_BROTLI_CACHE}`)
  }
  const loader = headersForPath(rules, `/${UNITY_BUILD_DIR}/${unityBuildFiles('production').loader}`)
  if (loader.has('content-encoding')) errors.push('_headers: the Unity loader is not compressed; no Content-Encoding')
  errors.push(...verifyUnityBrotliAssets())
  return errors
}

// ---- The build output ------------------------------------------------------------------------------

/** Text that must never reach the browser: the backend host, the proxy secret's name or header. */
const LEAK_PATTERNS = [/onrender\.com/i, /PROXY_AUTH_SECRET/, /X-ReflexLab-Proxy-Secret/i]
const TEXT_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.txt', '.svg', '.map', ''])

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    return statSync(path).isDirectory() ? listFiles(path) : [path]
  })
}

/** Check a built static assets directory (dist/) for the given Unity build profile. */
export function verifyBuildOutput(outDir: string, profile: UnityBuildProfile): Report {
  const report: Report = { errors: [], notes: [] }
  const fail = (message: string) => report.errors.push(message)
  const read = (file: string) => readFileSync(join(outDir, file), 'utf8')

  if (existsSync(join(outDir, '_routes.json'))) fail('_routes.json is a Cloudflare Pages file; Workers route with run_worker_first')

  if (!existsSync(join(outDir, '_headers'))) fail('_headers is missing from the build output')
  else if (!existsSync(join(outDir, 'index.html'))) fail('index.html is missing from the build output')
  else {
    const headersText = read('_headers')
    report.errors.push(...verifyHeadersFile(headersText))
    const csp = headersForPath(parseHeadersFile(headersText), '/').get('content-security-policy') ?? ''
    const allowed = (parseCsp(csp).get('script-src') ?? []).filter((source) => source.startsWith("'sha256-"))
    const actual = inlineScriptHashes(read('index.html'))
    const missing = actual.filter((hash) => !allowed.includes(hash))
    const stale = allowed.filter((hash) => !actual.includes(hash))
    if (missing.length > 0) {
      fail(`script-src lacks the hash of an inline script in index.html: ${missing.join(' ')} (update public/_headers and edge/staticHeaders.ts)`)
    }
    if (stale.length > 0) fail(`script-src allows a hash no inline script has: ${stale.join(' ')}`)
  }

  const buildDir = join(outDir, UNITY_BUILD_DIR)
  for (const file of listFiles(outDir)) {
    const name = relative(outDir, file).replaceAll('\\', '/')
    const base = name.split('/').at(-1) ?? name
    if (/^\.(dev\.vars|env)/.test(base)) fail(`${name} must never be in the build output`)
    if (file.startsWith(buildDir) || !TEXT_EXTENSIONS.has(extname(file))) continue
    const text = readFileSync(file, 'utf8')
    for (const pattern of LEAK_PATTERNS) if (pattern.test(text)) fail(`${name} contains ${pattern.source}`)
  }

  const expected = Object.values(unityBuildFiles(profile))
  if (existsSync(buildDir)) {
    const missing = expected.filter((file) => !existsSync(join(buildDir, file)))
    if (missing.length > 0) {
      fail(
        `${UNITY_BUILD_ENV}=${profile}, but ${UNITY_BUILD_DIR} lacks ${missing.join(', ')}. ` +
          (profile === 'production'
            ? 'Production needs the Brotli build from the pinned GitHub Release.'
            : 'Copy the Development Build to public/unity/Build, or build with the production files.'),
      )
    }
  } else {
    report.notes.push(`No Unity files in the output; the deployment must add ${UNITY_BUILD_DIR}/{${expected.join(',')}}.`)
  }
  return report
}

/** Vite plugin: after every `vite build`, check wrangler.jsonc and the output; fail on any error. */
export function workerDeployChecks(profile: UnityBuildProfile): Plugin {
  let root = ''
  let outDir = ''
  return {
    name: 'reflexlab-worker-deploy-checks',
    apply: 'build',
    configResolved(config) {
      root = config.root
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      const configPath = join(root, WRANGLER_CONFIG)
      const wrangler: Report = existsSync(configPath)
        ? verifyWranglerConfig(readFileSync(configPath, 'utf8'), root)
        : { errors: [`${WRANGLER_CONFIG} is missing`], notes: [] }
      const output = verifyBuildOutput(outDir, profile)
      for (const note of [...wrangler.notes, ...output.notes]) console.info(`[worker-checks] ${note}`)
      const errors = [...wrangler.errors, ...output.errors]
      if (errors.length > 0) throw new Error(`Cloudflare Worker deployment check failed:\n- ${errors.join('\n- ')}`)
      console.info(`[worker-checks] OK: wrangler.jsonc, _headers, CSP hash, no leaks, ${profile} Unity file names`)
    },
  }
}
