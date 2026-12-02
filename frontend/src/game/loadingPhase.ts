import type { UnityStatus } from './unityHost'

/**
 * Unity's loader reports 0 → 0.9 while it downloads the build (from the bytes received) and 1
 * once the instance exists (D25). Only real values are shown: no number before the first report.
 */
export const DOWNLOAD_DONE = 0.9

export type LoadingPhase =
  | { phase: 'waiting' } // no progress reported yet: indeterminate
  | { phase: 'downloading'; percent: number } // real download progress
  | { phase: 'starting' } // downloaded; Unity is compiling and starting: indeterminate

export function loadingPhase(status: UnityStatus): LoadingPhase | null {
  if (status.kind === 'idle') return { phase: 'waiting' }
  if (status.kind !== 'loading') return null
  if (status.progress >= DOWNLOAD_DONE) return { phase: 'starting' }
  if (status.progress > 0) return { phase: 'downloading', percent: Math.floor((status.progress / DOWNLOAD_DONE) * 100) }
  return { phase: 'waiting' }
}
