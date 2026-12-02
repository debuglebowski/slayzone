/**
 * What a view's Tasks panel shows (docs/plans/spaces-and-views.md, phase 2): the Home
 * board's Filter and Display, plus what a board across projects adds — a Map display,
 * grouping by project or by orchestrator, a project filter and the card properties
 * agents' reports feed (Project, Asks, Latest note, Progress, Orchestrator). Saved per
 * panel instance (its `settings.board`), never in the Home board's per-project filter.
 *
 * DOM-free: parsing a stored state and deriving the Home filter the board components
 * read are plain functions.
 */
import {
  type AssigneeFilter,
  type CardProperties,
  type DueDateRange,
  type FilterState,
  type GroupKey,
  type ViewConfig,
  defaultBoardConfig,
  defaultCardProperties,
  defaultListConfig,
  migrateViewConfig,
  parseAssigneeFilter
} from '../FilterState'

export type BoardMode = 'list' | 'board' | 'map'
export const BOARD_MODES: readonly BoardMode[] = ['list', 'board', 'map']

/** Home's groupings, plus the two only a board across tasks of many projects offers. */
export type BoardGroupKey = GroupKey | 'project' | 'orchestrator'

/** One display mode's settings: Home's, with the wider grouping. */
export interface BoardModeConfig extends Omit<ViewConfig, 'groupBy'> {
  groupBy: BoardGroupKey
}

/** The card properties agents' reports and the board across projects add. */
export interface ExtraCardProperties {
  project: boolean
  asks: boolean
  note: boolean
  progress: boolean
  orchestrator: boolean
}
export type BoardCardProperties = CardProperties & ExtraCardProperties

export interface ViewBoardState {
  viewMode: BoardMode
  list: BoardModeConfig
  board: BoardModeConfig
  map: BoardModeConfig
  priority: number | null
  dueDateRange: DueDateRange
  tagIds: string[]
  assignee: AssigneeFilter
  /** Only these projects' tasks; empty: every project the view shows. */
  projectIds: string[]
  cardProperties: BoardCardProperties
}

/** The groupings each mode offers (Project only when the board spans projects). */
export const GROUPS_BY_MODE: { readonly [M in BoardMode]: readonly BoardGroupKey[] } = {
  board: ['status', 'priority', 'due_date', 'project', 'orchestrator'],
  list: ['none', 'active', 'status', 'priority', 'due_date', 'project', 'orchestrator'],
  map: ['orchestrator', 'none', 'active', 'status', 'priority', 'due_date', 'project']
}

export const defaultExtraCardProperties: ExtraCardProperties = {
  project: true,
  asks: true,
  note: true,
  progress: true,
  orchestrator: true
}

export const defaultViewBoardState: ViewBoardState = {
  viewMode: 'board',
  board: { ...defaultBoardConfig },
  list: { ...defaultListConfig },
  map: { ...defaultBoardConfig, groupBy: 'orchestrator' },
  priority: null,
  dueDateRange: 'all',
  tagIds: [],
  assignee: 'all',
  projectIds: [],
  cardProperties: { ...defaultCardProperties, ...defaultExtraCardProperties }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []

function parseModeConfig(raw: unknown, mode: BoardMode): BoardModeConfig {
  const defaults = defaultViewBoardState[mode]
  if (!isRecord(raw)) return { ...defaults }
  const { groupBy: _ignored, ...rest } = migrateViewConfig(raw, defaults as ViewConfig, true)
  const groupBy = (GROUPS_BY_MODE[mode] as readonly unknown[]).includes(raw.groupBy)
    ? (raw.groupBy as BoardGroupKey)
    : defaults.groupBy
  return { ...rest, groupBy }
}

/** A stored panel state, checked; anything unreadable falls back to the defaults. */
export function parseViewBoardState(raw: unknown): ViewBoardState {
  if (!isRecord(raw)) return structuredClone(defaultViewBoardState)
  const cp = isRecord(raw.cardProperties) ? raw.cardProperties : {}
  const cardProperties = { ...defaultViewBoardState.cardProperties }
  for (const key of Object.keys(cardProperties) as (keyof BoardCardProperties)[])
    if (typeof cp[key] === 'boolean') cardProperties[key] = cp[key] as boolean
  return {
    viewMode: (BOARD_MODES as readonly unknown[]).includes(raw.viewMode)
      ? (raw.viewMode as BoardMode)
      : defaultViewBoardState.viewMode,
    board: parseModeConfig(raw.board, 'board'),
    list: parseModeConfig(raw.list, 'list'),
    map: parseModeConfig(raw.map, 'map'),
    priority:
      typeof raw.priority === 'number' && raw.priority >= 1 && raw.priority <= 5
        ? raw.priority
        : null,
    dueDateRange: (['all', 'overdue', 'today', 'week', 'later'] as const).includes(
      raw.dueDateRange as DueDateRange
    )
      ? (raw.dueDateRange as DueDateRange)
      : 'all',
    tagIds: strings(raw.tagIds),
    assignee: parseAssigneeFilter(raw.assignee),
    projectIds: strings(raw.projectIds),
    cardProperties
  }
}

/** The shown mode's settings. */
export function modeConfig(s: ViewBoardState): BoardModeConfig {
  return s[s.viewMode]
}

/** A grouping the board computes itself (the Home board knows nothing of it). */
export const isOwnGrouping = (g: BoardGroupKey): g is 'project' | 'orchestrator' =>
  g === 'project' || g === 'orchestrator'

/**
 * The Home board's filter for what this state shows: what `applyFilters` and the board
 * components read. Grouping by orchestrator shows sub-tasks too (control, not
 * hierarchy, places them); a grouping of the board's own is `none` to Home.
 */
export function homeFilterOf(s: ViewBoardState): FilterState {
  const vc = modeConfig(s)
  const config: ViewConfig = {
    ...vc,
    groupBy: isOwnGrouping(vc.groupBy) ? 'none' : vc.groupBy,
    showSubTasks: vc.groupBy === 'orchestrator' || vc.showSubTasks
  }
  const mode = s.viewMode === 'list' ? 'list' : 'board'
  const {
    project: _p,
    asks: _a,
    note: _n,
    progress: _g,
    orchestrator: _o,
    ...cardProperties
  } = s.cardProperties
  return {
    viewMode: mode,
    board: mode === 'board' ? config : { ...defaultBoardConfig },
    list: mode === 'list' ? config : { ...defaultListConfig },
    priority: s.priority,
    dueDateRange: s.dueDateRange,
    tagIds: s.tagIds,
    assignee: s.assignee,
    cardProperties
  }
}
