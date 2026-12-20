import type { ColumnConfig } from '@slayzone/projects-contracts'
import {
  boardNeedsYouContext,
  mainAgentSessionId,
  statusStage,
  taskAgentGroup,
  taskNeedsYouScope,
  type Task
} from '@slayzone/task-contracts'
import { useBlockedTaskIds, useSessionStateRaw } from '@slayzone/terminal/client'
import { useNow } from '@slayzone/ui'
import { useNeedsYouRules } from './useNeedsYouRules'

/**
 * Whether the task is in Needs you now (`taskAgentGroup`): by the Needs you rules, its
 * column (`columns`, its project's) and tags (`tagIds`), its main agent's state, an agent
 * asking, its snooze and block. Moves with the clock (a snooze running out) by the minute.
 */
export function useTaskInNeedsYou(
  task: Task | null,
  columns: ColumnConfig[] | null | undefined,
  tagIds: readonly string[]
): boolean {
  const needsYou = useNeedsYouRules()
  const mainState = useSessionStateRaw(task ? mainAgentSessionId(task) : '')
  const asking = useBlockedTaskIds()
  const now = useNow(60_000)
  if (!task || task.archived_at) return false
  const ctx = boardNeedsYouContext(
    needsYou,
    () => columns,
    () => tagIds
  )
  return (
    taskAgentGroup(
      task,
      mainState,
      asking.has(task.id),
      statusStage(task.status, columns),
      taskNeedsYouScope(task, ctx),
      now
    ) === 'needs-you'
  )
}
