import { describe, expect, it } from 'vitest'

import { loadingPhase } from './loadingPhase'

describe('loading phase (real Unity progress only)', () => {
  it('is indeterminate before Unity reports any progress', () => {
    expect(loadingPhase({ kind: 'idle' })).toEqual({ phase: 'waiting' })
    expect(loadingPhase({ kind: 'loading', progress: 0 })).toEqual({ phase: 'waiting' })
  })

  it('shows the download share of the reported progress (Unity reports 0.9 when downloaded)', () => {
    expect(loadingPhase({ kind: 'loading', progress: 0.09 })).toEqual({ phase: 'downloading', percent: 10 })
    expect(loadingPhase({ kind: 'loading', progress: 0.45 })).toEqual({ phase: 'downloading', percent: 50 })
    expect(loadingPhase({ kind: 'loading', progress: 0.8999 })).toEqual({ phase: 'downloading', percent: 99 })
  })

  it('switches to an indeterminate "starting" phase once the download is complete', () => {
    expect(loadingPhase({ kind: 'loading', progress: 0.9 })).toEqual({ phase: 'starting' })
    expect(loadingPhase({ kind: 'loading', progress: 1 })).toEqual({ phase: 'starting' })
  })

  it('shows nothing once the game runs or failed', () => {
    expect(loadingPhase({ kind: 'running' })).toBeNull()
    expect(loadingPhase({ kind: 'error', message: 'x' })).toBeNull()
  })
})
