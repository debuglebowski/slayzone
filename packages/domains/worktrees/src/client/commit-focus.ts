import { useSyncExternalStore } from 'react'

/**
 * The commit a task's git panel shows, set from outside it (a commit chip clicked in a
 * chat or a report: `slayzone://commit/<sha>`). While set, the panel's diff is that
 * commit (`<sha>^..<sha>`) instead of the working tree or an agent turn; picking a turn
 * or closing the banner clears it.
 */

const focused = new Map<string, string>()
const listeners = new Set<() => void>()

function emit(): void {
  for (const l of listeners) l()
}

export function focusCommit(taskId: string, sha: string): void {
  if (focused.get(taskId) === sha) return
  focused.set(taskId, sha)
  emit()
}

export function clearFocusedCommit(taskId: string): void {
  if (focused.delete(taskId)) emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useFocusedCommit(taskId: string | null): string | null {
  return useSyncExternalStore(subscribe, () => (taskId ? (focused.get(taskId) ?? null) : null))
}

/** Test seam. */
export function __resetFocusedCommitsForTest(): void {
  focused.clear()
  emit()
}
