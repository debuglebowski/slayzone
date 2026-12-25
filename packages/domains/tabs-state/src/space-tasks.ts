import { getColumnById, getStatusByCategory } from '@slayzone/projects-contracts'
import { triageTasks, type Task } from '@slayzone/task-contracts'
import type { Space } from './spaces'
import { selectTasks, visibleTreeTaskIds, type ConditionInput } from './task-selection'

/** What a space's blocks read to list their tasks. */
export interface SpaceTasksInput extends ConditionInput {
  tasks: readonly Task[]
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
  const out = new Set<string>()
  let lists = false
  for (const block of space.blocks) {
    switch (block.type) {
      case 'tasks': {
        lists = true
        const { conditions, subtasks } = block.config
        for (const id of selectTasks(judged.tasks, conditions, subtasks, judged)) out.add(id)
        break
      }
      case 'projects': {
        lists = true
        const { projects, conditions, subtasks } = block.config
        const shown = visibleTreeTaskIds({ ...judged, conditions, subtasks })
        const picked =
          projects === 'all'
            ? null
            : projects === 'active'
              ? input.activeProjectIds
              : new Set(projects)
        for (const t of judged.tasks)
          if (shown.has(t.id) && (!picked || picked.has(t.project_id))) out.add(t.id)
        break
      }
      case 'triage': {
        lists = true
        const { projectIds } = block.config
        for (const t of triageTasks(
          judged.tasks,
          input.columnsByProjectId ?? new Map(),
          input.now ?? new Date(),
          projectIds ?? []
        ))
          out.add(t.id)
        break
      }
    }
  }
  return lists ? out : null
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
