/**
 * Opener list movement (R01.8). Pure and React-free so the first-row/last-row
 * rule is testable without a DOM. The settings page disables the unused
 * direction; this guard keeps a stray click from reordering the list anyway.
 */

/**
 * Move one list entry by one position.
 * @param ids - the current opener ids, in config order.
 * @param index - the row the user moved.
 * @param delta - `-1` for up, `1` for down.
 * @returns a new id list, or undefined when the move would leave the list.
 */
export function movedIds(ids: readonly string[], index: number, delta: number): readonly string[] | undefined {
  const target = index + delta
  if (index < 0 || index >= ids.length || target < 0 || target >= ids.length) return undefined
  const moved = ids[index]
  const displaced = ids[target]
  if (moved === undefined || displaced === undefined) return undefined
  const next = [...ids]
  next[index] = displaced
  next[target] = moved
  return next
}
