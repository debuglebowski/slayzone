/**
 * The task picked in the Triage view, shared by every surface: the panel writes it on a
 * pick (row, J/K); the Triage space block reads it to mark that row; a block row or a
 * notification asks the panel to show a task ({@link requestTriageTask}), which the
 * panel answers once (scrolls to it) and clears.
 *
 * Session-only, in memory, like the review inbox's selection.
 *
 * @module tasks/client/triage/selection
 */
import { useSyncExternalStore } from 'react'

let selected: string | null = null
let request: string | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function emit(): void {
  for (const l of listeners) l()
}

const selectedSnapshot = (): string | null => selected
const requestSnapshot = (): string | null => request

/** The picked task's id (null: none); re-renders when it changes. */
export function useTriageSelection(): string | null {
  return useSyncExternalStore(subscribe, selectedSnapshot, selectedSnapshot)
}

/** Pick `taskId` (null: none): the panel's own pick. */
export function selectTriageTask(taskId: string | null): void {
  if (selected === taskId) return
  selected = taskId
  emit()
}

/** The picked task now (event handlers; render code uses {@link useTriageSelection}). */
export function getTriageSelection(): string | null {
  return selected
}

/** Show `taskId` in the Triage panel: pick it and ask the panel to bring it into view. */
export function requestTriageTask(taskId: string): void {
  if (selected === taskId && request === taskId) return
  selected = taskId
  request = taskId
  emit()
}

/** The task a surface asked the panel to show, not yet answered (null: none). */
export function useTriageRequest(): string | null {
  return useSyncExternalStore(subscribe, requestSnapshot, requestSnapshot)
}

/** The panel answered the request (or cannot: the task left triage). */
export function clearTriageRequest(): void {
  if (request === null) return
  request = null
  emit()
}
