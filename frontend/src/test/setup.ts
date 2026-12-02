import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Vitest globals are disabled, so Testing Library's automatic cleanup is registered here.
afterEach(() => {
  cleanup()
})

// jsdom does not implement scrolling; the app scrolls to the top on navigation (ScrollToTop).
// Test files for the Cloudflare Worker and the deployment checks run in Node, without a window.
if (typeof window !== 'undefined') window.scrollTo = () => {}
