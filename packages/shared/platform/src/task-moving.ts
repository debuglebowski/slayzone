/**
 * The move lock's refusal, as a client reads it. While a task (or its project) is
 * being moved — to another hub, or to another computer of its hub — the hub refuses
 * every write to it (`@slayzone/api` move-lock.ts) with one of these stable codes,
 * which tRPC's error formatter carries as `data.appCode`. A client tells "this task is
 * on its way" apart from a real failure by the code, never by the message.
 *
 * Lean leaf (no imports), also the `@slayzone/platform/task-moving` subpath, so the
 * hub and the renderer share it.
 *
 * @module platform/task-moving
 */

/** The task (or its project) is being moved to another hub. */
export const TASK_MOVING_HUB = 'TASK_MOVING_HUB'
/** The task (or a task of its project) is being moved to another computer of its hub. */
export const TASK_MOVING_COMPUTER = 'TASK_MOVING_COMPUTER'

export type TaskMovingCode = typeof TASK_MOVING_HUB | typeof TASK_MOVING_COMPUTER

/** Where a moving task is going. */
export type TaskMovingTo = 'hub' | 'computer'

/**
 * Where the task is going when `error` is the move lock's refusal (a tRPC client
 * error carrying `data.appCode`), else null. Structural: the error crosses module
 * copies and transports. A hub older than these codes sends none, so its refusal
 * reads as any other failure.
 */
export function taskMovingOf(error: unknown): TaskMovingTo | null {
  if (typeof error !== 'object' || error === null) return null
  const appCode = (error as { data?: { appCode?: unknown } | null }).data?.appCode
  if (appCode === TASK_MOVING_HUB) return 'hub'
  if (appCode === TASK_MOVING_COMPUTER) return 'computer'
  return null
}
