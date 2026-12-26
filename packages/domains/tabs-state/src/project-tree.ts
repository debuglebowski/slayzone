import type { Task } from '@slayzone/task-contracts'
import type { ProjectsDisplay } from './tree-display'
import { groupTreeRows, orderTreeRows, type TreeGroup } from './tree-grouping'
import type { ColumnsByProjectId } from './task-selection'

/**
 * How a Projects block lays its shown tasks out (`visibleTreeTaskIds`): each project's
 * tasks in the block's order, the sub-tasks under their parents, the rest in groups. Pure;
 * the sidebar draws it, Slay Mode's queue follows it (`spaceTaskOrder`).
 */

/** Project id → its shown tasks, in the block's order. */
export function treeTasksByProject(
  tasks: readonly Task[],
  shownIds: ReadonlySet<string>,
  { treeOrderBy, treeOrderDir }: Pick<ProjectsDisplay, 'treeOrderBy' | 'treeOrderDir'>
): Map<string, Task[]> {
  const out = new Map<string, Task[]>()
  for (const t of tasks) {
    if (!shownIds.has(t.id)) continue
    const list = out.get(t.project_id)
    if (list) list.push(t)
    else out.set(t.project_id, [t])
  }
  for (const [id, list] of out) out.set(id, orderTreeRows(list, treeOrderBy, treeOrderDir))
  return out
}

/** Whether `task` is a row under its parent: sub-tasks nest, and the parent shows. */
function isNested(task: Task, shownIds: ReadonlySet<string>): task is Task & { parent_id: string } {
  return !!task.parent_id && shownIds.has(task.parent_id)
}

/** Shown parent id → its shown sub-tasks, in their project's order. */
export function treeChildrenByParent(
  tasksByProject: ReadonlyMap<string, readonly Task[]>,
  shownIds: ReadonlySet<string>
): Map<string, Task[]> {
  const out = new Map<string, Task[]>()
  for (const list of tasksByProject.values())
    for (const t of list) {
      if (!isNested(t, shownIds)) continue
      const kids = out.get(t.parent_id)
      if (kids) kids.push(t)
      else out.set(t.parent_id, [t])
    }
  return out
}

export interface TreeRootGroupsInput {
  display: ProjectsDisplay
  /** Sub-tasks go under their parents; off: every shown task is a top-level row. */
  nested: boolean
  /** Statuses the conditions name (none: every one): the empty groups shown. */
  statusFilter: Set<string>
  pinnedIds: ReadonlySet<string>
  blockedIds?: ReadonlySet<string>
  columnsByProjectId?: ColumnsByProjectId
  now?: Date
}

/** Project id → its top-level tasks in the block's groups, in order. */
export function treeRootGroups(
  tasksByProject: ReadonlyMap<string, readonly Task[]>,
  shownIds: ReadonlySet<string>,
  input: TreeRootGroupsInput
): Map<string, TreeGroup[]> {
  const d = input.display
  const out = new Map<string, TreeGroup[]>()
  for (const [projectId, list] of tasksByProject) {
    const roots = list.filter((t) => !input.nested || !isNested(t, shownIds))
    const groups = groupTreeRows(
      roots,
      d.treeGroupBy,
      input.columnsByProjectId?.get(projectId) ?? null,
      {
        showEmpty: d.treeShowEmptyGroups,
        statusFilter: input.statusFilter,
        groupTemporary: d.treeGroupTemporary,
        groupPinned: d.treeGroupPinned,
        groupBlocked: d.treeGroupBlocked,
        blockedIds: input.blockedIds,
        groupSnoozed: d.treeGroupSnoozed,
        pinnedIds: input.pinnedIds,
        now: input.now
      }
    )
    // The pinned group's manual order is the task's own (`pin_order`), not `order`.
    out.set(
      projectId,
      groups.map((g) =>
        g.isPinned
          ? { ...g, tasks: orderTreeRows(g.tasks, d.treeOrderBy, d.treeOrderDir, 'pin_order') }
          : g
      )
    )
  }
  return out
}
