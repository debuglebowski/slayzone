/**
 * How a board across projects groups its tasks (docs/plans/spaces-and-views.md): status
 * columns merged from every shown project's statuses, one group per project, and the
 * orchestrator grouping — each orchestrator's group, orchestrators that are themselves
 * controlled nested under theirs, then "Not controlled". DOM-free.
 */
import type { Task } from '@slayzone/task-contracts'
import { type ColumnConfig, resolveColumns, WORKFLOW_CATEGORIES } from '@slayzone/workflow'
import {
  type Column,
  type GroupOpts,
  groupTasksBy,
  sortTasks,
  splitActiveInactiveColumns
} from '../kanban'
import type { GroupKey, SortKey } from '../FilterState'

/**
 * One status column per status id any of the projects has. A status two projects share
 * is one column (the first project's label and colour). The first project's order
 * stands; another project's own status goes after the columns of its workflow category
 * (before the next category's when there are none). One project: exactly its columns.
 */
export function mergeStatusColumns(
  columnSets: ReadonlyArray<ColumnConfig[] | null | undefined>
): ColumnConfig[] {
  if (columnSets.length === 0) return resolveColumns(null)
  const rank = (c: ColumnConfig): number => WORKFLOW_CATEGORIES.indexOf(c.category)
  const merged: ColumnConfig[] = []
  const seen = new Set<string>()
  for (const set of columnSets)
    for (const column of resolveColumns(set)) {
      if (seen.has(column.id)) continue
      seen.add(column.id)
      const sameCategory = merged.findLastIndex((c) => c.category === column.category)
      const at =
        sameCategory >= 0 ? sameCategory + 1 : merged.findIndex((c) => rank(c) > rank(column))
      merged.splice(at >= 0 ? at : merged.length, 0, column)
    }
  return merged.map((column, position) => ({ ...column, position }))
}

/**
 * Home's groupings as groups (the Map's zones): its status, priority and due-date
 * columns, or Activity — the tasks with a live agent, then the rest.
 */
export function homeGroups(
  tasks: readonly Task[],
  groupBy: GroupKey,
  sortBy: SortKey,
  columns: ColumnConfig[],
  activeTaskIds: ReadonlySet<string>,
  opts?: GroupOpts
): Column[] {
  const base = groupTasksBy([...tasks], groupBy, sortBy, columns, opts)
  return groupBy === 'active'
    ? splitActiveInactiveColumns(base[0].tasks, activeTaskIds, true)
    : base
}

/** One group per project, in the projects' order. */
export function projectGroups(
  tasks: readonly Task[],
  projects: ReadonlyArray<{ id: string; name: string; color: string }>,
  sortBy: SortKey
): Column[] {
  const sorted = sortTasks([...tasks], sortBy)
  return projects.map((p) => ({
    id: p.id,
    title: p.name,
    color: p.color,
    tasks: sorted.filter((t) => t.project_id === p.id)
  }))
}

export interface TaskControlLink {
  taskId: string
  controllerId: string
}

/** Who controls whom, indexed both ways. */
export interface ControlIndex {
  controllerOf: ReadonlyMap<string, string>
  controlled: ReadonlyMap<string, readonly string[]>
}

export function controlIndex(links: readonly TaskControlLink[]): ControlIndex {
  const controllerOf = new Map<string, string>()
  const controlled = new Map<string, string[]>()
  for (const l of links) {
    if (l.taskId === l.controllerId || controllerOf.has(l.taskId)) continue
    controllerOf.set(l.taskId, l.controllerId)
    const kids = controlled.get(l.controllerId)
    if (kids) kids.push(l.taskId)
    else controlled.set(l.controllerId, [l.taskId])
  }
  return { controllerOf, controlled }
}

/** Every task `id` controls, however deep (loops, which the hub refuses, are cut). */
export function descendantsOf(index: ControlIndex, id: string): string[] {
  const out: string[] = []
  const seen = new Set([id])
  const walk = (at: string): void => {
    for (const k of index.controlled.get(at) ?? []) {
      if (seen.has(k)) continue
      seen.add(k)
      out.push(k)
      walk(k)
    }
  }
  walk(id)
  return out
}

export const UNCONTROLLED_GROUP_ID = '__uncontrolled__'
export const orchestratorGroupId = (taskId: string): string => `orch:${taskId}`

/**
 * Grouping by orchestrator. Each orchestrator gets a group of the tasks it controls
 * directly; an orchestrator controlled by another follows its controller's group one
 * level deeper (`nesting`). Tasks no shown orchestrator controls go to "Not controlled".
 *
 * `tasks` are the tasks shown (filters applied); `scoped` the board's tasks before its
 * filters: an orchestrator has a group when it controls any of those, however deep,
 * so a filter may empty a group but an unrelated orchestrator never shows.
 * `titleOf` names an orchestrator that may sit outside the board (another project).
 */
export function orchestratorGroups(
  tasks: readonly Task[],
  scoped: readonly Task[],
  index: ControlIndex,
  titleOf: (taskId: string) => string | undefined,
  sortBy: SortKey
): Column[] {
  const sorted = sortTasks([...tasks], sortBy)
  const inScope = new Set(scoped.map((t) => t.id))
  const order = new Map(sortTasks([...scoped], sortBy).map((t, i) => [t.id, i]))
  const relevant = (id: string): boolean => descendantsOf(index, id).some((k) => inScope.has(k))
  const isOrchestrator = (id: string): boolean =>
    (index.controlled.get(id)?.length ?? 0) > 0 && titleOf(id) !== undefined
  const byOrder = (a: string, b: string): number =>
    (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER) ||
    (titleOf(a) ?? '').localeCompare(titleOf(b) ?? '')
  // An orchestrator is a root when nothing shown controls it.
  const roots = [...index.controlled.keys()]
    .filter((id) => isOrchestrator(id) && relevant(id))
    .filter((id) => {
      const up = index.controllerOf.get(id)
      return !(up && isOrchestrator(up) && relevant(up))
    })
    .sort(byOrder)
  const groups: Column[] = []
  const placed = new Set<string>()
  const visit = (id: string, depth: number): void => {
    if (placed.has(id)) return
    placed.add(id)
    groups.push({
      id: orchestratorGroupId(id),
      title: titleOf(id) ?? '',
      kind: 'orchestrator',
      nesting: depth,
      taskId: id,
      tasks: sorted.filter((t) => index.controllerOf.get(t.id) === id)
    })
    const nested = (index.controlled.get(id) ?? [])
      .filter((k) => isOrchestrator(k) && relevant(k))
      .sort(byOrder)
    for (const k of nested) visit(k, depth + 1)
  }
  for (const r of roots) visit(r, 0)
  const grouped = new Set(groups.flatMap((g) => g.tasks.map((t) => t.id)))
  groups.push({
    id: UNCONTROLLED_GROUP_ID,
    title: 'Not controlled',
    tasks: sorted.filter((t) => !grouped.has(t.id))
  })
  return groups
}
