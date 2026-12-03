// @vitest-environment node
// The real Worker (edge/worker.ts) in the pinned Wrangler's local runtime (workerd), with the real
// run_worker_first routes and public/_headers, against Brotli files made here: a client that
// accepts Brotli must receive the stored .br bytes exactly once-encoded, never Brotli inside Brotli
// (the bug found on the preview Worker, M7.5). Raw sockets (node:http) so nothing is decoded on
// the way. Local only: nothing contacts Cloudflare, and all state stays in a temporary directory.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, brotliDecompressSync, constants, gunzipSync } from 'node:zlib'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { STATIC_SECURITY_HEADERS, UNITY_BROTLI_ASSETS } from '../edge/staticHeaders.ts'
import { parseJsonc, WRANGLER_CONFIG } from './workerConfig.ts'

const FRONTEND = fileURLToPath(new URL('..', import.meta.url))
const WRANGLER = join(FRONTEND, 'node_modules', 'wrangler', 'bin', 'wrangler.js')
const STARTUP_MS = 90_000

type Raw = { status: number; headers: IncomingHttpHeaders; body: Buffer }

function get(port: number, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
      res.on('error', reject)
    })
    req.on('error', reject)
    req.end()
  })
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port'))))
    })
  })
}

function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.pid === undefined) return Promise.resolve()
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'])
  else {
    process.kill(-child.pid, 'SIGTERM') // the whole group: Wrangler and its workerd
    setTimeout(() => child.exitCode === null && child.pid && process.kill(-child.pid, 'SIGKILL'), 5_000).unref()
  }
  return exited
}

describe('pre-compressed Unity files in the local Workers runtime (Wrangler, workerd)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reflexlab-brotli-runtime-'))
  const payloads = new Map<string, Buffer>() // path -> the uncompressed content
  const stored = new Map<string, Buffer>() // path -> the .br file as deployed
  let child: ChildProcess | undefined
  let port = 0
  let log = ''

  beforeAll(async () => {
    const repo = parseJsonc(readFileSync(join(FRONTEND, WRANGLER_CONFIG), 'utf8')) as {
      compatibility_date: string
      assets: { run_worker_first: string[] }
    }
    const assets = join(dir, 'assets')
    mkdirSync(join(assets, 'unity', 'Build'), { recursive: true })
    copyFileSync(join(FRONTEND, 'public', '_headers'), join(assets, '_headers'))
    writeFileSync(join(assets, 'index.html'), '<!doctype html><title>ReflexTest</title>')
    writeFileSync(join(assets, 'unity', 'Build', 'ReflexLab.loader.js'), 'function createUnityInstance() {}\n'.repeat(200))
    for (const path of Object.keys(UNITY_BROTLI_ASSETS)) {
      // Compressible but not trivial content, compressed as Unity's production build is.
      const payload = Buffer.from(`${path}\n${randomBytes(48_000).toString('hex')}\n`.repeat(2))
      const br = brotliCompressSync(payload, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } })
      payloads.set(path, payload)
      stored.set(path, br)
      writeFileSync(join(assets, ...path.split('/').filter(Boolean)), br)
    }
    // The real routing (run_worker_first, SPA fallback) and entry point; API_ORIGIN empty (fail closed).
    writeFileSync(
      join(dir, 'wrangler.json'),
      JSON.stringify({
        name: 'reflexlab-brotli-runtime-test',
        main: join(FRONTEND, 'edge', 'worker.ts').replaceAll('\\', '/'),
        compatibility_date: repo.compatibility_date,
        assets: {
          directory: './assets',
          binding: 'ASSETS',
          not_found_handling: 'single-page-application',
          run_worker_first: repo.assets.run_worker_first,
        },
        vars: { API_ORIGIN: '' },
      }),
    )

    port = await freePort()
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('CLOUDFLARE_')))
    child = spawn(
      process.execPath,
      [WRANGLER, 'dev', '--config', join(dir, 'wrangler.json'), '--local', '--ip', '127.0.0.1', '--port', String(port),
        '--persist-to', join(dir, 'state'), '--show-interactive-dev-session=false', '--log-level', 'warn'],
      { cwd: dir, env: { ...env, WRANGLER_SEND_METRICS: 'false', CI: 'true', NO_COLOR: '1' }, detached: process.platform !== 'win32' },
    )
    child.stdout?.on('data', (chunk: Buffer) => (log += chunk.toString()))
    child.stderr?.on('data', (chunk: Buffer) => (log += chunk.toString()))

    const deadline = Date.now() + STARTUP_MS - 5_000
    for (;;) {
      if (child.exitCode !== null) throw new Error(`wrangler dev exited (${child.exitCode}):\n${log}`)
      const ready = await get(port, '/unity/Build/ReflexLab.loader.js').then((r) => r.status === 200, () => false)
      if (ready) break
      if (Date.now() > deadline) throw new Error(`wrangler dev did not start in time:\n${log}`)
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }, STARTUP_MS)

  afterAll(async () => {
    if (child) await stop(child)
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }, 30_000)

  it.each(Object.entries(UNITY_BROTLI_ASSETS))(
    '%s reaches a Brotli client as the stored bytes, labelled br and %s, decoding exactly once',
    async (path, contentType) => {
      const response = await get(port, path, { 'Accept-Encoding': 'br' })

      expect(response.status).toBe(200)
      expect(response.headers['content-encoding']).toBe('br')
      expect(response.headers['content-type']).toBe(contentType)
      expect(response.body.equals(stored.get(path) as Buffer)).toBe(true)
      expect(brotliDecompressSync(response.body).equals(payloads.get(path) as Buffer)).toBe(true)
      expect(response.headers['content-security-policy']).toBe(STATIC_SECURITY_HEADERS['Content-Security-Policy'])
      expect(response.headers['strict-transport-security']).toBe(STATIC_SECURITY_HEADERS['Strict-Transport-Security'])
    },
  )

  it('answers a revalidation with 304 and no body', async () => {
    const path = '/unity/Build/ReflexLab.data.br'
    const etag = (await get(port, path, { 'Accept-Encoding': 'br' })).headers.etag
    expect(etag).toBeTruthy()

    const response = await get(port, path, { 'Accept-Encoding': 'br', 'If-None-Match': etag as string })

    expect(response.status).toBe(304)
    expect(response.body.length).toBe(0)
  })

  it('answers HEAD with the Brotli headers and no body', async () => {
    const response = await get(port, '/unity/Build/ReflexLab.wasm.br', { 'Accept-Encoding': 'br' }, 'HEAD')

    expect(response.status).toBe(200)
    expect(response.headers['content-encoding']).toBe('br')
    expect(response.headers['content-type']).toBe('application/wasm')
    expect(response.body.length).toBe(0)
  })

  it('leaves the uncompressed loader to Static Assets: whatever the transport encoding, it decodes to the file', async () => {
    const response = await get(port, '/unity/Build/ReflexLab.loader.js', { 'Accept-Encoding': 'br' })
    const encoding = response.headers['content-encoding']
    const body = encoding === 'br' ? brotliDecompressSync(response.body) : encoding === 'gzip' ? gunzipSync(response.body) : response.body

    expect(response.status).toBe(200)
    expect(body.toString()).toBe('function createUnityInstance() {}\n'.repeat(200))
  })

  it('still sends /api to the proxy, which fails closed without API_ORIGIN', async () => {
    const response = await get(port, '/api/auth/me')

    expect(response.status).toBe(503)
    expect(response.headers['cache-control']).toBe('no-store')
  })
})
