import { useCallback, useMemo, useState } from 'react'
import { useAgentTurns, type AgentTurnRange } from '@slayzone/agent-turns/client'
import { clearFocusedCommit, useFocusedCommit } from './commit-focus'

/**
 * Agent-turn selection for the continuous-flow chip row. Owns the selected turn,
 * the refresh key that re-runs the server-side turn filter, and the derived
 * from/to sha range used to scope the snapshot fetch.
 */
export function useGitDiffTurns(taskId: string | null, targetPath: string | null) {
  const [selectedTurnId, setTurnId] = useState<string | 'all'>('all')
  // A commit opened from a chip (`commit-focus.ts`) wins over the turn selection;
  // picking a turn (or All turns) lets it go.
  const focusedCommit = useFocusedCommit(taskId)
  const setSelectedTurnId = useCallback(
    (id: string | 'all') => {
      if (taskId) clearFocusedCommit(taskId)
      setTurnId(id)
    },
    [taskId]
  )
  const clearCommit = useCallback(() => {
    if (taskId) clearFocusedCommit(taskId)
  }, [taskId])
  // Bumped after each working-tree snapshot fetch (via refreshTurns) so the turn
  // list re-runs the server-side filter — turns whose files no longer appear in
  // `git status` get pruned (and stop occupying a numbered slot).
  const [turnsRefreshKey, setTurnsRefreshKey] = useState(0)
  const turns = useAgentTurns(taskId, targetPath, turnsRefreshKey)
  const selectedTurn: AgentTurnRange | null = useMemo(
    () => (selectedTurnId === 'all' ? null : (turns.find((t) => t.id === selectedTurnId) ?? null)),
    [selectedTurnId, turns]
  )
  // If the selected turn was filtered out (its files are no longer in working
  // tree changes), fall back to "All turns" — otherwise the chip row would show
  // no active button and the diff would silently switch to all-turns mode
  // without the user realizing. Checked while rendering, so no commit shows a
  // vanished turn as selected.
  if (selectedTurnId !== 'all' && !turns.some((t) => t.id === selectedTurnId)) {
    setTurnId('all')
  }

  // Resolve effective sha range for the current turn selection. For the first
  // turn (no prior snapshot), use the snapshot's parent commit (= HEAD at the
  // moment the snapshot was taken). git accepts `<sha>^` syntax, so the fallback
  // diffs against HEAD-at-snap-time, NOT the empty tree.
  const fromSha = focusedCommit
    ? `${focusedCommit}^`
    : selectedTurn
      ? (selectedTurn.prev_snapshot_sha ?? `${selectedTurn.snapshot_sha}^`)
      : undefined
  const toSha = focusedCommit ?? (selectedTurn ? selectedTurn.snapshot_sha : undefined)

  const refreshTurns = useCallback(() => setTurnsRefreshKey((k) => k + 1), [])

  return {
    selectedTurnId,
    setSelectedTurnId,
    turns,
    fromSha,
    toSha,
    refreshTurns,
    focusedCommit,
    clearCommit
  }
}
