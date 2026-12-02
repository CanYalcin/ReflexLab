import { describe, expect, it } from 'vitest'

// Vitest replaces CSS imports (even `?raw`) with empty strings, so the file is read with Node's
// fs. The app's tsconfig has no Node types; this cast is the only Node API the tests use.
type NodeFs = { readFileSync(path: string, encoding: 'utf8'): string }
type NodeProcess = { getBuiltinModule(id: 'node:fs'): NodeFs }
const { process } = globalThis as unknown as { process: NodeProcess }
const css = process.getBuiltinModule('node:fs').readFileSync('src/index.css', 'utf8') // run from frontend/

// jsdom does not lay out pages, so the responsive game container (D25) is checked here as a
// contract on the stylesheet, and visually in a real browser.

/** The declarations of the first rule for `selector` after `atRule` (or in the whole file). */
function rule(atRule: string | null, selector: string): string {
  const scope = atRule === null ? css : css.slice(css.indexOf(atRule))
  const start = scope.indexOf(`${selector} {`)
  expect(start, `${selector} after ${atRule ?? 'the start'}`).toBeGreaterThanOrEqual(0)
  return scope.slice(start, scope.indexOf('}', start))
}

describe('game container layout', () => {
  it('is 16:9 by default, capped by the viewport height', () => {
    const play = rule(null, '.play')
    expect(play).toContain('--game-ratio-w: 16;')
    expect(play).toContain('--game-ratio-h: 9;')
    expect(play).toContain(
      'width: min(100%, 960px, calc((100dvh - var(--game-reserve)) * var(--game-ratio-w) / var(--game-ratio-h)));',
    )
    expect(rule(null, '.unity-game')).toContain('aspect-ratio: var(--game-ratio-w, 16) / var(--game-ratio-h, 9);')
  })

  it('is 4:5 on narrow portrait screens', () => {
    const narrow = rule('@media (max-width: 640px) and (orientation: portrait)', '.play')
    expect(narrow).toContain('--game-ratio-w: 4;')
    expect(narrow).toContain('--game-ratio-h: 5;')
  })

  it('reserves less height on short (landscape phone) screens and hides the heading visually', () => {
    expect(rule('@media (max-height: 500px)', '.play')).toContain('--game-reserve: 6rem;')
    expect(rule('@media (max-height: 500px)', '.play > h1')).toContain('clip-path: inset(50%);')
  })
})
