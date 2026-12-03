// Cloudflare Worker entry point for ReflexTest (the public product; the codebase is ReflexLab), D27.
//
// Workers Static Assets serves every file in dist/ directly, without running this code (free and
// unlimited). wrangler.jsonc routes only these here first (assets.run_worker_first):
// - /api and /api/*: the API proxy (edge/apiProxy.ts);
// - exactly the three pre-compressed Unity production files (UNITY_BROTLI_ASSETS), which must be
//   sent with encodeBody: "manual" (unityBrotliResponse below).
// Anything else reaches this code only when no static file matched (an SPA deep link such as /play,
// or a missing file): it is answered by the assets binding, which applies the SPA fallback
// (index.html), plus the static security headers, because _headers does not apply to responses
// returned by Worker code.
//
// Bindings: ASSETS (wrangler.jsonc), API_ORIGIN (a wrangler.jsonc variable per environment) and
// PROXY_AUTH_SECRET (a secret per Worker, set with `wrangler secret put`; never in a file).

import { handleApiRequest, isApiPath, type ProxyEnv } from './apiProxy'
import { STATIC_SECURITY_HEADERS, UNITY_BROTLI_ASSETS, UNITY_BROTLI_CACHE_CONTROL } from './staticHeaders'

/** The Static Assets binding: the part of its API this Worker uses (no workers-types needed). */
export type AssetsBinding = { fetch(request: Request): Promise<Response> }

export type WorkerEnv = ProxyEnv & { ASSETS: AssetsBinding }

/**
 * Cloudflare's addition to ResponseInit, absent from the DOM types. By default ("automatic") the
 * runtime compresses the body as its Content-Encoding header says; "manual" sends the body bytes
 * as they are, for a body that is already encoded.
 * https://developers.cloudflare.com/workers/runtime-apis/response/
 */
type WorkersResponseInit = ResponseInit & { encodeBody: 'manual' }

/** An asset response with the static security headers (headers of asset responses are immutable). */
export function withStaticSecurityHeaders(asset: Response): Response {
  const response = new Response(asset.body, asset)
  for (const [name, value] of Object.entries(STATIC_SECURITY_HEADERS)) response.headers.set(name, value)
  return response
}

/**
 * A pre-compressed Unity file from the assets binding, sent as stored: its Brotli bytes unchanged,
 * labelled `Content-Encoding: br` with its own Content-Type, so the browser decompresses it exactly
 * once. Keeps the binding's status, ETag and conditional handling (304, HEAD); the runtime sets
 * Content-Length from the body, if at all. Anything that is not the file itself (the SPA fallback
 * page for a missing file, an error) gets the ordinary asset treatment instead.
 */
export function unityBrotliResponse(asset: Response, contentType: string): Response {
  const isFile = asset.status === 304 || (asset.status === 200 && !asset.headers.get('Content-Type')?.startsWith('text/html'))
  if (!isFile) return withStaticSecurityHeaders(asset)
  const headers = new Headers(asset.headers)
  headers.delete('Content-Length')
  headers.set('Content-Type', contentType)
  headers.set('Content-Encoding', 'br')
  headers.set('Cache-Control', UNITY_BROTLI_CACHE_CONTROL)
  for (const [name, value] of Object.entries(STATIC_SECURITY_HEADERS)) headers.set(name, value)
  const init: WorkersResponseInit = { status: asset.status, statusText: asset.statusText, headers, encodeBody: 'manual' }
  return new Response(asset.body, init)
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (isApiPath(pathname)) return handleApiRequest(request, env)
    if (Object.hasOwn(UNITY_BROTLI_ASSETS, pathname)) {
      return unityBrotliResponse(await env.ASSETS.fetch(request), UNITY_BROTLI_ASSETS[pathname])
    }
    return withStaticSecurityHeaders(await env.ASSETS.fetch(request))
  },
}
