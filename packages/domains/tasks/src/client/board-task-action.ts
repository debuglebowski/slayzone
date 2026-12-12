import type { Task } from '@slayzone/task-contracts'
import {
  acknowledgeTasks,
  setTasksBlocked,
  snoozeTasks,
  type BlockedChange
} from '@slayzone/task/client'

/**
 * A task action the user takes by name, as the board's menus, keys and drags ask for
 * it: run through its one shared client function (`@slayzone/task/client`
 * `taskActions`), which runs the hub's one op for it and answers the tasks as written.
 */
export type BoardTaskAction =
  | { kind: 'acknowledge' }
  | ({ kind: 'blocked' } & BlockedChange)
  | { kind: 'snooze'; until: string | null }

/**
 * What a board edit carries (`onUpdateTask` / `onBulkUpdateTasks`): plain fields
 * (`task.update` / `updateMany`), or a named action.
 */
export type TaskEdit = Partial<Task> | { action: BoardTaskAction }

/** The named action an edit carries, or null for plain fields. */
export function taskActionOf(edit: TaskEdit): BoardTaskAction | null {
  return 'action' in edit && isBoardTaskAction(edit.action) ? edit.action : null
}

function isBoardTaskAction(value: unknown): value is BoardTaskAction {
  return typeof value === 'object' && value !== null && 'kind' in value
}

/** Runs the action on `ids` (one hub's tasks, or several): the tasks as written. */
export function runBoardTaskAction(ids: string[], action: BoardTaskAction): Promise<Task[]> {
  switch (action.kind) {
    case 'acknowledge':
      return acknowledgeTasks(ids)
    case 'blocked': {
      const { kind: _kind, ...change } = action
      return setTasksBlocked(ids, change)
    }
    case 'snooze':
      return snoozeTasks(ids, action.until)
  }
}

/**
 * The board's guess at the action's row before the hub answers. The hub's rows
 * replace it (with whatever else it changed along, e.g. attention on block).
 */
export function optimisticPatchOf(action: BoardTaskAction): Partial<Task> {
  switch (action.kind) {
    case 'acknowledge':
      return { acknowledged: true, needs_attention: false, needs_attention_at: null }
    case 'blocked':
      return action.blocked
        ? {
            is_blocked: true,
            ...(action.comment !== undefined ? { blocked_comment: action.comment } : {}),
            ...(action.until !== undefined ? { blocked_until: action.until } : {})
          }
        : { is_blocked: false, blocked_comment: null, blocked_until: null }
    case 'snooze':
      return { snoozed_until: action.until }
  }
}

/** The fields an action (and what the hub changes along with it) can write. */
const ACTION_FIELDS = [
  'is_blocked',
  'blocked_comment',
  'blocked_until',
  'snoozed_until',
  'acknowledged',
  'needs_attention'
] as const satisfies readonly (keyof Task)[]

/**
 * What undoing an action writes back: every action field that differs between the
 * task before and the task as the hub wrote it. Without the written row, every
 * action field as it was.
 */
export function undoPatchOf(before: Task, after: Task | undefined): Partial<Task> {
  const patch: Partial<Task> = {}
  for (const key of ACTION_FIELDS) {
    const was = before[key] ?? null
    if (after && was === (after[key] ?? null)) continue
    ;(patch as Record<string, unknown>)[key] = was
  }
  return patch
}

/** The undo toast's text for an action on `subject` ("Ship it" / 3 tasks). */
export function describeBoardTaskAction(action: BoardTaskAction, subject: string): string {
  return action.kind === 'blocked'
    ? `${action.blocked ? 'Blocked' : 'Unblocked'} ${subject}`
    : `Updated ${subject}`
}
