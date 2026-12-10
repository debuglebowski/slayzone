/** The one after (`step` 1) or before (-1) `currentId`, round the list; outside it: the first. */
export function cycleTasks(
  ids: readonly string[],
  currentId: string | null,
  step: 1 | -1
): string | null {
  if (ids.length === 0) return null
  const i = currentId ? ids.indexOf(currentId) : -1
  if (i === -1) return ids[0]
  return ids[(i + step + ids.length) % ids.length]
}
