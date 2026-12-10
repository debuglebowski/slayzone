/**
 * The user's views as the phone reads them (docs/plans/spaces-and-views.md, phase 2):
 * the `views` of the `viewState` setting desktop saves on the user's hub, each with what
 * its settings say about the phone — "On the phone: Show / Hide", its projects and task
 * filters, and "Sidebar badge" — and which signed-in hub holds them (`pickViewsHub`).
 *
 * The views themselves are parsed by desktop's own parser (`parseViews`, through the
 * DOM-free `@slayzone/tabs-state/views` subpath), so the phone lists exactly the views
 * desktop shows, the defaults included when none were ever saved. The phone's fields are
 * read from the parsed view when the parser keeps them, else from the saved record, each
 * with its default when missing or unreadable: shown on the phone, `needs`.
 *
 * Pure: no React, no hub.
 */
import type { HubEntry } from '@slayzone/platform/hub-registry'
import {
  parseViews,
  type ViewDef,
  type ViewIcon,
  type ViewTaskFilter
} from '@slayzone/tabs-state/views'

/** Desktop's words for each task filter. */
export const VIEW_TASK_FILTER_LABELS: Readonly<Record<ViewTaskFilter, string>> = {
  needs: 'Needs me',
  running: 'Running',
  review: 'In review',
  bugs: 'Bugs'
}

/**
 * A view's "Sidebar badge" setting, as the phone counts it: `needs` its tasks in Needs
 * you, `all` its open tasks, `off` no count. Desktop's `prs` and `triage` counts are not
 * the phone's (none); a badge saved as `asks` (questions, before agents' asks were
 * removed) reads as `needs`.
 */
export const VIEW_BADGES = ['needs', 'all', 'off'] as const
export type ViewBadge = (typeof VIEW_BADGES)[number]

/** One view, with what the phone needs of it. */
export interface PhoneView {
  id: string
  name: string
  icon: ViewIcon
  /** The projects it shows; none: every project. */
  projectIds: string[]
  /** Its task filters (a task passes any one); none: every task. */
  taskFilters: ViewTaskFilter[]
  badge: ViewBadge
  /** "On the phone": Show (true) or Hide. */
  phone: boolean
}

/** What the phone shows of each view icon (text glyphs, like the app's other icons). */
export const VIEW_ICON_GLYPHS: Readonly<Record<ViewIcon, string>> = {
  inbox: '📥',
  grid: '▦',
  activity: '〰',
  clock: '◷',
  chat: '💬',
  bug: '🐞',
  star: '★',
  list: '☰',
  pr: '⇄'
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const oneOf = <T extends string>(choices: readonly T[], value: unknown, fallback: T): T =>
  (choices as readonly unknown[]).includes(value) ? (value as T) : fallback

/**
 * The phone's count of a saved badge. A Pull requests or Triage count (desktop's review
 * inbox, triage) is not the phone's yet: no count. Questions (`asks`, saved before asks
 * were removed) count what needs you now; anything unreadable too.
 */
function badgeOf(saved: unknown): ViewBadge {
  if (saved === 'prs' || saved === 'triage') return 'off'
  if (saved === 'asks') return 'needs'
  return oneOf(VIEW_BADGES, saved, 'needs')
}

/** The phone's fields of a view, read wherever they are: the parsed view first, the record second. */
type PhoneFields = { badge?: unknown; phone?: unknown }

function phoneViewOf(view: ViewDef, saved: Record<string, unknown> | undefined): PhoneView {
  const parsed = view as ViewDef & PhoneFields
  const field = (key: keyof PhoneFields): unknown => parsed[key] ?? saved?.[key]
  return {
    id: view.id,
    name: view.name,
    icon: view.icon,
    projectIds: view.projectIds,
    taskFilters: view.taskFilters,
    badge: badgeOf(field('badge')),
    // Only an explicit Hide hides a view: missing (an older desktop) shows it.
    phone: field('phone') !== false
  }
}

/**
 * Every view of a saved `viewState` (the setting's text; null = never saved), in
 * desktop's order, hidden ones included. Unreadable text is read as never saved — what
 * desktop does with it (it starts from the defaults and saves over it).
 */
export function parsePhoneViews(viewState: string | null | undefined): PhoneView[] {
  let state: unknown = {}
  if (viewState) {
    try {
      state = JSON.parse(viewState)
    } catch {
      state = {}
    }
  }
  const raw = isRecord(state) ? state.views : undefined
  const saved = new Map<string, Record<string, unknown>>()
  if (Array.isArray(raw)) {
    for (const v of raw) {
      if (isRecord(v) && typeof v.id === 'string' && !saved.has(v.id)) saved.set(v.id, v)
    }
  }
  return parseViews(raw).map((view) => phoneViewOf(view, saved.get(view.id)))
}

/** The views marked "On the phone: Show", in desktop's order. */
export function viewsOnPhone(views: readonly PhoneView[]): PhoneView[] {
  return views.filter((v) => v.phone)
}

/** Whether a saved `viewState` holds views (an app that has views saved them there). */
export function hasSavedViews(viewState: string | null | undefined): boolean {
  if (!viewState) return false
  try {
    const state: unknown = JSON.parse(viewState)
    return isRecord(state) && Array.isArray(state.views)
  } catch {
    return false
  }
}

/** One signed-in hub's `viewState`, as far as it has loaded. */
export interface HubViewState {
  hub: HubEntry
  /** The setting's text (null: never saved); undefined: not loaded (yet). */
  value: string | null | undefined
  /** `value` holds views (`hasSavedViews`). */
  saved: boolean
  /** Why the last read failed; null = it didn't. */
  error: string | null
}

/** Where the phone's views come from, or why there are none yet. */
export type ViewsSource =
  | { kind: 'loading'; hub: HubEntry }
  | { kind: 'failed'; hub: HubEntry; message: string }
  | { kind: 'read'; hub: HubEntry; value: string | null }

/**
 * Which hub's views the phone shows. Desktop saves them on its default hub, which the
 * phone cannot know — so the hub that HAS them, preferring the primary one (the first
 * signed in, `states[0]`):
 *
 *   1. the primary hub's, once it answers, when it holds views;
 *   2. else the first other hub (sign-in order) that answered with views;
 *   3. else, the primary hub failing: why; holding none: desktop's default views.
 *
 * Until the primary hub answers, nothing (it decides first, so the list never flips
 * from another hub's views to its own). Null when signed in to no hub.
 */
export function pickViewsHub(states: readonly HubViewState[]): ViewsSource | null {
  const [primary, ...others] = states
  if (!primary) return null
  if (primary.value === undefined && primary.error === null) {
    return { kind: 'loading', hub: primary.hub }
  }
  if (primary.saved) return { kind: 'read', hub: primary.hub, value: primary.value ?? null }
  const other = others.find((s) => s.saved)
  if (other) return { kind: 'read', hub: other.hub, value: other.value ?? null }
  if (primary.error !== null) return { kind: 'failed', hub: primary.hub, message: primary.error }
  return { kind: 'read', hub: primary.hub, value: primary.value ?? null }
}
