/**
 * Where a view dragged in the sidebar lands among ALL views (a block may show only some):
 * the index of the view it was dropped on, for `moveView`. Null: no move.
 */
export function viewDropIndex(
  all: ReadonlyArray<{ id: string }>,
  activeId: string,
  overId: string | null
): number | null {
  if (!overId || overId === activeId) return null
  const to = all.findIndex((v) => v.id === overId)
  return to < 0 ? null : to
}
