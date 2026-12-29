/**
 * Spaces (docs/plans/spaces-and-views.md, phase 3): named setups of the tree sidebar.
 * Only the sidebar's header and footer are fixed; between them a space shows its
 * ordered list of BLOCKS:
 *
 * - **Tasks**: any list of tasks. What it shows (all / needs me / running / pinned /
 *   open tabs), filters (status, priority, tag, project), grouping, order, a limit,
 *   and what each row shows. The "Needs you" strip and the agent / status / recent
 *   lists of the old lenses are all Tasks blocks.
 * - **Projects**: the project tree: its look, which tasks it shows (conditions, as a
 *   Tasks block's) and how each row looks.
 * - **Views**: the user's views (`views.ts`).
 * - **Heading** and **Divider**.
 *
 * Every block also has a title, can be collapsible, and can hide itself when empty.
 * Spaces replace lenses: `loadSpaces` reads saved spaces, or turns the lenses and live
 * `tree*` settings of an older release into spaces (`legacy-lenses.ts`).
 *
 * Saved in the `viewState` slice (`useTabStore`), next to the views. Block configs hold
 * project and tag ids; content erasure scrubs erased project ids out of `viewState`
 * (removes them from arrays), so a Tasks or Projects block's project pick is an explicit
 * list that an erasure can only narrow, never widen into "all projects".
 *
 * Pure functions only; the tab store wires them to state.
 */
import {
  DEFAULT_TREE_DISPLAY,
  parseTreeDisplay,
  pickProjectsDisplay,
  type ProjectsDisplay,
  type TreeDisplay,
  type TreeOrderDir
} from './tree-display'
import {
  hasLegacyLensState,
  liveSpec,
  migrateLenses,
  parseLiveLensFields,
  TODAY_LENS_ID,
  type Lens,
  type LensIcon,
  type LensSpec
} from './legacy-lenses'
import { parseProjectFolders, type ProjectFolder } from './project-folders'
import {
  DEFAULT_SLAY_MODE_SETTINGS,
  parseSlayModeConditions,
  parseSlayModeSorts,
  type SlayModeSettings
} from './slay-mode'
import {
  condition,
  isConditionGroup,
  legacyTasksFilter,
  legacyTreeFilter,
  parseConditions,
  TASKS_ORDER_BYS,
  TASKS_SUBTASKS,
  usesAgentState,
  type ConditionGroup,
  type TasksOrderBy,
  type TasksSubtasks
} from './task-conditions'

// ── Types ───────────────────────────────────────────────────────────────────────

/** Icon key, mapped to an icon by the sidebar. */
export const SPACE_ICONS = [
  'sun',
  'tree',
  'sparkles',
  'status',
  'clock',
  'rows',
  'grid',
  'bot',
  'target',
  'list',
  'inbox',
  'star',
  'layers'
] as const
export type SpaceIcon = (typeof SPACE_ICONS)[number]

export const SPACE_BLOCK_TYPES = [
  'tasks',
  'projects',
  'views',
  'reviews',
  'triage',
  'heading',
  'divider'
] as const
export type SpaceBlockType = (typeof SPACE_BLOCK_TYPES)[number]

/** How the project tree draws a project: tinted cards, plain, compact. */
export const PROJECTS_LOOKS = ['cards', 'flat', 'dense'] as const
export type ProjectsLook = (typeof PROJECTS_LOOKS)[number]

export interface ProjectsBlockConfig {
  look: ProjectsLook
  /**
   * Active (an open tab or a live agent) and starred projects, every project, or only
   * these project ids (drawn in the sidebar's own project order).
   */
  projects: 'active' | 'all' | string[]
  /** Which tasks the tree shows (`task-conditions.ts`); none = every task. Archived never. */
  conditions: ConditionGroup
  /**
   * Which sub-tasks: none (top-level tasks only), those meeting the conditions, or every
   * (undone) one of a task that does. A shown task's parents show with it.
   */
  subtasks: TasksSubtasks
  display: ProjectsDisplay
  /** This block's project folders and its top-level order (`project-folders.ts`). */
  folders: ProjectFolder[]
  order: string[]
}

/**
 * Where tasks that arrive in a manually ordered list or section go: above the manual
 * order (newest first), below it (newest last), or in their manual place. Arriving:
 * entering the list or a section of it (an agent starts → Running; its agent stops →
 * Needs you). Needs you places by when the task started waiting on you.
 */
export const TASKS_ARRIVALS = ['top', 'bottom', 'in-place'] as const
export type TasksArrivals = (typeof TASKS_ARRIVALS)[number]

/** `recent`: by the day of the last interaction (Today, Yesterday, This week, …). */
export const TASKS_GROUPS = ['none', 'status', 'agent', 'project', 'priority', 'recent'] as const
export type TasksGroupBy = (typeof TASKS_GROUPS)[number]

/**
 * The tree display settings a Tasks block uses: what each row shows and which tasks get
 * a group of their own. Which tasks it lists are its conditions (`TasksBlockConfig`).
 */
export const TASK_LIST_DISPLAY_KEYS = [
  'treeShowStatus',
  'treeShowPriority',
  'treeShowWorktree',
  'treeShowComputer',
  'treeShowTags',
  'treeShowBlockedBadge',
  'treeCrossOutDone',
  'treeGroupTemporary',
  'treeGroupPinned',
  'treeGroupBlocked',
  'treeGroupSnoozed',
  'treeShowEmptyGroups'
] as const satisfies ReadonlyArray<keyof TreeDisplay>
export type TaskListDisplay = Pick<TreeDisplay, (typeof TASK_LIST_DISPLAY_KEYS)[number]>

/**
 * The display flags that split pinned, blocked, snoozed and temporary tasks into groups
 * of their own, above (pinned, blocked) or below (snoozed, temporary) the block's
 * grouping, whatever it is.
 */
export const SEPARATE_GROUP_FLAGS = [
  'treeGroupPinned',
  'treeGroupBlocked',
  'treeGroupSnoozed',
  'treeGroupTemporary'
] as const satisfies ReadonlyArray<keyof TaskListDisplay>

const SEPARATE_GROUPS_OFF = {
  treeGroupPinned: false,
  treeGroupBlocked: false,
  treeGroupSnoozed: false,
  treeGroupTemporary: false
} as const satisfies Partial<TaskListDisplay>

/**
 * The order of a Tasks block's groups, per grouping (absent = the grouping's own order):
 * section keys, the split-off groups' (`__pinned__`, `__blocked__`, `__snoozed__`, `__temporary__`)
 * among them. Groups it doesn't name keep their natural place (see `orderSections`).
 */
export type TasksGroupOrder = Partial<Record<TasksGroupBy, string[]>>

export interface TasksBlockConfig {
  /** Which tasks it lists (`task-conditions.ts`); none = every task. Archived never. */
  conditions: ConditionGroup
  /** Which sub-tasks: none, those meeting the conditions, or every (undone) one of a listed task. */
  subtasks: TasksSubtasks
  groupBy: TasksGroupBy
  /** `manual`: the project tree's order, arrivals placed by `arrivals`. */
  sort: TasksOrderBy
  sortDir: TreeOrderDir
  /** With the manual order: where arriving tasks go (see `TASKS_ARRIVALS`). */
  arrivals: TasksArrivals
  /** At most this many rows; 0 = no limit. */
  limit: number
  /** The agent's latest note under each row's title. */
  statusLine: boolean
  /** Each row's time ("4m"): waiting on you, in its agent's state, else its last activity. */
  time: boolean
  /**
   * Sub-tasks under their parent (the tree's hierarchy) when both are listed in the same
   * section; under the nearest listed ancestor when the parent itself isn't. Off: flat.
   */
  nestSubtasks: boolean
  groupOrder: TasksGroupOrder
  display: TaskListDisplay
}

/** How a Views block draws its views: rows, cards with a summary line, or chips. */
export const VIEWS_STYLES = ['list', 'cards', 'chips', 'tabs'] as const
export type ViewsStyle = (typeof VIEWS_STYLES)[number]

export interface ViewsBlockConfig {
  /** Only these views, in the views' own order; null = every view. */
  viewIds: string[] | null
  style: ViewsStyle
  /** Each view's sidebar badge (its own `badge` setting says what it counts). */
  counts: boolean
  /** Framed in a card (title row and views), next to the project cards. */
  card: boolean
}

/** How a Reviews block draws: a list of PRs, or one row with a count (like a view's). */
export const REVIEWS_STYLES = ['list', 'row'] as const
export type ReviewsStyle = (typeof REVIEWS_STYLES)[number]

/**
 * Which PRs a Reviews block counts: those that need me (review requests and PRs
 * returned to me), or every section of my pull requests.
 */
export const REVIEWS_SHOWS = ['needs', 'all'] as const
export type ReviewsShow = (typeof REVIEWS_SHOWS)[number]

/** Review-inbox plan, phase 3: my pull requests across GitHub, in the sidebar. */
export interface ReviewsBlockConfig {
  style: ReviewsStyle
  show: ReviewsShow
  /** Only PRs of these project ids; null = every PR (those of no project too). */
  projectIds: string[] | null
  /** The list style lists at most this many rows, then "N more". */
  limit: number
}

/** How a Triage block draws: a list of new tasks, or one row with a count (like a view's). */
export const TRIAGE_STYLES = ['list', 'row'] as const
export type TriageStyle = (typeof TRIAGE_STYLES)[number]

/** New tasks in triage, across projects, in the sidebar (the Triage view's, in short). */
export interface TriageBlockConfig {
  style: TriageStyle
  /** Only tasks of these project ids; null = every project. */
  projectIds: string[] | null
  /** The list style lists at most this many rows, then "N more". */
  limit: number
}

export interface HeadingBlockConfig {
  text: string
}

export type DividerBlockConfig = Record<string, never>

interface BlockCommon {
  id: string
  /** The title row's text; null = the block's own title (`blockTitle`). */
  title: string | null
  showTitle: boolean
  /** The title row folds the block (`collapsed`, saved). */
  collapsible: boolean
  collapsed: boolean
  /** Nothing to show → the block is left out (else it says so). */
  hideWhenEmpty: boolean
}

export type TasksBlock = BlockCommon & { type: 'tasks'; config: TasksBlockConfig }
export type ProjectsBlock = BlockCommon & { type: 'projects'; config: ProjectsBlockConfig }
export type ViewsBlock = BlockCommon & { type: 'views'; config: ViewsBlockConfig }
export type ReviewsBlock = BlockCommon & { type: 'reviews'; config: ReviewsBlockConfig }
export type TriageBlock = BlockCommon & { type: 'triage'; config: TriageBlockConfig }
export type HeadingBlock = BlockCommon & { type: 'heading'; config: HeadingBlockConfig }
export type DividerBlock = BlockCommon & { type: 'divider'; config: DividerBlockConfig }
export type SpaceBlock =
  | TasksBlock
  | ProjectsBlock
  | ViewsBlock
  | ReviewsBlock
  | TriageBlock
  | HeadingBlock
  | DividerBlock

export type BlockOfType<T extends SpaceBlockType> = Extract<SpaceBlock, { type: T }>

/**
 * A change to one block: its common fields, and part of its config (a Projects or
 * Tasks block's `display` merges one level deeper).
 */
export type BlockPatch = Partial<Omit<BlockCommon, 'id'>> & {
  config?: Record<string, unknown>
}

export type BuiltinSpaceId = 'today' | 'projects' | 'views' | 'agents' | 'planning'

/**
 * What Slay Mode takes in a space, and in what order. `custom` off: the tasks its sidebar
 * blocks list, in their order; the conditions and sorts are then only kept, for when it is
 * turned on again.
 */
export interface SpaceSlayMode extends Pick<SlayModeSettings, 'conditions' | 'sorts'> {
  custom: boolean
}

export interface Space {
  id: string
  name: string
  icon: SpaceIcon
  /** Which built-in this is (it can be reset to how it ships). */
  builtin: BuiltinSpaceId | null
  /** Left out of the switcher and the ⌃1–9 order. */
  hidden: boolean
  /**
   * A separator in the switcher between this space and the next visible one (absent =
   * none). Kept while hidden: it then shows in the gap the space falls in.
   */
  separatorAfter?: boolean
  /** Its own Slay Mode rules (`slay-mode-space.ts`); absent: same as the sidebar. */
  slayMode?: SpaceSlayMode
  blocks: SpaceBlock[]
}

/** Where the sidebar switches spaces: a segmented control at the top or bottom, or a footer menu. */
export const SPACE_SWITCHERS = ['top', 'bottom', 'footer'] as const
export type SpaceSwitcher = (typeof SPACE_SWITCHERS)[number]

export interface SpacesState {
  spaces: Space[]
  activeSpaceId: string
  spaceSwitcher: SpaceSwitcher
}

export const TODAY_SPACE_ID = 'today'

/**
 * The sidebar while spaces are off (experimental, off until turned on in Settings ›
 * Spaces): the project tree as it was before spaces, one Projects block whose settings
 * the footer's View settings edit. Kept apart from the spaces, which stay as they are
 * for when spaces are turned on again.
 */
export const CLASSIC_SPACE_ID = 'classic'
const CLASSIC_BLOCK_ID = 'classic:projects'

// ── Blocks ──────────────────────────────────────────────────────────────────────

function randomId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `${prefix}-${rand}`
}

export const newSpaceId = (): string => randomId('space')
export const newBlockId = (): string => randomId('block')

export function pickTaskListDisplay(source: TaskListDisplay): TaskListDisplay {
  const out = {} as Record<string, unknown>
  for (const key of TASK_LIST_DISPLAY_KEYS) out[key] = source[key]
  return out as TaskListDisplay
}

export function defaultTasksConfig(): TasksBlockConfig {
  return {
    // A new list starts with what isn't done.
    conditions: { op: 'and', items: [condition('done', 'not')] },
    subtasks: 'matching',
    groupBy: 'none',
    sort: 'manual',
    sortDir: 'asc',
    arrivals: 'top',
    limit: 0,
    statusLine: false,
    time: true,
    nestSubtasks: false,
    groupOrder: {},
    // A list splits nothing off until asked to (the tree's defaults split pinned and temporary).
    display: { ...pickTaskListDisplay(DEFAULT_TREE_DISPLAY), ...SEPARATE_GROUPS_OFF }
  }
}

export function defaultProjectsConfig(): ProjectsBlockConfig {
  return {
    look: 'cards',
    projects: 'active',
    ...legacyTreeFilter(DEFAULT_TREE_DISPLAY),
    display: pickProjectsDisplay(DEFAULT_TREE_DISPLAY),
    folders: [],
    order: []
  }
}

const DEFAULT_CONFIG: { [T in SpaceBlockType]: () => BlockOfType<T>['config'] } = {
  tasks: defaultTasksConfig,
  projects: defaultProjectsConfig,
  views: () => ({ viewIds: null, style: 'list', counts: true, card: true }),
  reviews: () => ({ style: 'list', show: 'needs', projectIds: null, limit: 5 }),
  triage: () => ({ style: 'list', projectIds: null, limit: 5 }),
  heading: () => ({ text: 'Section' }),
  divider: () => ({})
}

type BlockInit<T extends SpaceBlockType> = Partial<Omit<BlockCommon, 'id'>> & {
  id?: string
  config?: Partial<BlockOfType<T>['config']>
}

/**
 * A block of `type` with its defaults: Projects, Heading and Divider have no title row;
 * everything is collapsible, and all but Views hide when empty.
 */
export function newBlock<T extends SpaceBlockType>(
  type: T,
  init: BlockInit<T> = {}
): BlockOfType<T> {
  const { id, config, ...common } = init
  const base = DEFAULT_CONFIG[type]() as Record<string, unknown>
  const merged = mergeConfig(base, (config ?? {}) as Record<string, unknown>)
  return {
    id: id ?? newBlockId(),
    type,
    title: null,
    showTitle: type !== 'projects' && type !== 'heading' && type !== 'divider',
    collapsible: true,
    collapsed: false,
    // Views stays: its title row holds ＋ New view.
    hideWhenEmpty: type !== 'views',
    ...common,
    config: merged
  } as unknown as BlockOfType<T>
}

/** `patch` over `config`; a `display` merges into the config's own. */
function mergeConfig(
  config: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...config }
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue
    out[k] =
      k === 'display' && v && typeof v === 'object' && config.display
        ? { ...(config.display as object), ...(v as object) }
        : v
  }
  return out
}

export function patchBlock<B extends SpaceBlock>(block: B, patch: BlockPatch): B {
  const { config, ...common } = patch
  return {
    ...block,
    ...common,
    config: config
      ? mergeConfig(block.config as unknown as Record<string, unknown>, config)
      : block.config
  } as B
}

/** A copy with a new id (for duplicating). */
export function cloneBlock<B extends SpaceBlock>(block: B): B {
  return { ...structuredCloneSafe(block), id: newBlockId() }
}

function structuredCloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/**
 * A Tasks block's title from its conditions, when they name one list: pinned tasks,
 * open tabs, running agents, what needs you ("not done" aside). Else null.
 */
function conditionsTitle(conditions: ConditionGroup): string | null {
  const items = conditions.items.filter(
    (it) =>
      conditions.op === 'or' || isConditionGroup(it) || !(it.field === 'done' && it.op === 'not')
  )
  const only = items.length === 1 ? items[0] : null
  if (!only || isConditionGroup(only) || only.op !== 'is') return null
  if (only.field === 'pinned') return 'Pinned'
  if (only.field === 'open') return 'Open tabs'
  if (only.field !== 'agent') return null
  const values = [...only.values].sort().join(',')
  if (values === 'running') return 'Running agents'
  // Before the shared agent group, Needs me listed idle agents too.
  if (values === 'needs-you' || values === 'idle,needs-you') return 'Needs you'
  return null
}
const GROUP_TITLES: Record<TasksGroupBy, string> = {
  none: 'Tasks',
  status: 'By status',
  agent: 'By agent',
  project: 'By project',
  priority: 'By priority',
  recent: 'Recent'
}

/** What a block's title row says: its own title, or one from what it shows. */
export function blockTitle(block: SpaceBlock): string {
  if (block.title?.trim()) return block.title.trim()
  switch (block.type) {
    case 'tasks':
      return conditionsTitle(block.config.conditions) ?? GROUP_TITLES[block.config.groupBy]
    case 'projects':
      return 'Projects'
    case 'views':
      return 'Views'
    case 'reviews':
      return 'Reviews'
    case 'triage':
      return 'Triage'
    case 'heading':
      return block.config.text
    case 'divider':
      return 'Divider'
  }
}

export const BLOCK_NAMES: Record<SpaceBlockType, string> = {
  tasks: 'Tasks',
  projects: 'Projects',
  views: 'Views',
  reviews: 'Reviews',
  triage: 'Triage',
  heading: 'Heading',
  divider: 'Divider'
}

// ── Built-in spaces ─────────────────────────────────────────────────────────────

/**
 * A built-in Tasks block, given as releases before conditions saved it, read as any
 * saved block is (`legacyTasksFilter`): a space nobody edited reads back as it ships.
 */
function shippedTasks(
  id: string,
  legacy: Record<string, unknown>,
  title: string | null = null
): TasksBlock {
  const display = { ...DEFAULT_TREE_DISPLAY, ...SEPARATE_GROUPS_OFF }
  return newBlock('tasks', {
    id,
    title,
    config: parseTasksConfig({
      show: 'all',
      time: true,
      groupOrder: {},
      ...legacy,
      display: { ...display, ...(legacy.display as object | undefined) }
    })
  })
}

const needsBlock = (id: string, limit: number): TasksBlock =>
  shippedTasks(id, { show: 'needs', limit })

const BUILTINS: ReadonlyArray<{
  id: BuiltinSpaceId
  name: string
  icon: SpaceIcon
  blocks: () => SpaceBlock[]
}> = [
  {
    id: 'today',
    name: 'Today',
    icon: 'sun',
    blocks: () => [
      needsBlock('today:needs', 5),
      newBlock('views', { id: 'today:views' }),
      newBlock('projects', { id: 'today:projects' })
    ]
  },
  {
    id: 'projects',
    name: 'Projects',
    icon: 'tree',
    blocks: () => [newBlock('projects', { id: 'projects:projects', config: { projects: 'all' } })]
  },
  {
    id: 'views',
    name: 'Views',
    icon: 'grid',
    blocks: () => [newBlock('views', { id: 'views:views', config: { style: 'cards' } })]
  },
  {
    id: 'agents',
    name: 'Agents',
    icon: 'bot',
    blocks: () => [
      needsBlock('agents:needs', 3),
      shippedTasks('agents:running', { show: 'running', statusLine: true }),
      shippedTasks('agents:by-agent', { groupBy: 'agent' })
    ]
  },
  {
    id: 'planning',
    name: 'Planning',
    icon: 'target',
    blocks: () => [
      shippedTasks('planning:pinned', { show: 'pinned' }),
      shippedTasks(
        'planning:in-flight',
        { status: ['in_progress', 'review'], groupBy: 'project' },
        'In flight'
      ),
      newBlock('divider', { id: 'planning:divider' }),
      shippedTasks(
        'planning:up-next',
        {
          status: ['inbox', 'backlog', 'todo'],
          groupBy: 'priority',
          sort: 'priority',
          display: { treeGroupPinned: true, treeGroupTemporary: true }
        },
        'Up next'
      )
    ]
  }
]

const BUILTIN_IDS = new Set<string>(BUILTINS.map((b) => b.id))

/** A built-in's block as it ships, by its id (`views:views`), or null. */
function shippedBlock(id: string): SpaceBlock | null {
  for (const b of BUILTINS) {
    const block = b.blocks().find((x) => x.id === id)
    if (block) return block
  }
  return null
}

/** A built-in space as it ships. Its id is its built-in id. */
export function builtinSpace(id: BuiltinSpaceId): Space {
  const b = BUILTINS.find((x) => x.id === id)
  if (!b) throw new Error(`Unknown built-in space: ${id}`)
  return { id: b.id, name: b.name, icon: b.icon, builtin: b.id, hidden: false, blocks: b.blocks() }
}

/** The spaces a new user starts with: Today, Projects, Views, Agents, Planning. */
export function defaultSpaces(): Space[] {
  return BUILTINS.map((b) => builtinSpace(b.id))
}

/** A block without its id, primitive lists sorted: what "the same block" compares. */
function comparable(block: SpaceBlock): unknown {
  const sortLists = (v: unknown): unknown => {
    if (Array.isArray(v)) return [...v].map(sortLists).sort()
    if (v && typeof v === 'object')
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, x]) => [k, sortLists(x)])
      )
    return v
  }
  const { id: _id, ...rest } = block
  return sortLists(rest)
}

export function blocksEqual(a: readonly SpaceBlock[], b: readonly SpaceBlock[]): boolean {
  return JSON.stringify(a.map(comparable)) === JSON.stringify(b.map(comparable))
}

/** A built-in whose name, icon, blocks or Slay Mode rules differ from how it ships. Never true for others. */
export function isSpaceEdited(space: Space): boolean {
  if (!space.builtin) return false
  const shipped = builtinSpace(space.builtin)
  return (
    space.name !== shipped.name ||
    space.icon !== shipped.icon ||
    space.slayMode?.custom === true ||
    !blocksEqual(space.blocks, shipped.blocks)
  )
}

/**
 * A built-in back as it ships, keeping whether it is hidden. Its block ids are the
 * shipped ones unless another space already uses them (a duplicate keeps fresh ids, but
 * a hand-edited saved state may not).
 */
export function resetSpace(space: Space, others: readonly Space[] = []): Space {
  if (!space.builtin) return space
  const taken = new Set(
    others.filter((s) => s.id !== space.id).flatMap((s) => s.blocks.map((b) => b.id))
  )
  const shipped = builtinSpace(space.builtin)
  return {
    ...shipped,
    hidden: space.hidden,
    ...(space.separatorAfter && { separatorAfter: true }),
    blocks: shipped.blocks.map((b) => (taken.has(b.id) ? { ...b, id: newBlockId() } : b))
  }
}

// ── Space lists ─────────────────────────────────────────────────────────────────

/** The spaces in the switcher, in order — index i is ⌃(i+1). */
export function visibleSpaces(spaces: readonly Space[]): Space[] {
  return spaces.filter((s) => !s.hidden)
}

/**
 * The visible spaces the switcher draws a separator before: those with a separator in
 * the gap before them — on the previous visible space, or on a hidden one between the
 * two. None before the first visible space, none after the last.
 */
export function spacesWithSeparatorBefore(spaces: readonly Space[]): Set<string> {
  const before = new Set<string>()
  let seenVisible = false
  let pending = false
  for (const space of spaces) {
    if (!space.hidden) {
      if (seenVisible && pending) before.add(space.id)
      seenVisible = true
      pending = false
    }
    if (seenVisible && space.separatorAfter) pending = true
  }
  return before
}

/**
 * Where removing a separator reaches:
 * - `gap` (the switcher, which shows only visible spaces): the space and the hidden ones
 *   up to the next visible space, so a separator drawn there from a hidden space goes too;
 * - `space` (the studio, which shows every space): only the space's own.
 */
export type SeparatorScope = 'gap' | 'space'

/** Add or remove the separator after space `id`; removing reaches as far as `scope`. */
export function setSeparatorAfter(
  spaces: Space[],
  id: string,
  on: boolean,
  scope: SeparatorScope = 'gap'
): Space[] {
  const at = spaces.findIndex((s) => s.id === id)
  if (at < 0) return spaces
  if (on) return spaces.map((s, i) => (i === at ? { ...s, separatorAfter: true } : s))
  let end = at + 1
  while (scope === 'gap' && end < spaces.length && spaces[end].hidden) end++
  return spaces.map((s, i) => {
    if (i < at || i >= end || !s.separatorAfter) return s
    const { separatorAfter: _, ...rest } = s
    return rest
  })
}

/** The first Projects block of a space (the one "the tree" settings elsewhere edit). */
export function primaryProjectsBlock(space: Space | undefined): ProjectsBlock | null {
  return (space?.blocks.find((b) => b.type === 'projects') as ProjectsBlock | undefined) ?? null
}

/** A name not taken yet: "New space", "New space 2", … */
export function uniqueSpaceName(spaces: readonly Space[], base: string): string {
  const taken = new Set(spaces.map((s) => s.name))
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`
}

/** A copy of a space with fresh ids, named "<name> copy". */
export function copySpace(space: Space, spaces: readonly Space[]): Space {
  return {
    ...space,
    id: newSpaceId(),
    name: uniqueSpaceName(spaces, `${space.name} copy`),
    builtin: null,
    hidden: false,
    separatorAfter: undefined,
    blocks: space.blocks.map(cloneBlock)
  }
}

/** At least one space, at least one of them visible. */
export function ensureVisibleSpace(spaces: Space[]): Space[] {
  if (spaces.length === 0) return defaultSpaces()
  if (visibleSpaces(spaces).length > 0) return spaces
  return [{ ...spaces[0], hidden: false }, ...spaces.slice(1)]
}

/** `id` when a space has it, else the first visible space. */
export function validActiveSpaceId(id: unknown, spaces: readonly Space[]): string {
  if (typeof id === 'string' && spaces.some((s) => s.id === id)) return id
  return (visibleSpaces(spaces)[0] ?? spaces[0]).id
}

/** Move block `blockId` (from whichever space has it) into `toSpaceId` at `toIndex`. */
export function moveBlockTo(
  spaces: readonly Space[],
  blockId: string,
  toSpaceId: string,
  toIndex: number
): Space[] {
  const from = spaces.find((s) => s.blocks.some((b) => b.id === blockId))
  if (!from || !spaces.some((s) => s.id === toSpaceId)) return [...spaces]
  const block = from.blocks.find((b) => b.id === blockId) as SpaceBlock
  const fromIndex = from.blocks.indexOf(block)
  // Moving down inside one list: the target index counted the block itself.
  const index = from.id === toSpaceId && fromIndex < toIndex ? toIndex - 1 : toIndex
  return spaces.map((s) => {
    let blocks = s.blocks
    if (s.id === from.id) blocks = blocks.filter((b) => b.id !== blockId)
    if (s.id === toSpaceId) {
      blocks = [...blocks]
      blocks.splice(Math.max(0, Math.min(index, blocks.length)), 0, block)
    }
    return blocks === s.blocks ? s : { ...s, blocks }
  })
}

// ── Reading saved state ─────────────────────────────────────────────────────────

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T =>
  list.includes(v as T) ? (v as T) : fallback
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)

/**
 * A Tasks block saved before its rows' time applied to every row: on where it showed
 * then (what waits on you: the Needs you list, the manual agent grouping), unless off.
 */
const timeAsBefore = (raw: Record<string, unknown>): boolean =>
  raw.waitingTime !== false &&
  (raw.show === 'needs' || (raw.groupBy === 'agent' && (raw.sort ?? 'manual') === 'manual'))

/**
 * Releases before group orders split pinned, blocked and temporary tasks off only under
 * status and priority; under any other grouping the flags (on by the tree's defaults)
 * did nothing. A block saved then (no `groupOrder`, which is always saved since) has
 * them off under those groupings, so it looks as it did.
 */
function separateGroupsAsShown(
  display: TaskListDisplay,
  groupBy: TasksGroupBy,
  savedSinceGroupOrders: boolean
): TaskListDisplay {
  if (savedSinceGroupOrders || groupBy === 'status' || groupBy === 'priority') return display
  return { ...display, ...SEPARATE_GROUPS_OFF }
}

/**
 * Whether a Tasks block reads where each task's agent stands (`agentGroup`): to filter
 * on it, order by waiting, group by it, or show each row's time. It then needs the live
 * agent states and the open asks (a blocker puts a task in Needs you).
 */
export function tasksBlockReadsAgentGroup(config: TasksBlockConfig): boolean {
  return (
    usesAgentState(config.conditions) ||
    config.sort === 'waiting' ||
    config.groupBy === 'agent' ||
    config.time
  )
}

function parseGroupOrder(raw: unknown): TasksGroupOrder {
  if (!isRecord(raw)) return {}
  const out: TasksGroupOrder = {}
  for (const groupBy of TASKS_GROUPS) {
    if (Array.isArray(raw[groupBy])) out[groupBy] = [...new Set(strings(raw[groupBy]))]
  }
  return out
}

/**
 * A saved Tasks block's config. One saved before conditions (it has a `show`) gets the
 * conditions, sub-tasks and order that list the same tasks (`legacyTasksFilter`).
 */
function parseTasksConfig(raw: Record<string, unknown>): TasksBlockConfig {
  const d = defaultTasksConfig()
  const groupBy = oneOf(TASKS_GROUPS, raw.groupBy, d.groupBy)
  const limit = typeof raw.limit === 'number' && Number.isFinite(raw.limit) ? raw.limit : 0
  const treeDisplay = parseTreeDisplay(isRecord(raw.display) ? raw.display : null)
  const legacy = !('conditions' in raw) && 'show' in raw
  const filter = legacy
    ? legacyTasksFilter({ ...raw, display: treeDisplay })
    : 'conditions' in raw
      ? {
          conditions: parseConditions(raw.conditions),
          subtasks: oneOf(TASKS_SUBTASKS, raw.subtasks, d.subtasks),
          sort: oneOf(TASKS_ORDER_BYS, raw.sort, d.sort),
          sortDir: raw.sortDir === 'desc' ? ('desc' as const) : ('asc' as const)
        }
      : { conditions: d.conditions, subtasks: d.subtasks, sort: d.sort, sortDir: d.sortDir }
  return {
    ...filter,
    groupBy,
    arrivals: oneOf(TASKS_ARRIVALS, raw.arrivals, d.arrivals),
    limit: Math.max(0, Math.min(999, Math.round(limit))),
    statusLine: raw.statusLine === true,
    // `reason` (a chip saying why a task needs you) was dropped; a saved one is ignored.
    // A saved config always has `conditions` (before them `show`); without either nothing was saved: the default.
    time: bool(raw.time, legacy ? timeAsBefore(raw) : d.time),
    nestSubtasks: raw.nestSubtasks === true,
    groupOrder: parseGroupOrder(raw.groupOrder),
    display: separateGroupsAsShown(pickTaskListDisplay(treeDisplay), groupBy, 'groupOrder' in raw)
  }
}

/**
 * A saved Projects block's config. One saved before conditions gets the conditions and
 * sub-tasks that show the same tasks (`legacyTreeFilter`, from its display settings).
 */
function parseProjectsConfig(raw: Record<string, unknown>): ProjectsBlockConfig {
  const display = parseTreeDisplay(isRecord(raw.display) ? raw.display : null)
  return {
    look: oneOf(PROJECTS_LOOKS, raw.look, 'cards'),
    projects: Array.isArray(raw.projects)
      ? strings(raw.projects)
      : raw.projects === 'all'
        ? 'all'
        : 'active',
    ...('conditions' in raw
      ? {
          conditions: parseConditions(raw.conditions),
          subtasks: oneOf(TASKS_SUBTASKS, raw.subtasks, 'matching')
        }
      : legacyTreeFilter(display)),
    display: pickProjectsDisplay(display),
    ...parseProjectFolders(raw.folders, raw.order)
  }
}

/**
 * A Views block's config. One saved before styles existed takes the style its built-in
 * ships with (the Views space's cards), else a list.
 */
function parseViewsConfig(id: string, raw: Record<string, unknown>): ViewsBlockConfig {
  const shipped = shippedBlock(id)
  const fallback = shipped?.type === 'views' ? shipped.config.style : 'list'
  return {
    viewIds: Array.isArray(raw.viewIds) ? strings(raw.viewIds) : null,
    style: oneOf(VIEWS_STYLES, raw.style, fallback),
    counts: bool(raw.counts, true),
    card: bool(raw.card, true)
  }
}

/** The rows a Reviews block's list style may show: 1–50 (default 5). */
export const REVIEWS_LIMIT_MAX = 50

function parseReviewsConfig(raw: Record<string, unknown>): ReviewsBlockConfig {
  const limit = typeof raw.limit === 'number' && Number.isFinite(raw.limit) ? raw.limit : 5
  return {
    style: oneOf(REVIEWS_STYLES, raw.style, 'list'),
    show: oneOf(REVIEWS_SHOWS, raw.show, 'needs'),
    projectIds: Array.isArray(raw.projectIds) ? strings(raw.projectIds) : null,
    limit: Math.max(1, Math.min(REVIEWS_LIMIT_MAX, Math.round(limit)))
  }
}

function parseTriageConfig(raw: Record<string, unknown>): TriageBlockConfig {
  const limit = typeof raw.limit === 'number' && Number.isFinite(raw.limit) ? raw.limit : 5
  return {
    style: oneOf(TRIAGE_STYLES, raw.style, 'list'),
    projectIds: Array.isArray(raw.projectIds) ? strings(raw.projectIds) : null,
    limit: Math.max(1, Math.min(REVIEWS_LIMIT_MAX, Math.round(limit)))
  }
}

/** One saved block, or null when it cannot be read. */
export function parseBlock(raw: unknown): SpaceBlock | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null
  const type = raw.type as SpaceBlockType
  if (!SPACE_BLOCK_TYPES.includes(type)) return null
  const config = isRecord(raw.config) ? raw.config : {}
  const defaults = newBlock(type, { id: raw.id })
  const common = {
    id: raw.id,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : null,
    showTitle: bool(raw.showTitle, defaults.showTitle),
    collapsible: bool(raw.collapsible, defaults.collapsible),
    collapsed: raw.collapsed === true,
    hideWhenEmpty: bool(raw.hideWhenEmpty, defaults.hideWhenEmpty)
  }
  switch (type) {
    case 'tasks':
      return { ...common, type, config: parseTasksConfig(config) }
    case 'projects':
      return { ...common, type, config: parseProjectsConfig(config) }
    case 'views':
      return { ...common, type, config: parseViewsConfig(raw.id, config) }
    case 'reviews':
      return { ...common, type, config: parseReviewsConfig(config) }
    case 'triage':
      return { ...common, type, config: parseTriageConfig(config) }
    case 'heading':
      return {
        ...common,
        type,
        config: { text: typeof config.text === 'string' ? config.text : 'Section' }
      }
    case 'divider':
      return { ...common, type, config: {} }
  }
}

/** A space's saved Slay Mode rules, checked; none saved: null. */
function parseSpaceSlayMode(raw: unknown): SpaceSlayMode | null {
  if (!isRecord(raw)) return null
  return {
    custom: raw.custom === true,
    conditions: parseSlayModeConditions(raw.conditions),
    sorts: Array.isArray(raw.sorts)
      ? parseSlayModeSorts(raw.sorts)
      : DEFAULT_SLAY_MODE_SETTINGS.sorts
  }
}

/** One saved space, or null when it cannot be read. */
export function parseSpace(raw: unknown): Space | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null
  const builtin =
    typeof raw.builtin === 'string' && BUILTIN_IDS.has(raw.builtin)
      ? (raw.builtin as BuiltinSpaceId)
      : null
  const fallback = builtin ? builtinSpace(builtin) : null
  const slayMode = parseSpaceSlayMode(raw.slayMode)
  return {
    id: raw.id,
    name:
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim()
        : (fallback?.name ?? 'Space'),
    icon: oneOf(SPACE_ICONS, raw.icon, fallback?.icon ?? 'layers'),
    builtin,
    hidden: raw.hidden === true,
    ...(raw.separatorAfter === true && { separatorAfter: true }),
    ...(slayMode && { slayMode }),
    blocks: Array.isArray(raw.blocks)
      ? raw.blocks.map(parseBlock).filter((b): b is SpaceBlock => b !== null)
      : []
  }
}

/**
 * Saved spaces: malformed entries and duplicate spaces dropped, a block id used twice
 * re-issued (blocks are addressed by id across spaces), and at least one visible space.
 */
export function parseSpaces(raw: unknown): Space[] {
  if (!Array.isArray(raw)) return defaultSpaces()
  const seenSpaces = new Set<string>()
  const seenBlocks = new Set<string>()
  const spaces: Space[] = []
  for (const item of raw) {
    const space = parseSpace(item)
    if (!space || seenSpaces.has(space.id)) continue
    seenSpaces.add(space.id)
    spaces.push({
      ...space,
      blocks: space.blocks.map((b) => {
        const block = seenBlocks.has(b.id) ? { ...b, id: newBlockId() } : b
        seenBlocks.add(block.id)
        return block
      })
    })
  }
  return ensureVisibleSpace(spaces)
}

// ── Migration from lenses ───────────────────────────────────────────────────────

const LENS_ICON: Record<LensIcon, SpaceIcon> = {
  today: 'tree',
  agent: 'sparkles',
  status: 'status',
  recent: 'clock',
  accordion: 'rows',
  lens: 'layers'
}

/** The "Needs you" strip: every project's tasks waiting for you, collapsible, gone when empty. */
function needsYouStrip(id: string, spec: LensSpec): TasksBlock {
  return newBlock('tasks', {
    id,
    config: parseTasksConfig({ show: 'needs', time: true, display: spec.display })
  })
}

/**
 * The lens's cross-project list (by agent, status or recency) as a Tasks block, with
 * the same tasks: its filters, what to include, its projects and its order. An empty
 * status filter let only open tabs, pinned tasks and live agents through, which is
 * "only active" now that an empty list means any status.
 */
function lensList(id: string, spec: LensSpec): TasksBlock {
  const d = spec.display
  const noStatus = d.treeStatusFilter.length === 0
  return newBlock('tasks', {
    id,
    showTitle: false,
    hideWhenEmpty: false,
    config: parseTasksConfig({
      show: 'all',
      status: [...d.treeStatusFilter],
      priority: [...d.treePriorityFilter],
      projects: spec.projects,
      groupBy: spec.group === 'project' ? 'none' : spec.group,
      sort: d.treeOrderBy,
      sortDir: d.treeOrderDir,
      time: true,
      display: { ...d, ...(noStatus ? { treeShowOnlyActive: true } : {}) }
    })
  })
}

/**
 * One lens as a space with the same sidebar: the "Needs you" strip when it was on, the
 * project tree (look, projects, every display setting) or the cross-project list.
 * Today also gets the Views block, the sidebar section views had before blocks.
 */
export function spaceFromLens(lens: Lens): Space {
  const { spec } = lens
  const blocks: SpaceBlock[] = []
  if (spec.needsYou) blocks.push(needsYouStrip(`${lens.id}:needs`, spec))
  if (lens.id === TODAY_LENS_ID) blocks.push(newBlock('views', { id: `${lens.id}:views` }))
  if (spec.group === 'project')
    blocks.push(
      newBlock('projects', {
        id: `${lens.id}:projects`,
        config: {
          // The accordion look is gone: its cards stay, just not one-open-at-a-time.
          look: spec.look === 'accordion' ? 'cards' : spec.look,
          projects: spec.projects,
          ...legacyTreeFilter(spec.display),
          display: pickProjectsDisplay(spec.display)
        }
      })
    )
  else blocks.push(lensList(`${lens.id}:tasks`, spec))
  return {
    id: lens.id,
    name: lens.name,
    icon: LENS_ICON[lens.icon] ?? 'layers',
    builtin: lens.id === TODAY_LENS_ID ? 'today' : null,
    hidden: lens.hidden,
    blocks
  }
}

/**
 * Spaces from saved view state:
 * - saved spaces (`spaces`, `activeSpaceId`, `spaceSwitcher`) as they are;
 * - else the lenses and `tree*` settings of an older release, each lens a space. The
 *   active lens takes the live settings (what the sidebar showed, unsaved edits
 *   included), and the switcher stays a menu in the footer, where the lens button was;
 * - else (a new user) the default spaces with the switcher at the top.
 */
export function loadSpaces(saved: Record<string, unknown>): SpacesState {
  if (Array.isArray(saved.spaces)) {
    const spaces = parseSpaces(saved.spaces)
    return {
      spaces,
      activeSpaceId: validActiveSpaceId(saved.activeSpaceId, spaces),
      spaceSwitcher: oneOf(SPACE_SWITCHERS, saved.spaceSwitcher, 'top')
    }
  }
  if (hasLegacyLensState(saved)) {
    const live = parseLiveLensFields(saved)
    const { lenses, activeLensId } = migrateLenses(saved, live)
    const shown = lenses.map((l) => (l.id === activeLensId ? { ...l, spec: liveSpec(live) } : l))
    const spaces = parseSpaces(shown.map(spaceFromLens))
    return {
      spaces,
      activeSpaceId: validActiveSpaceId(activeLensId, spaces),
      spaceSwitcher: 'footer'
    }
  }
  return { spaces: defaultSpaces(), activeSpaceId: TODAY_SPACE_ID, spaceSwitcher: 'top' }
}

// ── Spaces off ──────────────────────────────────────────────────────────────────

/** The sidebar while spaces are off, its tree drawn with `config`. */
export function classicSpace(config: ProjectsBlockConfig = defaultProjectsConfig()): Space {
  return {
    id: CLASSIC_SPACE_ID,
    name: 'Projects',
    icon: 'tree',
    builtin: null,
    hidden: false,
    blocks: [newBlock('projects', { id: CLASSIC_BLOCK_ID, config })]
  }
}

/**
 * The tree's settings while spaces are off, from saved view state:
 * - saved ones (`classicTree`) as they are;
 * - else the `tree*` settings of a release before spaces: the tree as the user had it;
 * - else the Today space's tree (a build with spaces and no switch: what it showed);
 * - else the defaults.
 */
export function loadClassicSpace(saved: Record<string, unknown>, spaces: readonly Space[]): Space {
  if (isRecord(saved.classicTree)) return classicSpace(parseProjectsConfig(saved.classicTree))
  if (!Array.isArray(saved.spaces) && hasLegacyLensState(saved)) {
    const spec = liveSpec(parseLiveLensFields(saved))
    return classicSpace({
      ...defaultProjectsConfig(),
      projects: spec.projects,
      ...legacyTreeFilter(spec.display),
      display: pickProjectsDisplay(spec.display)
    })
  }
  const today = primaryProjectsBlock(spaces.find((x) => x.id === TODAY_SPACE_ID))
  return classicSpace(today ? { ...today.config } : defaultProjectsConfig())
}

/** The space the sidebar shows: the active one, or with spaces off the plain tree. */
export function shownSpace(state: {
  spacesEnabled: boolean
  spaces: readonly Space[]
  activeSpaceId: string
  classicSpace: Space
}): Space {
  if (!state.spacesEnabled) return state.classicSpace
  return state.spaces.find((x) => x.id === state.activeSpaceId) ?? state.spaces[0]
}

/**
 * The space Slay Mode takes its tasks from: the one the sidebar shows (its blocks', or by
 * its own Slay Mode rules, `ownSlayModeRules`). Null while none shows (spaces off, or the
 * Tabs layout): Slay Mode's own conditions pick then.
 */
export function slayModeSpace(
  state: Parameters<typeof shownSpace>[0] & { sidebarView: string }
): Space | null {
  return state.spacesEnabled && state.sidebarView === 'tree' ? shownSpace(state) : null
}
