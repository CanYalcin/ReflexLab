import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

import { workerDeployChecks } from './deploy/workerConfig.ts'
import { resolveUnityBuildProfile, UNITY_BUILD_ENV } from './src/game/unityBuild.ts'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Which Unity build the app loads (src/game/unityBuild.ts). Unset: the local Development Build.
  // The deployment builds with VITE_UNITY_BUILD=production. An unknown value stops dev, build and
  // test alike instead of silently picking file names.
  const unityBuild = resolveUnityBuildProfile(loadEnv(mode, process.cwd(), 'VITE_')[UNITY_BUILD_ENV])

  return {
    // workerDeployChecks runs after `vite build` only: wrangler.jsonc, _headers, the CSP hash, leaks and the
    // Unity file names of the selected build (deploy/workerConfig.ts).
    plugins: [react(), workerDeployChecks(unityBuild)],
    server: {
      port: 5173,
      // The API's ALLOWED_ORIGINS expects exactly http://localhost:5173; never drift to 5174.
      strictPort: true,
      proxy: {
        // Single origin in development: the browser only talks to Vite.
        // 127.0.0.1 rather than localhost: on Windows, localhost resolves to ::1 first,
        // and the API container listens on IPv4 loopback only.
        // changeOrigin stays false, so the browser's Origin header reaches the API unchanged.
        '/api': { target: 'http://127.0.0.1:8000' },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      restoreMocks: true,
      unstubGlobals: true,
    },
  }
})
