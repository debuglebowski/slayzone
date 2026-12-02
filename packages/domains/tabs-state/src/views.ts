/**
 * Views (docs/plans/spaces-and-views.md, phase 2): user-made workspaces of panels that
 * are not a task's: an Inbox, the board across projects, everything agents reported.
 * The Home tab shows the active view (none: today's Home board). A view is global,
 * optionally scoped to one project.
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
  'list'
] as const
export type ViewIcon = (typeof VIEW_ICONS)[number]

/** What an empty view starts with (`layout` null). */
export const VIEW_PRESETS = ['inbox', 'overview', 'activity', 'project', 'blank'] as const
export type ViewPreset = (typeof VIEW_PRESETS)[number]

/**
 * Which of its project's tasks a view shows (`view-tasks.ts` decides): everything, the
 * ones that need you (an open ask), running agents, tasks in review, or bugs.
 */
export const VIEW_SHOWS = ['all', 'needs', 'running', 'review', 'bugs'] as const
export type ViewShow = (typeof VIEW_SHOWS)[number]

/** The count next to a view in the sidebar: its tasks with an open ask, its open tasks, or none. */
export const VIEW_BADGES = ['asks', 'all', 'off'] as const
export type ViewBadge = (typeof VIEW_BADGES)[number]

/** Desktop notifications for a view's tasks: new asks, every report, or none. */
export const VIEW_NOTIFIES = ['asks', 'all', 'off'] as const
export type ViewNotify = (typeof VIEW_NOTIFIES)[number]

export interface ViewDef {
  id: string
  name: string
  icon: ViewIcon
  /** A project id: every panel shows that project only. Null: all projects. */
  scope: string | null
  /** Which tasks every panel shows (after the scope). */
  show: ViewShow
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
export const VIEW_SETTING_DEFAULTS: Pick<ViewDef, 'show' | 'badge' | 'notify' | 'phone'> = {
  show: 'all',
  badge: 'asks',
  notify: 'asks',
  phone: true
}

/** The settings a view the user makes starts with: counted, quiet, off the phone. */
const MADE_VIEW_SETTINGS: Pick<ViewDef, 'show' | 'badge' | 'notify' | 'phone'> = {
  show: 'all',
  badge: 'asks',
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
      scope: null,
      ...VIEW_SETTING_DEFAULTS,
      show: 'needs',
      preset: 'inbox',
      layout: null
    },
    {
      id: OVERVIEW_VIEW_ID,
      name: 'Overview',
      icon: 'grid',
      scope: null,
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
    scope: null,
    ...MADE_VIEW_SETTINGS,
    preset: 'blank',
    layout: null
  }
}

/**
 * A project's own view (its 🏠): scoped to it, named after it, its board with its
 * Editor, Git, Processes and Automations as tabs beside it (preset `project`).
 */
export function newProjectView(projectId: string, name: string): ViewDef {
  return {
    id: newViewId(),
    name: name.trim() || 'Project',
    icon: 'grid',
    scope: projectId,
    ...MADE_VIEW_SETTINGS,
    preset: 'project',
    layout: null
  }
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

/**
 * Every project's dashboard (the view its 🏠 opens: the first one scoped to it) not yet
 * on the `project` preset, or still on its tabbed first version, moves to it, its
 * layout started afresh: the board, with the project's Editor, Git, Processes and
 * Automations toggled from the header. Once on the preset it is the user's again.
 * The built-in views are never a project's dashboard, even scoped to one.
 */
function upgradeProjectViews(views: ViewDef[]): ViewDef[] {
  const seen = new Set<string>()
  return views.map((view) => {
    if (view.scope === null || view.id === OVERVIEW_VIEW_ID || view.id === NEEDS_ME_VIEW_ID)
      return view
    if (seen.has(view.scope)) return view
    seen.add(view.scope)
    return view.preset === 'project' && !isTabbedProjectLayout(view.layout)
      ? view
      : { ...view, preset: 'project', layout: null }
  })
}

/** The view a project's 🏠 opens: the first one scoped to it. */
export function projectViewOf(views: readonly ViewDef[], projectId: string): ViewDef | null {
  return views.find((v) => v.scope === projectId) ?? null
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

/** What Configure view changes. */
export type ViewSettingsPatch = Partial<
  Pick<ViewDef, 'name' | 'icon' | 'scope' | 'show' | 'badge' | 'notify' | 'phone'>
>

/** A patch with only what it may set: unknown values and an empty name are left out. */
export function cleanViewPatch(patch: ViewSettingsPatch): ViewSettingsPatch {
  const out: ViewSettingsPatch = {}
  if (typeof patch.name === 'string' && patch.name.trim()) out.name = patch.name.trim()
  if ((VIEW_ICONS as readonly unknown[]).includes(patch.icon)) out.icon = patch.icon
  if (patch.scope === null || (typeof patch.scope === 'string' && patch.scope))
    out.scope = patch.scope
  if ((VIEW_SHOWS as readonly unknown[]).includes(patch.show)) out.show = patch.show
  if ((VIEW_BADGES as readonly unknown[]).includes(patch.badge)) out.badge = patch.badge
  if ((VIEW_NOTIFIES as readonly unknown[]).includes(patch.notify)) out.notify = patch.notify
  if (typeof patch.phone === 'boolean') out.phone = patch.phone
  return out
}

/**
 * One saved view, or null when it cannot be read. Settings saved before they existed
 * (or unreadable) take {@link VIEW_SETTING_DEFAULTS}.
 */
export function parseView(raw: unknown): ViewDef | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id === '') return null
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'View'
  const icon = (VIEW_ICONS as readonly unknown[]).includes(raw.icon)
    ? (raw.icon as ViewIcon)
    : 'grid'
  const preset = (VIEW_PRESETS as readonly unknown[]).includes(raw.preset)
    ? (raw.preset as ViewPreset)
    : 'blank'
  return {
    id: raw.id,
    name,
    icon,
    scope: typeof raw.scope === 'string' && raw.scope ? raw.scope : null,
    show: oneOf(VIEW_SHOWS, raw.show, VIEW_SETTING_DEFAULTS.show),
    badge: oneOf(VIEW_BADGES, raw.badge, VIEW_SETTING_DEFAULTS.badge),
    notify: oneOf(VIEW_NOTIFIES, raw.notify, VIEW_SETTING_DEFAULTS.notify),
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
  return upgradeProjectViews(
    raw.flatMap((v) => {
      const view = parseView(v)
      if (!view || seen.has(view.id)) return []
      seen.add(view.id)
      return [view]
    })
  )
}
