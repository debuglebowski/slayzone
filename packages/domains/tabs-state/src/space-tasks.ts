import { getColumnById, getStatusByCategory } from '@slayzone/projects-contracts'
import { triageTasks, type Task } from '@slayzone/task-contracts'
import { projectsInOrder } from './project-folders'
import { treeChildrenByParent, treeRootGroups, treeTasksByProject } from './project-tree'
import { placeSectionArrivals, type SectionArrivals } from './section-arrivals'
import type { ProjectsBlock, Space, SpaceBlock, TasksBlock } from './spaces'
import { pickedValues } from './task-conditions'
import { nestSections, sectionsForBlock, tasksForBlock, type SectionInput } from './task-lists'
import { selectTasks, visibleTreeTaskIds, type ConditionInput } from './task-selection'

/** What a space's blocks read to list their tasks. */
export interface SpaceTasksInput extends ConditionInput {
  tasks: readonly Task[]
}

/** What puts a space's tasks in the order its blocks show them, besides {@link SpaceTasksInput}. */
export interface SpaceOrderInput extends SpaceTasksInput {
  /** In sidebar order. */
  projects: SectionInput['projects']
  /** Open task tabs, in tab-bar order. */
  openTabTaskIds: readonly string[]
  /** Blocked tasks (the blocks' Blocked groups); absent: only the flag set by hand. */
  blockedIds?: ReadonlySet<string>
  /** When tasks arrived in each Tasks block's sections, by block id (`taskSectionArrivals`). */
  arrivals?: Readonly<Record<string, SectionArrivals>>
}

/**
 * The ids of every task a space holds: the ones its Tasks, Projects and Triage blocks list,
 * by the blocks' own rules (`selectTasks`, `visibleTreeTaskIds`, `triageTasks`). A block's
 * limit only shortens its list, and a folded one still holds its tasks. Null: no block of
 * the space lists tasks (only views, reviews, …), so it says nothing of them.
 *
 * `needsYou`: judged as each task would stand once it needs you — started (in triage, the
 * backlog or Todo: as In progress), its agent stopped, its snooze lapsed, what blocks it
 * cleared. For tasks on their way there: a space that lists what is In progress (the
 * default tree) holds the Todo and new tasks that would join it.
 */
export function spaceTaskIds(
  space: Pick<Space, 'blocks'>,
  input: SpaceTasksInput,
  { needsYou = false }: { needsYou?: boolean } = {}
): Set<string> | null {
  const judged: SpaceTasksInput = needsYou
    ? {
        ...input,
        agentGroup: 'needs-you',
        tasks: input.tasks.map((t) => {
          const status = startedStatus(t, input)
          return status !== t.status || t.snoozed_until || t.is_blocked
            ? { ...t, status, snoozed_until: null, is_blocked: false }
            : t
        })
      }
    : input
  const lists = space.blocks.flatMap((block) => blockTasks(block, judged) ?? [])
  return space.blocks.some(listsTasks) ? new Set(lists.map((t) => t.id)) : null
}

/**
 * The tasks a space holds ({@link spaceTaskIds}), as the sidebar shows them from top to
 * bottom: block after block, each in its own order, groups and nesting. A task in two
 * blocks has its first place. What a block folds away or its limit cuts keeps its place too.
 */
export function spaceTaskOrder(
  space: Pick<Space, 'blocks'>,
  input: SpaceOrderInput
): string[] | null {
  if (!space.blocks.some(listsTasks)) return null
  const out = new Set<string>()
  for (const block of space.blocks) {
    const held = blockTasks(block, input)
    if (!held) continue
    const heldIds = new Set(held.map((t) => t.id))
    for (const t of blockOrder(block, held, heldIds, input)) if (heldIds.has(t.id)) out.add(t.id)
    // Rows the block has no place for (a parent cycle, a project gone from the list).
    for (const t of held) out.add(t.id)
  }
  return [...out]
}

type TaskBlock = Extract<SpaceBlock, { type: 'tasks' | 'projects' | 'triage' }>

function listsTasks(block: SpaceBlock): block is TaskBlock {
  return block.type === 'tasks' || block.type === 'projects' || block.type === 'triage'
}

/** The tasks a block lists, its limit aside (a Triage block's in its order); null: it lists none. */
function blockTasks(block: SpaceBlock, input: SpaceTasksInput): Task[] | null {
  switch (block.type) {
    case 'tasks': {
      const { conditions, subtasks } = block.config
      const ids = selectTasks(input.tasks, conditions, subtasks, input)
      return input.tasks.filter((t) => ids.has(t.id))
    }
    case 'projects': {
      const { projects, conditions, subtasks } = block.config
      const ids = visibleTreeTaskIds({ ...input, conditions, subtasks })
      const picked =
        projects === 'all'
          ? null
          : projects === 'active'
            ? input.activeProjectIds
            : new Set(projects)
      return input.tasks.filter((t) => ids.has(t.id) && (!picked || picked.has(t.project_id)))
    }
    case 'triage':
      return triageTasks(
        input.tasks,
        input.columnsByProjectId ?? new Map(),
        input.now ?? new Date(),
        block.config.projectIds ?? []
      )
    default:
      return null
  }
}

/** `held` (what the block lists) as it draws them, top to bottom. */
function blockOrder(
  block: SpaceBlock,
  held: Task[],
  heldIds: ReadonlySet<string>,
  input: SpaceOrderInput
): Task[] {
  switch (block.type) {
    case 'tasks':
      return tasksBlockOrder(block, input)
    case 'projects':
      return projectsBlockOrder(block, held, heldIds, input)
    default:
      return held
  }
}

function tasksBlockOrder({ id, config }: TasksBlock, input: SpaceOrderInput): Task[] {
  const listed = tasksForBlock({ ...config, limit: 0 }, input)
  const sections = sectionsForBlock(listed, config, { ...input, now: input.now ?? new Date() })
  const placed =
    config.sort === 'manual' && config.groupBy !== 'recent'
      ? placeSectionArrivals(sections, input.arrivals?.[id], config.arrivals)
      : sections
  if (!config.nestSubtasks) return placed.flatMap((s) => s.tasks)
  const nested = nestSections(placed, new Map(input.tasks.map((t) => [t.id, t])))
  return nested.sections.flatMap((s) => withChildren(s.roots ?? s.tasks, nested.childrenByParent))
}

function projectsBlockOrder(
  { config }: ProjectsBlock,
  held: readonly Task[],
  heldIds: ReadonlySet<string>,
  input: SpaceOrderInput
): Task[] {
  const nested = config.subtasks !== 'none'
  const byProject = treeTasksByProject(held, heldIds, config.display)
  const children = nested ? treeChildrenByParent(byProject, heldIds) : new Map<string, Task[]>()
  const groups = treeRootGroups(byProject, heldIds, {
    display: config.display,
    nested,
    statusFilter: new Set(pickedValues(config.conditions, 'status') ?? []),
    pinnedIds: input.pinnedIds,
    blockedIds: input.blockedIds,
    columnsByProjectId: input.columnsByProjectId,
    now: input.now
  })
  return projectsInOrder(
    config,
    input.projects.map((p) => p.id)
  ).flatMap((projectId) =>
    (groups.get(projectId) ?? []).flatMap((g) => withChildren(g.tasks, children))
  )
}

/** Each root, then what nests under it, depth first. */
function withChildren(
  roots: readonly Task[],
  childrenByParent: ReadonlyMap<string, readonly Task[]>
): Task[] {
  return roots.flatMap((t) => [
    t,
    ...withChildren(childrenByParent.get(t.id) ?? [], childrenByParent)
  ])
}

/** The task's status once started: its project's first started column for one not there yet. */
function startedStatus(task: Task, input: SpaceTasksInput): Task['status'] {
  const columns = input.columnsByProjectId?.get(task.project_id)
  const kind = getColumnById(task.status, columns)?.category
  if (kind !== 'triage' && kind !== 'backlog' && kind !== 'unstarted') return task.status
  return getStatusByCategory('started', columns) ?? task.status
}

/** Projects with an open task tab or a live agent, or starred (the tree's "active"). */
export function activeProjectIds(
  tasks: readonly Pick<Task, 'id' | 'project_id'>[],
  projects: readonly { id: string; starred?: boolean }[],
  openTabTaskIds: Iterable<string>,
  sessionTaskIds: Iterable<string>
): Set<string> {
  const live = new Set([...openTabTaskIds, ...sessionTaskIds])
  const out = new Set<string>()
  for (const t of tasks) if (live.has(t.id)) out.add(t.project_id)
  for (const p of projects) if (p.starred) out.add(p.id)
  return out
}
