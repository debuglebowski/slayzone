/**
 * The conditions of a Tasks block (`spaces.ts`): which tasks it lists, as a tree of
 * conditions joined by "and" / "or" ("Show tasks where Task status is any of In
 * progress, Review or Is pinned"). The settings edit one level of groups under the
 * top; a saved tree may nest deeper and still evaluates.
 *
 * A list condition (`project`, `status`, `priority`, `tags`, `agent`) holds values: `is`
 * = the task's value is any of them, `not` = none of them. With no values it doesn't
 * constrain, except `project`: no projects is no projects (content erasure removes
 * erased project ids from saved arrays, which must only ever narrow a list). A flag
 * condition (`done`, `pinned`, `open`, `blocked`, `snoozed`, `temporary`, `live`: has a
 * live agent session) is or isn't.
 *
 * Releases before conditions saved what a block lists as a "show" (all tasks / needs me
 * / running / pinned / open tabs) narrowed by status, priority, tag and project filters
 * and the tree's include flags; `legacyTasksFilter` turns those into conditions that
 * list the same tasks, in the same order (`TasksOrderBy`).
 *
 * Pure; the sidebar evaluates conditions against tasks (`taskConditions.ts`).
 */
import type { TreeDisplay, TreeFilterDisplay, TreeOrderBy } from './tree-display'

export const CONDITION_FIELDS = [
  'project',
  'status',
  'priority',
  'tags',
  'agent',
  'done',
  'pinned',
  'open',
  'blocked',
  'snoozed',
  'temporary',
  'live'
] as const
export type ConditionField = (typeof CONDITION_FIELDS)[number]

/** Conditions that hold values; the rest are flags. */
export const LIST_CONDITION_FIELDS = ['project', 'status', 'priority', 'tags', 'agent'] as const
export type ListConditionField = (typeof LIST_CONDITION_FIELDS)[number]
export type FlagConditionField = Exclude<ConditionField, ListConditionField>

export const isListField = (field: ConditionField): field is ListConditionField =>
  (LIST_CONDITION_FIELDS as readonly string[]).includes(field)

/** A project condition's value for the active and starred projects (the tree's "active"). */
export const ACTIVE_PROJECTS = '@active'

/**
 * An agent condition's values: where the task's agent stands, the shared agent group
 * (`agentGroup`, `@slayzone/task-contracts`): needs you (blocked, or stopped and not
 * acknowledged), running, idle (stopped, acknowledged), none. A paused agent is a stopped
 * one (needs you or idle); `paused`, a group once, is dropped from saved conditions.
 */
export const AGENT_STATES = ['needs-you', 'running', 'idle', 'none'] as const

/** An agent condition value saved while Paused was a group of its own. */
const RETIRED_AGENT_STATE = 'paused'
export type AgentState = (typeof AGENT_STATES)[number]

/**
 * A condition's operator. List: any of (`is`) / none of (`not`) the values. Flag: is /
 * is not. Number (a single value, e.g. SuperSlay's minutes waiting): at least (`gte`) /
 * under (`lt`).
 */
export type ConditionOp = 'is' | 'not' | 'gte' | 'lt'

/**
 * One condition over some set of fields `F`: a Tasks block's (`ConditionField`) or
 * another rule set's (SuperSlay's). The tree shape and the editor are shared.
 */
export interface ConditionOf<F extends string> {
  field: F
  op: ConditionOp
  /** List conditions: the values (priorities as "1"–"5"). Number: one value. Flags: empty. */
  values: string[]
}

export interface ConditionGroupOf<F extends string> {
  op: 'and' | 'or'
  items: ConditionNodeOf<F>[]
}

export type ConditionNodeOf<F extends string> = ConditionOf<F> | ConditionGroupOf<F>

export type TaskCondition = ConditionOf<ConditionField>
export type ConditionGroup = ConditionGroupOf<ConditionField>
export type ConditionNode = ConditionNodeOf<ConditionField>

export const isConditionGroup = <F extends string>(
  node: ConditionNodeOf<F>
): node is ConditionGroupOf<F> => 'items' in node

/**
 * Whether the tree holds, each condition judged by `leaf`. No conditions (an empty
 * group): it does.
 */
export function treeMatches<F extends string>(
  group: ConditionGroupOf<F>,
  leaf: (c: ConditionOf<F>) => boolean
): boolean {
  if (group.items.length === 0) return true
  const one = (n: ConditionNodeOf<F>): boolean =>
    isConditionGroup(n) ? treeMatches(n, leaf) : leaf(n)
  return group.op === 'and' ? group.items.every(one) : group.items.some(one)
}

/**
 * Which sub-tasks a block lists: none (top-level tasks only), the ones that meet the
 * conditions themselves, or every (undone) sub-task of a task that does.
 */
export const TASKS_SUBTASKS = ['none', 'matching', 'undone', 'all'] as const
export type TasksSubtasks = (typeof TASKS_SUBTASKS)[number]

/**
 * A Tasks block's orders: the tree's, and three of lists: by when each task started
 * waiting on you (what needs you first, then what's idle), the pin order, the tab order.
 * Tasks without a wait / pin / tab follow in the tree's order.
 */
export const TASKS_ORDER_BYS = [
  'manual',
  'waiting',
  'pinned',
  'tab',
  'priority',
  'due_date',
  'title',
  'created',
  'last_interaction'
] as const
export type TasksOrderBy = (typeof TASKS_ORDER_BYS)[number]

export const condition = (
  field: ConditionField,
  op: 'is' | 'not' = 'is',
  values: string[] = []
): TaskCondition => ({ field, op, values: isListField(field) ? values : [] })

/** No conditions: every task. */
export const emptyConditions = (): ConditionGroup => ({ op: 'and', items: [] })

/** Whether a condition constrains anything (a list condition without values doesn't; `project` does). */
export function isActiveCondition(c: TaskCondition): boolean {
  return !isListField(c.field) || c.field === 'project' || c.values.length > 0
}

/** The number of conditions in the tree, groups not counted. */
export function countConditions<F extends string>(group: ConditionGroupOf<F>): number {
  return group.items.reduce((n, it) => n + (isConditionGroup(it) ? countConditions(it) : 1), 0)
}

/**
 * The values of `field` the conditions name ("Task status is any of Todo, Review"),
 * anywhere in the tree; null when they name none. A block's groups use them: a status
 * grouping's empty groups are the named statuses (none named: every status).
 */
export function pickedValues(group: ConditionGroup, field: ListConditionField): string[] | null {
  const out = new Set<string>()
  let named = false
  const walk = (g: ConditionGroup): void => {
    for (const it of g.items) {
      if (isConditionGroup(it)) walk(it)
      else if (it.field === field && it.op === 'is' && isActiveCondition(it)) {
        named = true
        for (const v of it.values) out.add(v)
      }
    }
  }
  walk(group)
  return named ? [...out] : null
}

/** Whether the conditions ask where the task's agent stands (they then need live agent states). */
export function usesAgentState(group: ConditionGroup): boolean {
  return group.items.some((it) =>
    isConditionGroup(it) ? usesAgentState(it) : it.field === 'agent'
  )
}

/**
 * Whether the conditions list only what waits on you: an "Agent is any of" needs you
 * (an older saved block: needs you / idle) that every listed task meets. Such a list draws as a warning card.
 */
export function listsWhatWaitsOnYou(group: ConditionGroup): boolean {
  if (group.op === 'or' && group.items.length > 1) return false
  return group.items.some(
    (it) =>
      !isConditionGroup(it) &&
      it.field === 'agent' &&
      it.op === 'is' &&
      it.values.length > 0 &&
      it.values.every((v) => v === 'needs-you' || v === 'idle')
  )
}

// ── Parsing ─────────────────────────────────────────────────────────────────────

const MAX_DEPTH = 4

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []

/** How a rule set's saved conditions are checked (`parseConditionsOf`). */
export interface ConditionSpec<F extends string> {
  fields: readonly F[]
  /** What a field holds: values to pick from, a number, or nothing (a flag). */
  kind: (field: F) => 'list' | 'number' | 'flag'
  /**
   * A list field's saved values, checked (unknown ones dropped); absent: kept as saved.
   * `null` drops the whole condition.
   */
  values?: (field: F, values: string[]) => string[] | null
}

function parseNode<F extends string>(
  raw: unknown,
  depth: number,
  spec: ConditionSpec<F>
): ConditionNodeOf<F> | null {
  if (!isRecord(raw)) return null
  if (Array.isArray(raw.items)) {
    if (depth >= MAX_DEPTH) return null
    return parseGroupAt(raw, depth + 1, spec)
  }
  const field = raw.field
  if (typeof field !== 'string' || !(spec.fields as readonly string[]).includes(field)) return null
  const f = field as F
  const kind = spec.kind(f)
  if (kind === 'number') {
    const n = Array.isArray(raw.values) ? Number(raw.values[0]) : NaN
    if (!Number.isFinite(n) || n < 0) return null
    return { field: f, op: raw.op === 'lt' ? 'lt' : 'gte', values: [String(n)] }
  }
  const saved = kind === 'list' ? strings(raw.values) : []
  const values = kind === 'list' && spec.values ? spec.values(f, saved) : saved
  if (values === null) return null
  return { field: f, op: raw.op === 'not' ? 'not' : 'is', values }
}

function parseGroupAt<F extends string>(
  raw: Record<string, unknown>,
  depth: number,
  spec: ConditionSpec<F>
): ConditionGroupOf<F> {
  const items = Array.isArray(raw.items)
    ? raw.items
        .map((it) => parseNode(it, depth, spec))
        .filter((n): n is ConditionNodeOf<F> => n !== null)
    : []
  return { op: raw.op === 'or' ? 'or' : 'and', items }
}

/** Saved conditions of a rule set, checked: unknown fields and values dropped, nesting capped. */
export function parseConditionsOf<F extends string>(
  raw: unknown,
  spec: ConditionSpec<F>
): ConditionGroupOf<F> {
  return isRecord(raw) ? parseGroupAt(raw, 0, spec) : { op: 'and', items: [] }
}

const TASK_CONDITION_SPEC: ConditionSpec<ConditionField> = {
  fields: CONDITION_FIELDS,
  kind: (f) => (isListField(f) ? 'list' : 'flag'),
  values: (f, values) =>
    f === 'priority'
      ? values.filter((v) => /^[1-5]$/.test(v))
      : f === 'agent'
        ? agentValues(values)
        : values
}

/**
 * A condition that named only the retired Paused group names nothing that exists: it
 * goes (`null`), rather than turn into an empty (match-all) one.
 */
function agentValues(values: string[]): string[] | null {
  if (values.length > 0 && values.every((v) => v === RETIRED_AGENT_STATE)) return null
  return values.filter((v) => (AGENT_STATES as readonly string[]).includes(v))
}

/** Saved conditions, checked: unknown fields and values dropped, nesting capped. */
export function parseConditions(raw: unknown): ConditionGroup {
  return parseConditionsOf(raw, TASK_CONDITION_SPEC)
}

// ── Saved before conditions ─────────────────────────────────────────────────────

/** What a Tasks block saved before conditions (each field as saved; missing = its default). */
export interface LegacyTasksFilter {
  show?: unknown
  status?: unknown
  priority?: unknown
  tagIds?: unknown
  projects?: unknown
  sort?: unknown
  sortDir?: unknown
  arrivals?: unknown
  /** The tree display settings saved with it (the include flags among them). */
  display: TreeDisplay
}

export interface TasksFilter {
  conditions: ConditionGroup
  subtasks: TasksSubtasks
  sort: TasksOrderBy
  sortDir: 'asc' | 'desc'
}

/** One condition, or the group of several joined by `op` (none: null). */
function joined(op: 'and' | 'or', nodes: ConditionNode[]): ConditionNode | null {
  if (nodes.length === 0) return null
  if (nodes.length === 1) return nodes[0]
  return { op, items: nodes }
}

/**
 * A block saved before conditions as conditions that list the same tasks:
 *
 * - **All tasks**: the tree's filter — the picked statuses (none picked: any but done),
 *   blocked / snoozed / temporary unless included — or, whatever it says, a pinned task,
 *   a live agent, an open tab (when open tabs show whatever the filters say). "Only with
 *   a running agent" keeps only those. The priority filter held for all of them.
 * - **Needs me**: the Needs-you agent group, not done; ordered by when
 *   each started waiting, as its "new tasks go to" placed them.
 * - **Running** / **Pinned** / **Open tabs**: those tasks; pinned in pin order, open tabs
 *   in tab order.
 *
 * Then the status and priority filters (for all but All tasks), tags and projects. The
 * groups stay one level deep: what applies to every task repeats in each "or" branch.
 */
export function legacyTasksFilter(raw: LegacyTasksFilter): TasksFilter {
  const d = raw.display
  const show =
    typeof raw.show === 'string' && ['all', 'needs', 'running', 'pinned', 'open'].includes(raw.show)
      ? raw.show
      : 'all'
  const status = strings(raw.status)
  const tagIds = strings(raw.tagIds)
  // Every priority picked filtered nothing.
  const prioCond = priorityCondition(raw.priority)
  const statusCond = status.length > 0 ? [condition('status', 'is', status)] : []
  // Every task the block lists meets these.
  const everywhere: TaskCondition[] = []
  if (tagIds.length > 0) everywhere.push(condition('tags', 'is', tagIds))
  if (raw.projects === 'active') everywhere.push(condition('project', 'is', [ACTIVE_PROJECTS]))
  else if (Array.isArray(raw.projects))
    everywhere.push(condition('project', 'is', strings(raw.projects)))

  const savedSort =
    typeof raw.sort === 'string' && (TASKS_ORDER_BYS as readonly string[]).includes(raw.sort)
      ? (raw.sort as TasksOrderBy)
      : 'manual'
  let sort: TasksOrderBy = savedSort
  let sortDir: 'asc' | 'desc' = raw.sortDir === 'desc' ? 'desc' : 'asc'
  let subtasks: TasksSubtasks = 'matching'
  let conditions: ConditionGroup

  if (show === 'all') {
    subtasks = treeSubtasks(d)
    conditions = treeConditions(
      d,
      statusCond.length > 0 ? statusCond : [condition('done', 'not')],
      prioCond,
      everywhere
    )
  } else {
    const base: Record<string, TaskCondition[]> = {
      needs: [condition('agent', 'is', ['needs-you']), condition('done', 'not')],
      running: [condition('agent', 'is', ['running'])],
      pinned: [condition('pinned')],
      open: [condition('open')]
    }
    conditions = { op: 'and', items: [...base[show], ...statusCond, ...prioCond, ...everywhere] }
    // The show's own order, which "manual" was.
    if (savedSort === 'manual') {
      if (show === 'needs') {
        // Its direction didn't apply: what arrived went where "new tasks go to" said.
        sort = raw.arrivals === 'in-place' ? 'manual' : 'waiting'
        sortDir = raw.arrivals === 'in-place' || raw.arrivals === 'bottom' ? 'asc' : 'desc'
      } else if (show === 'pinned') sort = 'pinned'
      else if (show === 'open') {
        // Tab order, whatever the direction said.
        sort = 'tab'
        sortDir = 'asc'
      }
    }
  }
  return { conditions, subtasks, sort, sortDir }
}

/** The tree's sub-tasks: none, every (undone) one of a matching task, else the matching ones. */
function treeSubtasks(d: TreeFilterDisplay): TasksSubtasks {
  if (!d.treeShowSubtasks) return 'none'
  if (!d.treeShowOnlyActive && d.treeShowAllSubtasks) return 'all'
  if (!d.treeShowOnlyActive && d.treeShowAllUndoneSubtasks) return 'undone'
  return 'matching'
}

/**
 * The tree's filter as conditions: `status` (null: no task passes it), the include
 * flags — or, whatever they say, a pinned task, a live agent, an open tab (when open
 * tabs show whatever the filters say). "Only with a running agent" keeps only those.
 * `prio` and `everywhere` hold for every branch.
 */
function treeConditions(
  d: TreeFilterDisplay,
  status: TaskCondition[] | null,
  prio: TaskCondition[],
  everywhere: TaskCondition[]
): ConditionGroup {
  const filter: TaskCondition[] | null = status && [
    ...status,
    ...prio,
    ...(d.treeShowClosedTemporary ? [] : [condition('temporary', 'not')]),
    ...(d.treeShowBlocked ? [] : [condition('blocked', 'not')]),
    ...(d.treeShowSnoozed ? [] : [condition('snoozed', 'not')]),
    ...everywhere
  ]
  const always: TaskCondition[] = [
    condition('pinned'),
    condition('live'),
    ...(d.treeShowAllOpen ? [condition('open')] : [])
  ]
  const branches: ConditionNode[] = [
    ...(d.treeShowOnlyActive || !filter ? [] : [joined('and', filter) as ConditionNode]),
    ...always.map((c) => joined('and', [c, ...prio, ...everywhere]) as ConditionNode)
  ]
  const top = joined('or', branches) as ConditionNode
  return isConditionGroup(top) ? top : { op: 'and', items: [top] }
}

/** The priorities picked, as a condition (none, or every one picked: none). */
function priorityCondition(raw: unknown): TaskCondition[] {
  const priority = Array.isArray(raw)
    ? [
        ...new Set(
          raw.filter(
            (p): p is number => typeof p === 'number' && Number.isInteger(p) && p >= 1 && p <= 5
          )
        )
      ]
    : []
  return priority.length > 0 && priority.length < 5
    ? [condition('priority', 'is', priority.map(String))]
    : []
}

export interface TreeFilter {
  conditions: ConditionGroup
  subtasks: TasksSubtasks
}

/**
 * A project tree (Projects block) saved before conditions as conditions that show the
 * same tasks: the picked statuses (none picked: no task passes the filter) narrowed by
 * the include flags, or a pinned task, a live agent, an open tab (when open tabs show
 * whatever the filters say); the priority filter held for all of them.
 */
export function legacyTreeFilter(d: TreeFilterDisplay): TreeFilter {
  const status = strings(d.treeStatusFilter)
  return {
    conditions: treeConditions(
      d,
      status.length > 0 ? [condition('status', 'is', status)] : null,
      priorityCondition(d.treePriorityFilter),
      []
    ),
    subtasks: treeSubtasks(d)
  }
}

/** Narrows a tree order (`TreeOrderBy`) to the ones a Tasks block offers. */
export const asTreeOrderBy = (sort: TasksOrderBy): TreeOrderBy | null =>
  sort === 'waiting' || sort === 'pinned' || sort === 'tab' ? null : sort
