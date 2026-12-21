import { useTabStore } from '@slayzone/tabs-state'
import { getFirstCompletedStatus } from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import { confirmTaskCompletion, isLinkable, type CompletionGate } from '../completeOpenSubtasks'
import { applyQueueAction, snoozeQueueTasks, type QueueWrite } from './queueTaskActions'
import type { TaskChange } from './taskChange'
import type { SlayModeBoard } from './useSlayModeData'

export type SlayModeTaskWrite = QueueWrite | { kind: 'snooze'; until: string }

/**
 * Writes `action` to `tasks` as Slay Mode does to tasks it is not showing (the queue's
 * selection, Refine mode): Done asks first through the Complete dialog — open subtasks,
 * linked tasks — or `confirmDone`, and its extra writes undo with it; a task in an open
 * tab reopens in the background as Done is undone. `ready`, once asked and before any
 * write: the tasks to write now (they may have changed while it asked); null: stop.
 * Returns the changes that landed (for the history) and how many failed; null: cancelled.
 */
export async function writeSlayModeTasks(
  tasks: readonly Task[],
  action: SlayModeTaskWrite,
  {
    board,
    confirmDone,
    ready = () => tasks
  }: {
    board: SlayModeBoard
    confirmDone: () => Promise<boolean>
    ready?: () => readonly Task[] | null
  }
): Promise<{ changes: TaskChange[]; landed: ReadonlySet<string>; failed: number } | null> {
  const columns = (task: Task) =>
    board.projects.find((p) => p.id === task.project_id)?.columns_config
  let gate: CompletionGate | undefined
  if (action.kind === 'done') {
    gate = await confirmTaskCompletion(
      tasks.map((t) => ({
        taskId: t.id,
        title: t.title,
        columns: columns(t),
        pinned: t.pinned,
        pinOrder: t.pin_order,
        status: action.status ?? getFirstCompletedStatus(columns(t)) ?? 'done',
        linkable: isLinkable(t)
      })),
      { confirm: confirmDone }
    )
    if (!gate.proceed) return null
  }
  const current = ready()
  if (!current) return null
  const ids = new Set(current.map((t) => t.id))
  const openTabs = gate
    ? useTabStore
        .getState()
        .tabs.flatMap((t) => (t.type === 'task' && ids.has(t.taskId) ? [t.taskId] : []))
    : []
  const changes = await (action.kind === 'snooze'
    ? snoozeQueueTasks(current, action.until)
    : applyQueueAction(current, action, board)
  ).catch(() => [])
  const landed = new Set(changes.map((c) => c.taskId))
  const failed = current.length - landed.size
  if (gate && landed.size) {
    // Only run linked cleanup for a fully completed batch.
    const extra = !failed ? await gate.afterComplete() : null
    if (extra || openTabs.length)
      changes[0].extra = {
        completedIds: extra?.completedIds,
        undo: async () => {
          await extra?.undo()
          for (const id of openTabs)
            if (landed.has(id)) useTabStore.getState().openTaskInBackground(id)
        },
        redo: async () => {
          await extra?.redo()
        }
      }
  }
  return { changes, landed, failed }
}
