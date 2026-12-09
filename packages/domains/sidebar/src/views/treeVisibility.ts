import type { Task } from '@slayzone/task-contracts'
import type { ConditionGroup, TasksSubtasks } from '@slayzone/tabs-state'
import { selectTasks, type ConditionInput } from './taskConditions'

export interface TreeVisibilityInput extends ConditionInput {
  tasks: readonly Task[]
  /** Which tasks the tree shows (a Projects block's conditions). */
  conditions: ConditionGroup
  subtasks: TasksSubtasks
}

/**
 * The ids of every task the tree shows: those its conditions and sub-tasks select
 * (`selectTasks`), and — unless it shows top-level tasks only — every parent of one,
 * so the hierarchy stays connected when only sub-tasks match.
 */
export function visibleTreeTaskIds(input: TreeVisibilityInput): Set<string> {
  const set = selectTasks(input.tasks, input.conditions, input.subtasks, input)
  if (input.subtasks === 'none') return set
  const byId = new Map(input.tasks.map((t) => [t.id, t]))
  for (const id of [...set]) {
    let parent = byId.get(id)?.parent_id
    while (parent && !set.has(parent)) {
      const t = byId.get(parent)
      if (!t || t.archived_at) break
      set.add(t.id)
      parent = t.parent_id
    }
  }
  return set
}
