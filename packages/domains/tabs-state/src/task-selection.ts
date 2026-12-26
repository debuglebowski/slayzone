import {
  boardNeedsYouContext,
  isTaskSnoozed,
  taskAgentGroup,
  taskNeedsYouScope,
  taskStage,
  type AgentGroup,
  type NeedsYouRulesInput,
  type NeedsYouScope,
  type Task,
  type TaskStage
} from '@slayzone/task-contracts'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import {
  ACTIVE_PROJECTS,
  isActiveCondition,
  isConditionGroup,
  isListField,
  type ConditionGroup,
  type ConditionNode,
  type TaskCondition,
  type TasksSubtasks
} from './task-conditions'

/** A main agent's state, as the shared agent group reads it. */
export type TerminalState = NonNullable<Parameters<typeof taskAgentGroup>[1]>

/**
 * Where a task's agent stands, from the user's point of view: the shared agent group
 * (`agentGroup`, `@slayzone/task-contracts` agent-group.ts — the one rule Slay Mode,
 * the app badge and the rest follow too).
 */
export type AgentBucket = AgentGroup

/** Whether any of a task's agents is clearly blocked on the user (`isSessionBlocked`
 *  over its sessions: a question, permission prompt, elicitation). */
export type BlockedOf = (taskId: string) => boolean

/** A task's agent group, by its main agent's state, whether anything blocks it, where
 *  its status puts it (`TaskStage`: a done task never needs you) and what the Needs you
 *  rules say of it (`scope`, {@link ScopeOf}). */
export function agentBucket(
  task: Task,
  mainState: TerminalState | undefined,
  blocked: boolean | undefined,
  stage: TaskStage,
  scope: NeedsYouScope
): AgentBucket {
  return taskAgentGroup(task, mainState, blocked ?? false, stage, scope)
}

/** What the Needs you rules say of a task (`needsYouScope`). */
export type ScopeOf = (task: Task) => NeedsYouScope

const NO_TAGS: readonly string[] = []

/**
 * {@link ScopeOf} from the rules (`needsYou`; absent: the default rules, nothing
 * orchestrated), each project's columns and the tasks' tags.
 */
export function scopeOfTasks(
  needsYou: NeedsYouRulesInput | null | undefined,
  columnsByProjectId: ColumnsByProjectId | undefined,
  taskTags?: ReadonlyMap<string, string[]>
): ScopeOf {
  const ctx = boardNeedsYouContext(
    needsYou,
    (projectId) => columnsByProjectId?.get(projectId),
    (taskId) => taskTags?.get(taskId) ?? NO_TAGS
  )
  return (task) => taskNeedsYouScope(task, ctx)
}

/** Where a task's status puts it (`taskStage`). */
export type StageOf = (task: Task) => TaskStage

/** Project id → its columns (null: the default ones). */
export type ColumnsByProjectId = ReadonlyMap<string, ColumnConfig[] | null>

/**
 * {@link StageOf} from the board's done tasks and each project's columns (a triage
 * column: in triage). Without columns no task is in triage.
 */
export function stageOfTasks(
  doneTaskIds: ReadonlySet<string> | undefined,
  columnsByProjectId: ColumnsByProjectId | undefined
): StageOf {
  return (task) =>
    taskStage(
      task.status,
      columnsByProjectId?.get(task.project_id),
      doneTaskIds?.has(task.id) ?? false
    )
}

/** What a Tasks block's conditions (`@slayzone/tabs-state` `task-conditions.ts`) read besides the task. */
export interface ConditionInput {
  stateOf: (taskId: string, tabId?: string) => TerminalState | undefined
  /** Every task's agent group, given instead of worked out (`spaceTaskIds`' `needsYou`). */
  agentGroup?: AgentGroup
  /** Blockers per task (see {@link BlockedOf}); absent: none known. */
  blockedOf?: BlockedOf
  pinnedIds: ReadonlySet<string>
  /** Open task tabs (`TaskListInput.openTabTaskIds` as a set when absent). */
  openTabSet?: ReadonlySet<string>
  doneTaskIds?: ReadonlySet<string>
  /** Each project's columns: where a task's status puts it (`taskStage`) and the Needs
   *  you rules' column kind. */
  columnsByProjectId?: ColumnsByProjectId
  /** The Needs you rules and who is orchestrated; absent: the default rules, nothing
   *  orchestrated. */
  needsYou?: NeedsYouRulesInput | null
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
      if (input.agentGroup) return [input.agentGroup]
      return [
        agentBucket(
          task,
          input.stateOf(task.id, task.main_agent_tab_id ?? task.id),
          input.blockedOf?.(task.id),
          stageOfTasks(input.doneTaskIds, input.columnsByProjectId)(task),
          scopeOfTasks(input.needsYou, input.columnsByProjectId, input.taskTags)(task)
        )
      ]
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
      return isTaskSnoozed(task, (input.now ?? new Date()).getTime())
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

/**
 * The ids of the tasks that meet the conditions (archived never), with their sub-tasks:
 * none (top-level tasks only), the ones meeting the conditions, or every (undone)
 * descendant of a task that does — a done one left out with what's under it.
 */
export function selectTasks(
  tasks: readonly Task[],
  conditions: ConditionGroup,
  subtasks: TasksSubtasks,
  input: ConditionInput
): Set<string> {
  const live = tasks.filter((t) => !t.archived_at)
  const matched = live.filter(
    (t) => (subtasks !== 'none' || !t.parent_id) && taskMatches(conditions, t, input)
  )
  const listed = new Set(matched.map((t) => t.id))
  if (subtasks !== 'undone' && subtasks !== 'all') return listed
  const childrenOf = new Map<string, Task[]>()
  for (const t of live) {
    if (!t.parent_id) continue
    const kids = childrenOf.get(t.parent_id) ?? []
    kids.push(t)
    childrenOf.set(t.parent_id, kids)
  }
  const stack = [...matched]
  while (stack.length > 0) {
    const cur = stack.pop() as Task
    for (const kid of childrenOf.get(cur.id) ?? []) {
      if (listed.has(kid.id)) continue
      if (subtasks === 'undone' && input.doneTaskIds?.has(kid.id)) continue
      listed.add(kid.id)
      stack.push(kid)
    }
  }
  return listed
}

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
