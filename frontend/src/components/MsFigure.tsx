/**
 * Milliseconds as a figure with a smaller unit (D25): "244.3 ms" reads and copies as text, while
 * the number stays the visual focus. An em dash when there is no value.
 */
export function MsFigure({ value }: { value: number | null }) {
  if (value === null) return <>—</>
  return (
    <>
      {value}
      <span className="stat-unit"> ms</span>
    </>
  )
}
