import { createContext, useContext } from 'react'
import type { TaskMovingTo } from '@slayzone/platform/task-moving'

/**
 * The task's move as its chat panels show it, from what the app already knows of the
 * move (the task domain watches it for the title-row computer chip). A chat in a
 * moving task can neither open nor send — its hub refuses writes until the move
 * ends — so the panel shows the move in the composer's place instead of a failure.
 *
 * This works against any hub: an older hub's refusal carries no `TASK_MOVING_*`
 * code (`taskMovingOf`), so the chat cannot tell a move from a failure by the error.
 */
export interface ChatTaskMove {
  to: TaskMovingTo
  /** Where it goes (a computer or hub name); null = not known. */
  destination: string | null
  /** What the move does now ("Copying agent history"); null = not known. */
  step: string | null
  /** Steps finished, of all (`done` < `total` while running). */
  progress: { done: number; total: number } | null
  /** Bytes copied, while files are copied. */
  bytes: { done: number; total: number } | null
  /** The move stopped on this error; it waits for a retry or a cancel. */
  failed: string | null
  onRetry?: () => void
  onCancel?: () => void
  /** A retry or cancel runs. */
  pending?: boolean
}

export const ChatTaskMoveContext = createContext<ChatTaskMove | null>(null)

/** The move of the task whose chat this is; null = not moving. */
export function useChatTaskMove(): ChatTaskMove | null {
  return useContext(ChatTaskMoveContext)
}
