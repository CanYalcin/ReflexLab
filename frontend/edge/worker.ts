// Cloudflare Worker entry point for ReflexTest (the public product; the codebase is ReflexLab), D27.
//
// Workers Static Assets serves every file in dist/ directly, without running this code (free and
// unlimited). wrangler.jsonc routes only /api and /api/* here first (assets.run_worker_first);
// those go to the API proxy (edge/apiProxy.ts). Anything else reaches this code only when no
// static file matched (an SPA deep link such as /play, or a missing file): it is answered by the
// assets binding, which applies the SPA fallback (index.html), plus the static security headers,
// because _headers does not apply to responses returned by Worker code.
//
// Bindings: ASSETS (wrangler.jsonc), API_ORIGIN (a wrangler.jsonc variable per environment) and
// PROXY_AUTH_SECRET (a secret per Worker, set with `wrangler secret put`; never in a file).

import { handleApiRequest, isApiPath, type ProxyEnv } from './apiProxy'
import { STATIC_SECURITY_HEADERS } from './staticHeaders'

/** The Static Assets binding: the part of its API this Worker uses (no workers-types needed). */
export type AssetsBinding = { fetch(request: Request): Promise<Response> }

export type WorkerEnv = ProxyEnv & { ASSETS: AssetsBinding }

/** An asset response with the static security headers (headers of asset responses are immutable). */
export function withStaticSecurityHeaders(asset: Response): Response {
  const response = new Response(asset.body, asset)
  for (const [name, value] of Object.entries(STATIC_SECURITY_HEADERS)) response.headers.set(name, value)
  return response
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (isApiPath(new URL(request.url).pathname)) return handleApiRequest(request, env)
    return withStaticSecurityHeaders(await env.ASSETS.fetch(request))
  },
}
