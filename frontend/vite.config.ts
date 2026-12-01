import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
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
})
