import type { Task } from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import {
  ACTIVE_PROJECTS,
  isActiveCondition,
  isConditionGroup,
  isListField,
  type ConditionGroup,
  type ConditionNode,
  type TaskCondition
} from '@slayzone/tabs-state'

/**
 * Where a task's agent stands, from the user's point of view. `needs-you`: the task
 * is flagged unread (the agent finished or asked before the user looked) or the agent
 * errored. `running`: working (or starting, or only background subagents left).
 * `idle`: alive and waiting at its prompt. `paused`: hibernated (paused by the user or
 * idle-closed), resumes on reopen. `none`: no live agent.
 */
export type AgentBucket = 'needs-you' | 'running' | 'idle' | 'paused' | 'none'

export function agentBucket(task: Task, mainState: TerminalState | undefined): AgentBucket {
  if (task.needs_attention || mainState === 'error') return 'needs-you'
  if (mainState === 'running' || mainState === 'background' || mainState === 'starting')
    return 'running'
  if (mainState === 'idle') return 'idle'
  if (mainState === 'hibernated') return 'paused'
  return 'none'
}

/** What a Tasks block's conditions (`@slayzone/tabs-state` `task-conditions.ts`) read besides the task. */
export interface ConditionInput {
  stateOf: (taskId: string) => TerminalState | undefined
  pinnedIds: ReadonlySet<string>
  /** Open task tabs (`TaskListInput.openTabTaskIds` as a set when absent). */
  openTabSet?: ReadonlySet<string>
  doneTaskIds?: ReadonlySet<string>
  /** Tasks with a live agent session (the "live" condition). */
  sessionTaskIds?: ReadonlySet<string>
  taskTags?: ReadonlyMap<string, string[]>
  /** Projects with an open tab or a live agent, or starred (the tree's "active"). */
  activeProjectIds: ReadonlySet<string>
  now?: Date
}

/** The task's values for a list condition. */
function valuesOf(c: TaskCondition, task: Task, input: ConditionInput): readonly string[] {
  switch (c.field) {
    case 'project':
      return input.activeProjectIds.has(task.project_id)
        ? [task.project_id, ACTIVE_PROJECTS]
        : [task.project_id]
    case 'status':
      return [task.status]
    case 'priority':
      return [String(task.priority)]
    case 'tags':
      return input.taskTags?.get(task.id) ?? []
    case 'agent':
      return [agentBucket(task, input.stateOf(task.id))]
    default:
      return []
  }
}

/** Whether a flag condition's flag is set on the task. */
function flagOf(c: TaskCondition, task: Task, input: ConditionInput): boolean {
  switch (c.field) {
    case 'done':
      return input.doneTaskIds?.has(task.id) ?? false
    case 'pinned':
      return input.pinnedIds.has(task.id)
    case 'open':
      return input.openTabSet?.has(task.id) ?? false
    case 'blocked':
      return !!task.is_blocked
    case 'snoozed':
      return !!task.snoozed_until && new Date(task.snoozed_until) > (input.now ?? new Date())
    case 'temporary':
      return !!task.is_temporary
    case 'live':
      return input.sessionTaskIds?.has(task.id) ?? false
    default:
      return false
  }
}

function conditionMatches(c: TaskCondition, task: Task, input: ConditionInput): boolean {
  if (isListField(c.field)) {
    if (!isActiveCondition(c)) return true
    const mine = valuesOf(c, task, input)
    const any = c.values.some((v) => mine.includes(v))
    return c.op === 'is' ? any : !any
  }
  const set = flagOf(c, task, input)
  return c.op === 'is' ? set : !set
}

function nodeMatches(node: ConditionNode, task: Task, input: ConditionInput): boolean {
  return isConditionGroup(node)
    ? taskMatches(node, task, input)
    : conditionMatches(node, task, input)
}

/** Whether `task` meets the conditions. No conditions (an empty group): it does. */
export function taskMatches(group: ConditionGroup, task: Task, input: ConditionInput): boolean {
  if (group.items.length === 0) return true
  return group.op === 'and'
    ? group.items.every((it) => nodeMatches(it, task, input))
    : group.items.some((it) => nodeMatches(it, task, input))
}

/** Whether the conditions ask where the task's agent stands (they then need live agent states). */
export function usesAgentState(group: ConditionGroup): boolean {
  return group.items.some((it) =>
    isConditionGroup(it) ? usesAgentState(it) : it.field === 'agent'
  )
}
