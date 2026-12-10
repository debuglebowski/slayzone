/**
 * Views (docs/plans/spaces-and-views.md, phase 2): user-made workspaces of panels that
 * are not a task's: what needs you, the board across projects, everything agents reported.
 * The Home tab shows the active view (none: today's Home board). A view is global,
 * optionally filtered to one project (`scope`). A project's dashboard (its 🏠) is not
 * one of them: it lives on the project (`dashboardView`).
 *
 * Saved in the `viewState` slice next to the spaces (one per-user record, one write).
 * `layout` is the view's own panel layout (`TaskLayout`, over the view's panel kinds);
 * null until the view is first shown, when its `preset` seeds it.
 *
 * Its settings (Configure view): which tasks it shows (`show`), the sidebar count
 * (`badge`), desktop notifications (`notify`) and whether the phone lists it (`phone`).
 * `view-tasks.ts` turns them into what a panel lists, counts and notifies.
 */
import { parseTaskLayout, type TaskLayout } from '@slayzone/task-contracts'

export const VIEW_ICONS = [
  'inbox',
  'grid',
  'activity',
  'clock',
  'chat',
  'bug',
  'star',
  'list',
  'pr'
] as const
export type ViewIcon = (typeof VIEW_ICONS)[number]

/**
 * What an empty view starts with (`layout` null). `tasks`: one Tasks panel (Needs me's).
 * Saved before the Inbox panel was removed, `inbox` reads as `tasks` ({@link parseView}).
 */
export const VIEW_PRESETS = [
  'tasks',
  'overview',
  'activity',
  'project',
  'reviews',
  'triage',
  'blank'
] as const
export type ViewPreset = (typeof VIEW_PRESETS)[number]

/**
 * A filter on a view's tasks (`view-tasks.ts` decides): the ones that need you (Needs
 * you: the agent group, `agentGroup`), running agents, tasks in review, or bugs. A view shows the tasks passing any of
 * its filters; with none, all of them.
 */
export const VIEW_TASK_FILTERS = ['needs', 'running', 'review', 'bugs'] as const
export type ViewTaskFilter = (typeof VIEW_TASK_FILTERS)[number]

/**
 * The count next to a view in the sidebar: its tasks in Needs you, its open tasks,
 * the pull requests that ask me to act (review, address, merge: the review inbox's
 * `actionable`), the tasks in triage, or none. Saved before asks were removed, `asks`
 * (its open asks) reads as `needs` ({@link parseView}).
 */
export const VIEW_BADGES = ['needs', 'all', 'prs', 'triage', 'off'] as const
export type ViewBadge = (typeof VIEW_BADGES)[number]

/**
 * Desktop notifications for a view: a task of it entering Needs you, every report, or
 * none (saved before asks were removed, `asks` reads as `needs`) — or, for
 * a view holding a Pull requests panel, a PR newly needing my review or returned to me
 * (the review inbox's `ReviewNotifier`; task reports stay quiet) — or, `triage`, a task
 * newly in triage (`TriageNotifier`).
 */
export const VIEW_NOTIFIES = ['needs', 'all', 'prs', 'triage', 'off'] as const
export type ViewNotify = (typeof VIEW_NOTIFIES)[number]

export interface ViewDef {
  id: string
  name: string
  icon: ViewIcon
  /** The projects every panel shows (ids, in no particular order); empty: all of them. */
  projectIds: string[]
  /** Which of those projects' tasks every panel shows: any filter's; empty: all of them. */
  taskFilters: ViewTaskFilter[]
  /** The sidebar's count for this view. */
  badge: ViewBadge
  /** Desktop notifications for this view's tasks. */
  notify: ViewNotify
  /** Listed in the phone app (which reads it; the desktop only stores and edits it). */
  phone: boolean
  preset: ViewPreset
  layout: TaskLayout | null
}

/** What a view's settings are when nothing says otherwise (saved before they existed). */
export const VIEW_SETTING_DEFAULTS: Pick<ViewDef, 'taskFilters' | 'badge' | 'notify' | 'phone'> = {
  taskFilters: [],
  badge: 'needs',
  notify: 'needs',
  phone: true
}

/** The settings a view the user makes starts with: counted, quiet, off the phone. */
const MADE_VIEW_SETTINGS: Pick<ViewDef, 'taskFilters' | 'badge' | 'notify' | 'phone'> = {
  taskFilters: [],
  badge: 'needs',
  notify: 'off',
  phone: false
}

export const NEEDS_ME_VIEW_ID = 'view-needs-me'
export const OVERVIEW_VIEW_ID = 'view-overview'

/** The views a new user starts with. */
export function defaultViews(): ViewDef[] {
  return [
    {
      id: NEEDS_ME_VIEW_ID,
      name: 'Needs me',
      icon: 'inbox',
      projectIds: [],
      ...VIEW_SETTING_DEFAULTS,
      taskFilters: ['needs'],
      preset: 'tasks',
      layout: null
    },
    {
      id: OVERVIEW_VIEW_ID,
      name: 'Overview',
      icon: 'grid',
      projectIds: [],
      ...VIEW_SETTING_DEFAULTS,
      preset: 'overview',
      layout: null
    }
  ]
}

/** A view the user adds (＋ in the sidebar): all projects, nothing laid out yet. */
export function newView(views: readonly ViewDef[], name?: string): ViewDef {
  return {
    id: newViewId(),
    name: name?.trim() || uniqueViewName(views, 'New view'),
    icon: 'grid',
    projectIds: [],
    ...MADE_VIEW_SETTINGS,
    preset: 'blank',
    layout: null
  }
}

/** The views the user can start from (＋ New view's menu): a blank one, or a template. */
export const VIEW_TEMPLATES = ['blank', 'reviews', 'triage'] as const
export type ViewTemplate = (typeof VIEW_TEMPLATES)[number]

/**
 * A view the user adds from a template. Reviews: my pull requests across GitHub (one
 * Pull requests panel), counted by the PRs that ask me to act, on every project.
 * Triage: new tasks in triage across projects (one Triage panel), counted and notified
 * by them.
 */
export function newViewFrom(
  views: readonly ViewDef[],
  template: ViewTemplate,
  name?: string
): ViewDef {
  if (template === 'blank') return newView(views, name)
  if (template === 'triage')
    return {
      ...newView(views),
      name: name?.trim() || uniqueViewName(views, 'Triage'),
      icon: 'inbox',
      badge: 'triage',
      notify: 'triage',
      preset: 'triage'
    }
  return {
    ...newView(views),
    name: name?.trim() || uniqueViewName(views, 'Reviews'),
    icon: 'pr',
    badge: 'prs',
    preset: 'reviews'
  }
}

/** A project's dashboard's view id: the view its 🏠 opens, kept on the project. */
const DASHBOARD_PREFIX = 'dashboard:'

export function dashboardViewId(projectId: string): string {
  return `${DASHBOARD_PREFIX}${projectId}`
}

/** The project whose dashboard `viewId` is; null for every other view. */
export function dashboardProjectOf(viewId: string | null): string | null {
  return viewId?.startsWith(DASHBOARD_PREFIX) ? viewId.slice(DASHBOARD_PREFIX.length) || null : null
}

/**
 * A project's dashboard as a view: one per project, on the project (shared by its
 * members, `projects.dashboard_config`), never in the views list. Named after the
 * project; its board with its Editor, Git, Processes and Automations beside it
 * (preset `project`). Quiet: no count, no notifications, not on the phone.
 */
export function dashboardView(
  project: { id: string; name: string },
  layout: TaskLayout | null
): ViewDef {
  return {
    id: dashboardViewId(project.id),
    name: project.name,
    icon: 'grid',
    projectIds: [project.id],
    taskFilters: [],
    badge: 'off',
    notify: 'off',
    phone: false,
    preset: 'project',
    layout
  }
}

/**
 * The one project a view shows, when it shows exactly one (what its project panels,
 * shortcuts and new tasks act on); null when it shows several or all.
 */
export function soleProjectOf(view: Pick<ViewDef, 'projectIds'> | undefined): string | null {
  return view?.projectIds.length === 1 ? view.projectIds[0] : null
}

/** The one project view `viewId` shows (a dashboard's, or {@link soleProjectOf}); else null. */
export function viewProjectOf(views: readonly ViewDef[], viewId: string | null): string | null {
  return dashboardProjectOf(viewId) ?? soleProjectOf(views.find((v) => v.id === viewId))
}

/**
 * A `project` layout from before its panels got columns of their own: the board and
 * the project's panels as tabs of one group (it never shipped in a release).
 */
function isTabbedProjectLayout(layout: TaskLayout | null): boolean {
  return (
    layout?.layoutId === 'view:project' &&
    layout.columns.some((c) =>
      c.slots.some(
        (s) => s.tabs.some((t) => t.instanceId === 'editor:00000001') && s.tabs.length > 1
      )
    )
  )
}

/** A dashboard saved as a view, before dashboards moved to their projects. */
export interface LegacyDashboard {
  viewId: string
  projectId: string
  /** Its layout, when on the current `project` preset; null starts it afresh. */
  layout: TaskLayout | null
}

/**
 * The dashboards saved in the views list: each project's first scoped view (the one
 * its 🏠 opened), never a built-in one. Its layout moves along only when it is on the
 * `project` preset's current version; otherwise the project's starts afresh.
 */
export function legacyDashboards(views: readonly ViewDef[]): LegacyDashboard[] {
  const seen = new Set<string>()
  const out: LegacyDashboard[] = []
  for (const view of views) {
    // Saved back then with one project (`scope`), read as `projectIds` of one.
    const projectId = soleProjectOf(view)
    if (projectId === null || view.id === OVERVIEW_VIEW_ID || view.id === NEEDS_ME_VIEW_ID) continue
    if (seen.has(projectId)) continue
    seen.add(projectId)
    const current = view.preset === 'project' && !isTabbedProjectLayout(view.layout)
    out.push({ viewId: view.id, projectId, layout: current ? view.layout : null })
  }
  return out
}

export function newViewId(): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `view-${rand}`
}

/** "New view", "New view 2", … — a name no view has yet. */
export function uniqueViewName(views: readonly ViewDef[], base: string): string {
  const taken = new Set(views.map((v) => v.name))
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T =>
  list.includes(v as T) ? (v as T) : fallback

/**
 * Values saved before agent asks were removed (v0.46): the Inbox preset is a Tasks
 * panel's, a count or notification of open asks is one of the tasks in Needs you.
 */
const LEGACY_VIEW_VALUES: Readonly<Record<string, string>> = { inbox: 'tasks', asks: 'needs' }
const current = (v: unknown): unknown =>
  typeof v === 'string' && Object.hasOwn(LEGACY_VIEW_VALUES, v) ? LEGACY_VIEW_VALUES[v] : v

/** Each distinct non-empty string of `v` (an array); null when `v` is not an array. */
const idsOf = (v: unknown): string[] | null =>
  Array.isArray(v)
    ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x !== ''))]
    : null

/** Each distinct task filter of `v` (an array), in {@link VIEW_TASK_FILTERS}' order. */
const filtersOf = (v: unknown): ViewTaskFilter[] | null =>
  Array.isArray(v) ? VIEW_TASK_FILTERS.filter((f) => v.includes(f)) : null

/** What Configure view changes. */
export type ViewSettingsPatch = Partial<
  Pick<ViewDef, 'name' | 'icon' | 'projectIds' | 'taskFilters' | 'badge' | 'notify' | 'phone'>
>

/** A patch with only what it may set: unknown values and an empty name are left out. */
export function cleanViewPatch(patch: ViewSettingsPatch): ViewSettingsPatch {
  const out: ViewSettingsPatch = {}
  if (typeof patch.name === 'string' && patch.name.trim()) out.name = patch.name.trim()
  if ((VIEW_ICONS as readonly unknown[]).includes(patch.icon)) out.icon = patch.icon
  const projectIds = idsOf(patch.projectIds)
  if (projectIds) out.projectIds = projectIds
  const taskFilters = filtersOf(patch.taskFilters)
  if (taskFilters) out.taskFilters = taskFilters
  if ((VIEW_BADGES as readonly unknown[]).includes(patch.badge)) out.badge = patch.badge
  if ((VIEW_NOTIFIES as readonly unknown[]).includes(patch.notify)) out.notify = patch.notify
  if (typeof patch.phone === 'boolean') out.phone = patch.phone
  return out
}

/**
 * One saved view, or null when it cannot be read. Settings saved before they existed
 * (or unreadable) take {@link VIEW_SETTING_DEFAULTS}; ones saved before asks were removed
 * read as their Needs-you successors (`LEGACY_VIEW_VALUES`; its layout's Inbox panel:
 * `parseTaskLayout`). Saved with one project (`scope`,
 * null for all) and one Show (`show`, 'all' for everything) before both took several.
 */
export function parseView(raw: unknown): ViewDef | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id === '') return null
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'View'
  const icon = (VIEW_ICONS as readonly unknown[]).includes(raw.icon)
    ? (raw.icon as ViewIcon)
    : 'grid'
  const preset = oneOf(VIEW_PRESETS, current(raw.preset), 'blank')
  return {
    id: raw.id,
    name,
    icon,
    projectIds:
      idsOf(raw.projectIds) ?? (typeof raw.scope === 'string' && raw.scope ? [raw.scope] : []),
    taskFilters: filtersOf(raw.taskFilters) ?? VIEW_TASK_FILTERS.filter((f) => f === raw.show),
    badge: oneOf(VIEW_BADGES, current(raw.badge), VIEW_SETTING_DEFAULTS.badge),
    notify: oneOf(VIEW_NOTIFIES, current(raw.notify), VIEW_SETTING_DEFAULTS.notify),
    phone: typeof raw.phone === 'boolean' ? raw.phone : VIEW_SETTING_DEFAULTS.phone,
    preset,
    layout: raw.layout == null ? null : parseTaskLayout(raw.layout)
  }
}

/**
 * The saved views; the defaults when none were ever saved (the key is absent). An empty
 * list stays empty: the user deleted them all.
 */
export function parseViews(raw: unknown): ViewDef[] {
  if (raw === undefined) return defaultViews()
  if (!Array.isArray(raw)) return defaultViews()
  const seen = new Set<string>()
  return raw.flatMap((v) => {
    const view = parseView(v)
    if (!view || seen.has(view.id)) return []
    seen.add(view.id)
    return [view]
  })
}
