import type { ActivityGroupBy, TaskReport } from '@slayzone/task-contracts'
import { ACTIVITY_GROUP_BYS } from '@slayzone/task-contracts'

/**
 * A view's Activity (docs/plans/spaces-and-views.md, Activity v2): every report across
 * the view's tasks, filtered by type, project and who wrote it, shown by day or grouped
 * by task or project. Pure: the panel feeds it the rows and how to name things.
 */

export type ActivityRow = TaskReport & { taskTitle: string; projectId: string }

export interface ActivityFilter {
  /** Report types shown; empty = all. */
  types: string[]
  /** Projects shown; empty = all. */
  projects: string[]
  /** Who wrote it (`whoOf` labels); empty = everyone. */
  who: string[]
  groupBy: ActivityGroupBy
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []

/** The filter an Activity panel keeps in its settings. */
export function activityFilterOf(settings: Record<string, unknown>): ActivityFilter {
  const groupBy = (ACTIVITY_GROUP_BYS as readonly unknown[]).includes(settings.groupBy)
    ? (settings.groupBy as ActivityGroupBy)
    : 'none'
  return {
    types: strings(settings.filterTypes),
    projects: strings(settings.filterProjects),
    who: strings(settings.filterWho),
    groupBy
  }
}

/** How many filters are on (the Filter button's count). */
export const activeFilterCount = (f: ActivityFilter): number =>
  f.types.length + f.projects.length + f.who.length

/**
 * Who wrote a report, as a badge says it: you, a hook in the agent ("Auto"), or the
 * agent — by its provider's name when `agentName` knows the id.
 */
export function whoOf(r: TaskReport, agentName?: (agentId: string) => string | null): string {
  if (r.author.type === 'user') return 'You'
  if (r.author.type === 'hook') return 'Auto'
  const id = r.author.id
  return (id && agentName?.(id)) || id || 'Agent'
}

/** The rows the filter keeps, in their order. */
export function filterActivity<R extends ActivityRow>(
  rows: readonly R[],
  filter: ActivityFilter,
  who: (r: R) => string
): R[] {
  return rows.filter(
    (r) =>
      (filter.types.length === 0 || filter.types.includes(r.type)) &&
      (filter.projects.length === 0 || filter.projects.includes(r.projectId)) &&
      (filter.who.length === 0 || filter.who.includes(who(r)))
  )
}

/**
 * The report types every Activity offers, in this order; others it saw follow (rows
 * stored before asks and done / blocked were removed: their labels are
 * {@link LEGACY_ACTIVITY_LABELS}').
 */
export const ACTIVITY_TYPES: readonly { type: string; label: string }[] = [
  { type: 'note', label: 'Note' },
  { type: 'reply', label: 'Reply' },
  { type: 'todo', label: 'Todo' }
]

/** Labels of types no longer written, for stored rows. */
export const LEGACY_ACTIVITY_LABELS: Readonly<Record<string, string>> = {
  done: 'Done',
  blocked: 'Blocked',
  ask: 'Ask',
  answer: 'Answer',
  forward: 'Forward',
  handoff: 'Hand-off'
}

/** What the filter can pick from: the types, projects and writers the rows have. */
export function activityFacets<R extends ActivityRow>(
  rows: readonly R[],
  who: (r: R) => string
): { types: string[]; projects: string[]; who: string[] } {
  const seenTypes = new Set(rows.map((r) => r.type))
  const known = ACTIVITY_TYPES.map((t) => t.type)
  return {
    types: [...known, ...[...seenTypes].filter((t) => !known.includes(t)).sort()],
    projects: [...new Set(rows.map((r) => r.projectId).filter(Boolean))],
    who: [...new Set(rows.map(who))]
  }
}

export interface ActivitySection<R> {
  /** A day (`groupBy` none), a task or a project. */
  key: string
  rows: R[]
}

/**
 * Rows (newest first) in sections: by day when not grouped, else one per task or
 * project, the one with the newest report first. Each section keeps the rows' order.
 */
export function groupActivity<R extends ActivityRow>(
  rows: readonly R[],
  groupBy: ActivityGroupBy,
  dayOf: (r: R) => string
): ActivitySection<R>[] {
  const keyOf =
    groupBy === 'task' ? (r: R) => r.taskId : groupBy === 'project' ? (r: R) => r.projectId : dayOf
  const sections: ActivitySection<R>[] = []
  const byKey = new Map<string, ActivitySection<R>>()
  for (const r of rows) {
    const key = keyOf(r)
    let section = byKey.get(key)
    if (!section || (groupBy === 'none' && sections[sections.length - 1] !== section)) {
      // A day only runs on while its rows do (they come newest first).
      section = { key, rows: [] }
      byKey.set(key, section)
      sections.push(section)
    }
    section.rows.push(r)
  }
  return sections
}
