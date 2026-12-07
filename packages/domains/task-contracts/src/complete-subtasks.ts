/**
 * What completing a task does with its open subtasks — the user's default, kept in the
 * Complete dialog and Settings → Tasks.
 *
 * - `ask`: the Complete dialog asks each time (the default).
 * - `task`: complete the task only; its subtasks stay as they are.
 * - `all`: complete the task and every open subtask, without asking.
 */
export type CompleteSubtasksDefault = 'ask' | 'task' | 'all'

/** Per-user setting (unregistered key = the user's own UI state); unset = `ask`. */
export const COMPLETE_SUBTASKS_SETTING = 'complete_task_subtasks'

export const COMPLETE_SUBTASKS_OPTIONS: ReadonlyArray<readonly [CompleteSubtasksDefault, string]> =
  [
    ['ask', 'Ask every time'],
    ['task', 'Complete the task only'],
    ['all', 'Complete with all open subtasks']
  ]

export function parseCompleteSubtasksDefault(
  value: string | null | undefined
): CompleteSubtasksDefault {
  return value === 'task' || value === 'all' ? value : 'ask'
}

/**
 * What Enter (the Complete dialog's main button) does when the task has open subtasks:
 * `with` completes it with the picked subtasks, `only` completes the task alone. The
 * other action is one menu item (or ⌥Enter) away.
 */
export type CompleteEnterAction = 'with' | 'only'

/** Per-user setting; unset = `with`. */
export const COMPLETE_ENTER_ACTION_SETTING = 'complete_task_enter_action'

export function parseCompleteEnterAction(value: string | null | undefined): CompleteEnterAction {
  return value === 'only' ? 'only' : 'with'
}

/**
 * What completing a pinned task does with its pin (a pinned task stays in the sidebar
 * whatever its status): `ask` in the Complete dialog, `unpin` it, or `keep` it pinned.
 */
export type CompletePinnedDefault = 'ask' | 'unpin' | 'keep'

/** Per-user setting; unset = `ask`. */
export const COMPLETE_PINNED_SETTING = 'complete_task_pinned'

export const COMPLETE_PINNED_OPTIONS: ReadonlyArray<readonly [CompletePinnedDefault, string]> = [
  ['ask', 'Ask'],
  ['unpin', 'Unpin'],
  ['keep', 'Keep pinned']
]

export function parseCompletePinnedDefault(
  value: string | null | undefined
): CompletePinnedDefault {
  return value === 'unpin' || value === 'keep' ? value : 'ask'
}
