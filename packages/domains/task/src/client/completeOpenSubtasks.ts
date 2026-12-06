import { useDialogStore } from '@slayzone/dialogs'
import {
  isCompletedStatus,
  isTerminalStatus,
  type ColumnConfig
} from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import { toast } from '@slayzone/ui'
import { getClientForTask, type TaskTrpcClient } from './trpc'

/** One task the user just moved to `status`. */
export interface TaskStatusChange {
  taskId: string
  status: string
  /** The task's project workflow — decides what "completed" / "open" mean. */
  columns: ColumnConfig[] | null | undefined
  /** The completed task's title, for the dialog text. */
  title?: string
  /** The client of the task's hub; defaults to its owning hub (`getClientForTask`). */
  client?: TaskTrpcClient
}

type FetchChildren = (parentId: string) => Promise<Task[]>

/**
 * Every open (non-terminal) task below `rootId`, at any depth. A done or canceled
 * subtask is walked through, not returned — an open grandchild under it still
 * counts. `skip` holds tasks the same user action is already changing.
 */
export async function collectOpenDescendants(
  rootId: string,
  columns: ColumnConfig[] | null | undefined,
  fetchChildren: FetchChildren,
  skip: ReadonlySet<string> = new Set()
): Promise<Task[]> {
  const open: Task[] = []
  const seen = new Set<string>([rootId])
  let level = [rootId]
  while (level.length > 0) {
    const children = (await Promise.all(level.map(fetchChildren))).flat()
    level = []
    for (const child of children) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      level.push(child.id)
      if (skip.has(child.id)) continue
      if (!isTerminalStatus(child.status, columns)) open.push(child)
    }
  }
  return open
}

interface Group {
  title: string | null
  client: TaskTrpcClient
  status: string
  tasks: Task[]
}

async function setStatuses(groups: Group[], statusOf: (t: Task, g: Group) => string) {
  const calls: Promise<unknown>[] = []
  for (const g of groups) {
    const byStatus = new Map<string, string[]>()
    for (const t of g.tasks) {
      const s = statusOf(t, g)
      byStatus.set(s, [...(byStatus.get(s) ?? []), t.id])
    }
    for (const [status, ids] of byStatus)
      calls.push(g.client.task.updateMany.mutate({ ids, updates: { status } }))
  }
  await Promise.all(calls)
}

/**
 * Call after the user moved tasks to a new status. When one became completed while
 * it still has open subtasks, asks whether to complete those too (one prompt for
 * the whole action). Fire-and-forget: the parent's own change is already done and
 * undoable on its own; this never blocks or alters it.
 *
 * Only user actions call this — agents, the CLI and integrations completing a
 * parent never pop a dialog.
 */
export async function offerToCompleteOpenSubtasks(changes: TaskStatusChange[]): Promise<void> {
  const completed = changes.filter((c) => isCompletedStatus(c.status, c.columns))
  if (completed.length === 0) return
  const changedIds = new Set(changes.map((c) => c.taskId))

  let groups: Group[]
  try {
    groups = await Promise.all(
      completed.map(async (c) => {
        const client = c.client ?? getClientForTask(c.taskId)
        const tasks = await collectOpenDescendants(
          c.taskId,
          c.columns,
          (parentId) => client.task.getSubTasks.query({ parentId }),
          changedIds
        )
        return { title: c.title ?? null, client, status: c.status, tasks }
      })
    )
  } catch {
    return // Lookup failed (hub offline): no prompt beats a wrong one.
  }
  // A subtask under two completed parents of the same action is counted once.
  const claimed = new Set<string>()
  for (const g of groups) {
    g.tasks = g.tasks.filter((t) => !claimed.has(t.id) && claimed.add(t.id))
  }
  groups = groups.filter((g) => g.tasks.length > 0)
  const openCount = claimed.size
  if (openCount === 0) return

  useDialogStore.getState().openCompleteSubtasksPrompt({
    openCount,
    // Named only when one parent has open subtasks; several → generic text.
    parentTitle: groups.length === 1 ? groups[0].title : null,
    confirm: async () => {
      const noun = openCount === 1 ? 'subtask' : 'subtasks'
      try {
        await setStatuses(groups, (_t, g) => g.status)
      } catch (error) {
        toast.error(
          `Couldn't complete the ${noun}: ${error instanceof Error ? error.message : String(error)}`
        )
        return
      }
      toast.success(`Marked ${openCount} ${noun} done`, {
        action: {
          label: 'Undo',
          onClick: () => {
            setStatuses(groups, (t) => t.status).catch((error: unknown) =>
              toast.error(
                `Couldn't undo: ${error instanceof Error ? error.message : String(error)}`
              )
            )
          }
        }
      })
    }
  })
}
