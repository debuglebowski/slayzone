import type { Task } from '@slayzone/task-contracts'
import { DEFAULT_COLUMNS, type ColumnConfig } from '@slayzone/projects-contracts'
import type { TreeGroupBy, TreeOrderBy, TreeOrderDir } from '@slayzone/tabs-state'

export const TEMP_GROUP_KEY = '__temporary__'
export const PINNED_GROUP_KEY = '__pinned__'
export const BLOCKED_GROUP_KEY = '__blocked__'
export const SNOOZED_GROUP_KEY = '__snoozed__'
export const NONE_GROUP_KEY = '__none__'

export interface TreeGroup {
  /** groupValue — matches what `moveTask` expects (status id, or 'p1'..'p5'). */
  key: string
  isTemp: boolean
  isPinned: boolean
  isBlocked?: boolean
  isSnoozed?: boolean
  /** Ungrouped bucket — `groupBy === 'none'`. Suppresses header + add-button. */
  isNone?: boolean
  tasks: Task[]
}

/**
 * Tree-local sort. Tiebreaks by `tiebreakKey` so manual drag-reorder persists
 * under any orderBy — `order` for normal groups, `pin_order` for the pinned
 * group (whose manual order is task-intrinsic). Independent of kanban's
 * `sortTasks` so kanban tiebreaker semantics stay untouched.
 */
export function orderTreeRows(
  tasks: Task[],
  orderBy: TreeOrderBy,
  dir: TreeOrderDir,
  tiebreakKey: 'order' | 'pin_order' = 'order'
): Task[] {
  const sorted = [...tasks].sort((a, b) => {
    let cmp = 0
    switch (orderBy) {
      case 'priority':
        cmp = a.priority - b.priority
        break
      case 'due_date':
        if (!a.due_date && !b.due_date) cmp = 0
        else if (!a.due_date) cmp = 1
        else if (!b.due_date) cmp = -1
        else cmp = a.due_date.localeCompare(b.due_date)
        break
      case 'title':
        cmp = a.title.localeCompare(b.title)
        break
      case 'created':
        // newest first by default
        cmp = b.created_at.localeCompare(a.created_at)
        break
      case 'last_interaction': {
        // Newest interaction first. Null → bottom. Bumped by chat user-messages
        // and recorded agent turns; see migrations v139.
        const av = a.last_interaction_at
        const bv = b.last_interaction_at
        if (av == null && bv == null) cmp = 0
        else if (av == null) cmp = 1
        else if (bv == null) cmp = -1
        else cmp = bv - av
        break
      }
      case 'manual':
      default:
        cmp = 0
    }
    if (cmp !== 0) return cmp
    return a[tiebreakKey] - b[tiebreakKey]
  })
  return dir === 'desc' ? sorted.reverse() : sorted
}

/** Which tasks split into groups of their own (`splitSeparateGroups`). */
export interface SeparateGroupOpts {
  groupTemporary: boolean
  groupPinned: boolean
  pinnedIds: ReadonlySet<string>
  groupBlocked?: boolean
  blockedIds?: ReadonlySet<string>
  groupSnoozed?: boolean
  /** What "snoozed" is measured against (`snoozed_until` after it). Default: the clock. */
  now?: Date
}

/** Snoozed: `snoozed_until` is still ahead of `now`. */
export function isSnoozedAt(task: Task, now: Date): boolean {
  return !!task.snoozed_until && new Date(task.snoozed_until).getTime() > now.getTime()
}

export interface GroupOpts extends SeparateGroupOpts {
  showEmpty: boolean
  statusFilter: Set<string>
}

export interface SeparateGroups {
  /** Pinned (leads), blocked (next); snoozed, then temporary (trail); empty ones left out. */
  leading: TreeGroup[]
  trailing: TreeGroup[]
  /** The tasks left for the grouping itself, in their order. */
  rest: Task[]
}

/**
 * Split pinned, blocked, snoozed and temporary tasks off, each into a group of its own
 * when its toggle is on. A task in more than one goes to the first of pinned, temporary,
 * snoozed, blocked (blocked counts tasks blocked by open dependencies, `blockedIds`).
 */
export function splitSeparateGroups(
  tasks: readonly Task[],
  opts: SeparateGroupOpts
): SeparateGroups {
  const pinnedTasks: Task[] = []
  const tempTasks: Task[] = []
  const blockedTasks: Task[] = []
  const snoozedTasks: Task[] = []
  const rest: Task[] = []
  const now = opts.now ?? new Date()
  for (const t of tasks) {
    if (opts.groupPinned && opts.pinnedIds.has(t.id)) pinnedTasks.push(t)
    else if (opts.groupTemporary && t.is_temporary) tempTasks.push(t)
    else if (opts.groupSnoozed && isSnoozedAt(t, now)) snoozedTasks.push(t)
    else if (opts.groupBlocked && (t.is_blocked || opts.blockedIds?.has(t.id))) blockedTasks.push(t)
    else rest.push(t)
  }
  const leading: TreeGroup[] = []
  if (pinnedTasks.length > 0)
    leading.push({ key: PINNED_GROUP_KEY, isTemp: false, isPinned: true, tasks: pinnedTasks })
  if (blockedTasks.length > 0)
    leading.push({
      key: BLOCKED_GROUP_KEY,
      isTemp: false,
      isPinned: false,
      isBlocked: true,
      tasks: blockedTasks
    })
  const trailing: TreeGroup[] = []
  if (snoozedTasks.length > 0)
    trailing.push({
      key: SNOOZED_GROUP_KEY,
      isTemp: false,
      isPinned: false,
      isSnoozed: true,
      tasks: snoozedTasks
    })
  if (tempTasks.length > 0)
    trailing.push({ key: TEMP_GROUP_KEY, isTemp: true, isPinned: false, tasks: tempTasks })
  return { leading, trailing, rest }
}

/**
 * Bucket roots into groups according to `groupBy`. Pinned tasks split into
 * their own group when `groupPinned` is on (winning over temp). Temp tasks
 * split into their own group when `groupTemporary` is on. Otherwise mixed
 * into their natural status/priority bucket. Snoozed tasks split when
 * `groupSnoozed` is on (ahead of the temporary group). Remaining blocked tasks
 * split when `groupBlocked` is on, including tasks blocked by open dependencies.
 *
 * When `showEmpty` is on:
 * - groupBy='status': render every column from `columns` even if empty, but
 *   still respect `statusFilter` (filter wins — a column hidden by filter
 *   stays hidden).
 * - groupBy='priority': render all 5 buckets (p1..p5).
 */
export function groupTreeRows(
  roots: Task[],
  groupBy: TreeGroupBy,
  columns: ColumnConfig[] | null,
  opts: GroupOpts
): TreeGroup[] {
  const { leading, trailing, rest: persistent } = splitSeparateGroups(roots, opts)
  const groups: TreeGroup[] = [...leading]

  // Snoozed + temporary groups render last — append right before each return path.
  const appendTrailing = (): TreeGroup[] => {
    groups.push(...trailing)
    return groups
  }

  if (groupBy === 'none') {
    // Single ungrouped bucket. Pinned/temp still split when their toggles on,
    // so users can pull those to the top without forcing status/priority bins.
    if (persistent.length > 0 || opts.showEmpty) {
      groups.push({
        key: NONE_GROUP_KEY,
        isTemp: false,
        isPinned: false,
        isNone: true,
        tasks: persistent
      })
    }
    return appendTrailing()
  }

  if (groupBy === 'status') {
    const byKey = new Map<string, Task[]>()
    for (const t of persistent) {
      const arr = byKey.get(t.status) ?? []
      arr.push(t)
      byKey.set(t.status, arr)
    }
    const ordered = [...(columns ?? DEFAULT_COLUMNS)].sort((a, b) => a.position - b.position)
    for (const col of ordered) {
      if (opts.showEmpty && opts.statusFilter.size > 0 && !opts.statusFilter.has(col.id)) continue
      const tasks = byKey.get(col.id) ?? []
      if (!opts.showEmpty && tasks.length === 0) continue
      groups.push({ key: col.id, isTemp: false, isPinned: false, tasks })
      byKey.delete(col.id)
    }
    // Keep legacy statuses visible after the configured workflow.
    for (const [key, tasks] of byKey) {
      groups.push({ key, isTemp: false, isPinned: false, tasks })
    }
    return appendTrailing()
  }

  // groupBy === 'priority'
  const byPrio = new Map<number, Task[]>()
  for (const t of persistent) {
    const p = typeof t.priority === 'number' ? t.priority : 5
    const arr = byPrio.get(p) ?? []
    arr.push(t)
    byPrio.set(p, arr)
  }
  const prioRange = opts.showEmpty
    ? [1, 2, 3, 4, 5]
    : Array.from(byPrio.keys()).sort((a, b) => a - b)
  for (const p of prioRange) {
    const arr = byPrio.get(p) ?? []
    if (!opts.showEmpty && arr.length === 0) continue
    groups.push({ key: `p${p}`, isTemp: false, isPinned: false, tasks: arr })
  }
  return appendTrailing()
}
