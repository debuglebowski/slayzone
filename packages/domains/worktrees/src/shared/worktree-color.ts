// Deterministic worktree-color palette + slot assignment. Pure (zero deps) worktree
// domain logic — lives in /shared so both worktrees/main (color-registry) and renderer
// consumers can use it without a renderer (@slayzone/ui) dependency. Previously lived in
// @slayzone/ui, which forced a backwards main→ui edge.
export const WORKTREE_COLORS = [
  '#6366f1',
  '#f59e0b',
  '#10b981',
  '#ef4444',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#84cc16'
]

/**
 * Stable non-negative number for a worktree path (picks its palette slot).
 * Equals |Java String.hashCode(path)| over UTF-16 code units — existing
 * worktree colours depend on these exact numbers, so never change the math.
 */
export function hashStr(path: string): number {
  let acc = 0
  for (let i = 0; i < path.length; i++) {
    // acc * 31 + c, wrapped to a signed 32-bit int
    acc = (Math.imul(acc, 31) + path.charCodeAt(i)) | 0
  }
  return Math.abs(acc)
}

export function assignWorktreeColors(paths: string[]): Map<string, string> {
  const map = new Map<string, string>()
  const sorted = [...paths].sort()
  const used = new Set<number>()
  for (const p of sorted) {
    let idx = hashStr(p) % WORKTREE_COLORS.length
    while (used.has(idx) && used.size < WORKTREE_COLORS.length)
      idx = (idx + 1) % WORKTREE_COLORS.length
    used.add(idx)
    map.set(p, WORKTREE_COLORS[idx])
  }
  return map
}

export function assignNewWorktreeColors(
  newPaths: string[],
  existing: ReadonlyMap<string, string>
): Map<string, string> {
  const out = new Map(existing)
  const used = new Set<number>()
  for (const color of existing.values()) {
    const idx = WORKTREE_COLORS.indexOf(color)
    if (idx >= 0) used.add(idx)
  }
  const toAssign = [...newPaths].filter((p) => !out.has(p)).sort()
  for (const p of toAssign) {
    let idx = hashStr(p) % WORKTREE_COLORS.length
    while (used.has(idx) && used.size < WORKTREE_COLORS.length)
      idx = (idx + 1) % WORKTREE_COLORS.length
    used.add(idx)
    out.set(p, WORKTREE_COLORS[idx])
  }
  return out
}
