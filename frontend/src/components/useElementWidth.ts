import { useCallback, useState } from 'react'

/**
 * The rendered width of an element, kept current with a ResizeObserver (its notifications arrive
 * before the next paint, so a drawing sized from it never shows at the wrong size). Until the
 * first measurement, or where ResizeObserver is missing, `fallback` is returned.
 */
export function useElementWidth<T extends Element>(fallback: number): [(element: T | null) => (() => void) | void, number] {
  const [width, setWidth] = useState(0)

  const ref = useCallback((element: T | null) => {
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.round(entry.contentRect.width))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return [ref, width > 0 ? width : fallback]
}
