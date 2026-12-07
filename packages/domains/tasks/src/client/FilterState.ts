export type GroupKey = 'none' | 'active' | 'status' | 'priority' | 'due_date'
export type DueDateRange = 'all' | 'overdue' | 'today' | 'week' | 'later'
export type SortKey = 'manual' | 'priority' | 'due_date' | 'title' | 'created'
export type CompletedFilter = 'none' | 'all'
export type ViewMode = 'board' | 'list'
/**
 * Whose tasks the board shows, by the hub user assigned (`assignee_user_id`).
 * `'me'` is whoever is viewing, so the stored value still works when someone else
 * opens the same view. Only applies on a hub with login. Without one there are no
 * people, and `applyFilters` ignores it.
 */
export type AssigneeFilter = 'all' | 'me' | 'unassigned' | { userId: string }

export interface CardProperties {
  priority: boolean
  dueDate: boolean
  /** The task's estimate (shown only on projects with estimates on). */
  estimate: boolean
  terminal: boolean
  linear: boolean
  blocked: boolean
  subtasks: boolean
  merge: boolean
  tags: boolean
}

/** Per-view-mode display settings */
export interface ViewConfig {
  groupBy: GroupKey
  sortBy: SortKey
  showEmptyColumns: boolean
  completedFilter: CompletedFilter
  showArchived: boolean
  showSubTasks: boolean
  showBlockedColumn: boolean
  blockedColumnAfter: string | null
  showSnoozedColumn: boolean
  snoozedColumnAfter: string | null
  /**
   * Tasks in a triage column, and the column itself. Off: triage is worked in the
   * Triage view, not on the board.
   */
  showTriage: boolean
}

export interface FilterState {
  viewMode: ViewMode
  board: ViewConfig
  list: ViewConfig
  // Shared across views
  priority: number | null // null = all priorities
  dueDateRange: DueDateRange
  tagIds: string[] // selected tag IDs
  assignee: AssigneeFilter
  cardProperties: CardProperties
}

export const defaultCardProperties: CardProperties = {
  priority: true,
  dueDate: true,
  estimate: true,
  terminal: true,
  linear: true,
  blocked: true,
  subtasks: true,
  merge: true,
  tags: true
}

export const defaultBoardConfig: ViewConfig = {
  groupBy: 'status',
  sortBy: 'manual',
  showEmptyColumns: true,
  completedFilter: 'all',
  showArchived: false,
  showSubTasks: false,
  showBlockedColumn: false,
  blockedColumnAfter: null,
  showSnoozedColumn: false,
  snoozedColumnAfter: null,
  showTriage: false
}

export const defaultListConfig: ViewConfig = {
  groupBy: 'status',
  sortBy: 'manual',
  showEmptyColumns: true,
  completedFilter: 'all',
  showArchived: false,
  showSubTasks: false,
  showBlockedColumn: false,
  blockedColumnAfter: null,
  showSnoozedColumn: false,
  snoozedColumnAfter: null,
  showTriage: false
}

export const defaultFilterState: FilterState = {
  viewMode: 'board',
  board: defaultBoardConfig,
  list: defaultListConfig,
  priority: null,
  dueDateRange: 'all',
  tagIds: [],
  assignee: 'all',
  cardProperties: defaultCardProperties
}

/** Whether `a` and `b` select the same people. */
export function sameAssigneeFilter(a: AssigneeFilter, b: AssigneeFilter): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b
  return a.userId === b.userId
}

/** A stored assignee filter, checked; anything unreadable is `'all'`. */
export function parseAssigneeFilter(raw: unknown): AssigneeFilter {
  if (raw === 'all' || raw === 'me' || raw === 'unassigned') return raw
  if (raw && typeof raw === 'object') {
    const userId = (raw as { userId?: unknown }).userId
    if (typeof userId === 'string' && userId.length > 0) return { userId }
  }
  return 'all'
}

/** Get the active view's config */
export function getViewConfig(filter: FilterState): ViewConfig {
  return filter[filter.viewMode]
}

export function migrateViewConfig(
  raw: Record<string, unknown>,
  defaults: ViewConfig,
  allowListOnly: boolean
): ViewConfig {
  const config = { ...defaults }
  const groupBy = raw.groupBy as string | undefined
  if (groupBy === 'status' || groupBy === 'priority' || groupBy === 'due_date') {
    config.groupBy = groupBy
  } else if (allowListOnly && (groupBy === 'none' || groupBy === 'active')) {
    config.groupBy = groupBy
  }
  if (['manual', 'priority', 'due_date', 'title', 'created'].includes(raw.sortBy as string))
    config.sortBy = raw.sortBy as ViewConfig['sortBy']
  if (typeof raw.showEmptyColumns === 'boolean') config.showEmptyColumns = raw.showEmptyColumns
  if (raw.completedFilter === 'none' || raw.completedFilter === 'all')
    config.completedFilter = raw.completedFilter
  else if (raw.completedFilter === 'day' || raw.completedFilter === 'week')
    config.completedFilter = 'all'
  else if ('showDone' in raw) config.completedFilter = raw.showDone ? 'all' : 'none'
  if (typeof raw.showArchived === 'boolean') config.showArchived = raw.showArchived
  if (typeof raw.showSubTasks === 'boolean') config.showSubTasks = raw.showSubTasks
  if (typeof raw.showBlockedColumn === 'boolean') config.showBlockedColumn = raw.showBlockedColumn
  if (typeof raw.blockedColumnAfter === 'string' || raw.blockedColumnAfter === null)
    config.blockedColumnAfter = raw.blockedColumnAfter as string | null
  if (typeof raw.showSnoozedColumn === 'boolean') config.showSnoozedColumn = raw.showSnoozedColumn
  if (typeof raw.snoozedColumnAfter === 'string' || raw.snoozedColumnAfter === null)
    config.snoozedColumnAfter = raw.snoozedColumnAfter as string | null
  if (typeof raw.showTriage === 'boolean') config.showTriage = raw.showTriage
  return config
}

/** Migrate old persisted state and fill missing fields with defaults */
export function migrateFilterState(raw: Record<string, unknown>): FilterState {
  const state = { ...defaultFilterState }

  if (raw.viewMode === 'board' || raw.viewMode === 'list') state.viewMode = raw.viewMode

  if (raw.board && typeof raw.board === 'object') {
    state.board = migrateViewConfig(raw.board as Record<string, unknown>, defaultBoardConfig, false)
  } else if ('groupBy' in raw) {
    const flat = raw as Record<string, unknown>
    state.board = migrateViewConfig(flat, defaultBoardConfig, false)
  }

  if (raw.list && typeof raw.list === 'object') {
    state.list = migrateViewConfig(raw.list as Record<string, unknown>, defaultListConfig, true)
  } else if ('groupBy' in raw) {
    const flat = raw as Record<string, unknown>
    state.list = migrateViewConfig(flat, defaultListConfig, true)
  }

  if (raw.groupActiveTasks === true && state.list.groupBy === 'none') state.list.groupBy = 'active'

  if (
    raw.priority === null ||
    (typeof raw.priority === 'number' && raw.priority >= 1 && raw.priority <= 5)
  )
    state.priority = raw.priority as number | null
  if (['all', 'overdue', 'today', 'week', 'later'].includes(raw.dueDateRange as string))
    state.dueDateRange = raw.dueDateRange as FilterState['dueDateRange']
  if (Array.isArray(raw.tagIds))
    state.tagIds = raw.tagIds.filter((id): id is string => typeof id === 'string')
  state.assignee = parseAssigneeFilter(raw.assignee)

  if (raw.cardProperties && typeof raw.cardProperties === 'object') {
    const cp = raw.cardProperties as Record<string, unknown>
    state.cardProperties = { ...defaultCardProperties }
    for (const key of Object.keys(
      defaultCardProperties
    ) as (keyof typeof defaultCardProperties)[]) {
      if (typeof cp[key] === 'boolean') state.cardProperties[key] = cp[key] as boolean
    }
  }

  return state
}
