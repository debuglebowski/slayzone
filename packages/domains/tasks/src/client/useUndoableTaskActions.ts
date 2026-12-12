import { useCallback, useEffect, useRef } from 'react'
import { getHubIdForTask, useHubOwnershipStore } from '@slayzone/transport/client'
import { unarchiveTasks, type TaskActionCallOptions } from '@slayzone/task/client'
import type { TaskUndoAPI, TaskUndoTask } from '@slayzone/task/client/taskUndo'
import { getClientForHub, useTRPCClient, type TasksTrpcClient } from './trpc'
import type { Task } from '@slayzone/task-contracts'
import { toast } from '@slayzone/ui'
import type { TaskUpdateOptions } from './useTasksData'
import {
  describeBoardTaskAction,
  taskActionOf,
  undoPatchOf,
  type TaskEdit
} from './board-task-action'

interface TaskMutations {
  tasks: Task[]
  updateTask: (task: Task | null | undefined) => void
  setTasks: React.Dispatch<React.SetStateAction<Task[]>>
  archiveTask: (taskId: string) => Promise<void>
  /** Bulk ops resolve to the ids that succeeded (they fan out per hub). */
  archiveTasks: (taskIds: string[]) => Promise<string[]>
  deleteTask: (taskId: string) => Promise<void>
  bulkDelete: (taskIds: string[]) => Promise<string[]>
  contextMenuUpdate: (taskId: string, edit: TaskEdit, opts?: TaskUpdateOptions) => Promise<boolean>
  bulkContextMenuUpdate: (
    taskIds: string[],
    edit: TaskEdit,
    opts?: TaskUpdateOptions
  ) => Promise<string[]>
}

/**
 * Each task's owning hub, read BEFORE an archive/delete: once the task leaves the
 * board its owner can no longer be looked up, and undo must reach that hub.
 */
function captureOwners(taskIds: string[]): Map<string, string | undefined> {
  return new Map(taskIds.map((id) => [id, getHubIdForTask(id)]))
}

function undoTasks(ids: string[], owners: Map<string, string | undefined>): TaskUndoTask[] {
  return ids.map((taskId) => ({ taskId, hubId: owners.get(taskId) }))
}

/** Replaying a bulk gesture can succeed on some hubs. Retry only the ids still pending. */
function replayRemaining<T extends TaskUndoTask>(
  tasks: T[],
  apply: (tasks: T[]) => Promise<string[]>
): () => Promise<void> {
  let pending = tasks
  return async () => {
    const written = new Set(await apply(pending))
    pending = pending.filter(({ taskId }) => !written.has(taskId))
    if (pending.length > 0) throw new Error('Some tasks could not be updated')
    pending = tasks
  }
}

/** Re-note a restored task's owner so a redo (which looks owners up) routes there. */
function noteOwner(taskId: string, hubId: string | undefined): void {
  if (hubId) useHubOwnershipStore.getState().noteTaskHub(taskId, hubId)
}

/**
 * Unarchive on the captured hubs. Apply each result even if another hub failed.
 */
async function unarchiveOnOwners(
  tasks: TaskUndoTask[],
  fallback: TasksTrpcClient,
  updateTask: TaskMutations['updateTask']
): Promise<string[]> {
  const restored = await Promise.allSettled(
    tasks.map(async ({ taskId, hubId }) => {
      const [task] = await unarchiveTasks([taskId], {
        // Same runtime client, typed by this domain's view (clients are path-based).
        client: getClientForHub(hubId, fallback) as unknown as TaskActionCallOptions['client']
      })
      if (!task) throw new Error('Task not found')
      noteOwner(task.id, hubId)
      updateTask(task)
      return taskId
    })
  )
  const failure = restored.find((result) => result.status === 'rejected')
  if (failure) toast.error(`Couldn't unarchive: ${String(failure.reason)}`)
  return restored.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
}

/** The undo toast's text for a plain-fields edit on `subject` ("Ship it" / 3 tasks). */
function describeFieldsEdit(updates: Partial<Task>, subject: string): string {
  return updates.status
    ? `Changed ${subject} → ${updates.status}`
    : updates.is_blocked !== undefined
      ? `${updates.is_blocked ? 'Blocked' : 'Unblocked'} ${subject}`
      : `Updated ${subject}`
}

/** `task`'s values of the fields `updates` writes: what undoing it writes back. */
function fieldsBefore(task: Task, updates: Partial<Task>): Partial<Task> {
  const prev: Partial<Task> = {}
  for (const key of Object.keys(updates) as (keyof Task)[]) {
    ;(prev as Record<string, unknown>)[key] = task[key]
  }
  return prev
}

/**
 * Wraps task mutations with undo support.
 * Returns drop-in replacements that push onto the undo stack and show toast
 * (same signatures — the bulk ones still resolve to the ids that succeeded).
 */
export function useUndoableTaskActions(mutations: TaskMutations, undo: TaskUndoAPI) {
  const trpcClient = useTRPCClient()
  const {
    updateTask,
    archiveTask: rawArchive,
    archiveTasks: rawArchiveMany,
    deleteTask: rawDelete,
    bulkDelete: rawBulkDelete,
    contextMenuUpdate: rawContextMenuUpdate,
    bulkContextMenuUpdate: rawBulkContextMenuUpdate
  } = mutations

  // The actions take their undo snapshot from the latest board without depending on
  // it: a `tasks` dep would hand every consumer (each open task tab) new functions
  // on every board change. The undo API's functions are stable; the object is not.
  const tasksRef = useRef(mutations.tasks)
  useEffect(() => {
    tasksRef.current = mutations.tasks
  })
  const { push: pushUndo, undo: runUndo } = undo

  const contextMenuUpdate = useCallback(
    async (taskId: string, edit: TaskEdit): Promise<boolean> => {
      const task = tasksRef.current.find((t) => t.id === taskId)
      if (!task) return rawContextMenuUpdate(taskId, edit)
      const hubId = getHubIdForTask(taskId)
      const action = taskActionOf(edit)

      // A named action: undo restores what the hub wrote, read from its answer (block
      // also acknowledges, unsnooze asks for you again, ...). Plain fields: the fields
      // being changed.
      let written: Task[] = []
      const ok = await rawContextMenuUpdate(
        taskId,
        edit,
        action ? { onWritten: (tasks) => void (written = tasks) } : undefined
      )
      // A failed update was rolled back and said so: nothing to undo.
      if (!ok) return false
      const prev = action
        ? undoPatchOf(
            task,
            written.find((t) => t.id === taskId)
          )
        : fieldsBefore(task, edit as Partial<Task>)

      const subject = `"${task.title}"`
      const desc = action
        ? describeBoardTaskAction(action, subject)
        : describeFieldsEdit(edit as Partial<Task>, subject)

      const change = { taskId, hubId, before: prev, after: edit }
      const id = pushUndo({
        label: desc,
        tasks: [change],
        undo: async () => {
          if (
            Object.keys(change.before).length > 0 &&
            !(await rawContextMenuUpdate(change.taskId, change.before, { replay: true }))
          )
            throw new Error('Task update failed')
        },
        redo: async () => {
          if (!(await rawContextMenuUpdate(change.taskId, change.after, { replay: true })))
            throw new Error('Task update failed')
        }
      })
      toast(desc, {
        action: { label: 'Undo', onClick: () => void runUndo(id) }
      })
      return true
    },
    [rawContextMenuUpdate, pushUndo, runUndo]
  )

  const archiveTask = useCallback(
    async (taskId: string) => {
      const task = tasksRef.current.find((t) => t.id === taskId)
      const owners = captureOwners([taskId])
      await rawArchive(taskId)
      if (!task) return

      const targets = undoTasks([taskId], owners)
      const id = pushUndo({
        label: `Archived "${task.title}"`,
        tasks: targets,
        undo: replayRemaining(targets, (pending) =>
          unarchiveOnOwners(pending, trpcClient, updateTask)
        ),
        redo: async () => {
          await rawArchive(taskId).catch((error: unknown) => {
            toast.error(`Couldn't archive: ${String(error)}`)
            throw error
          })
        }
      })
      toast(`Archived "${task.title}"`, {
        action: { label: 'Undo', onClick: () => void runUndo(id) }
      })
    },
    [rawArchive, updateTask, pushUndo, runUndo, trpcClient]
  )

  const archiveTasks = useCallback(
    async (taskIds: string[]) => {
      const owners = captureOwners(taskIds)
      const archivedIds = await rawArchiveMany(taskIds)
      if (archivedIds.length === 0) return archivedIds

      const targets = undoTasks(archivedIds, owners)
      const id = pushUndo({
        label: `Archived ${archivedIds.length} tasks`,
        tasks: targets,
        undo: replayRemaining(targets, (pending) =>
          unarchiveOnOwners(pending, trpcClient, updateTask)
        ),
        redo: replayRemaining(targets, (pending) =>
          rawArchiveMany(pending.map(({ taskId }) => taskId))
        )
      })
      toast(`Archived ${archivedIds.length} tasks`, {
        action: { label: 'Undo', onClick: () => void runUndo(id) }
      })
      return archivedIds
    },
    [rawArchiveMany, updateTask, pushUndo, runUndo, trpcClient]
  )

  // Permanent erasure has no restore/redo action. The mutation owns its status toast.
  const deleteTask = rawDelete

  const bulkContextMenuUpdate = useCallback(
    async (taskIds: string[], edit: TaskEdit) => {
      if (taskIds.length === 0) return []
      const owners = captureOwners(taskIds)
      const action = taskActionOf(edit)
      // Each task as it was: what undo restores from.
      const beforeById = new Map<string, Task>()
      for (const id of taskIds) {
        const t = tasksRef.current.find((x) => x.id === id)
        if (t) beforeById.set(id, t)
      }

      let written: Task[] = []
      const updatedIds = await rawBulkContextMenuUpdate(
        taskIds,
        edit,
        action ? { onWritten: (tasks) => void (written = tasks) } : undefined
      )
      if (updatedIds.length === 0) return updatedIds

      // Per-id restore: a named action's from what the hub wrote, plain fields' from
      // the fields being changed.
      const writtenById = new Map(written.map((t) => [t.id, t]))
      const targets = undoTasks(updatedIds, owners).map((target) => {
        const before = beforeById.get(target.taskId)
        const restore = !before
          ? undefined
          : action
            ? undoPatchOf(before, writtenById.get(target.taskId))
            : fieldsBefore(before, edit as Partial<Task>)
        return { ...target, before: restore }
      })

      const subject = `${updatedIds.length} tasks`
      const desc = action
        ? describeBoardTaskAction(action, subject)
        : describeFieldsEdit(edit as Partial<Task>, subject)

      const id = pushUndo({
        label: desc,
        tasks: targets,
        undo: replayRemaining(targets, async (pending) => {
          // Per-id restore — heterogeneous, so apply individually
          const restored: string[] = []
          for (const { taskId, before: prev } of pending) {
            if (
              !prev ||
              Object.keys(prev).length === 0 ||
              (await rawContextMenuUpdate(taskId, prev, { replay: true }))
            )
              restored.push(taskId)
          }
          return restored
        }),
        redo: replayRemaining(targets, (pending) =>
          rawBulkContextMenuUpdate(
            pending.map(({ taskId }) => taskId),
            edit,
            { replay: true }
          )
        )
      })
      toast(desc, {
        action: { label: 'Undo', onClick: () => void runUndo(id) }
      })
      return updatedIds
    },
    [rawBulkContextMenuUpdate, rawContextMenuUpdate, pushUndo, runUndo]
  )

  const bulkDelete = rawBulkDelete

  return {
    contextMenuUpdate,
    archiveTask,
    archiveTasks,
    deleteTask,
    bulkContextMenuUpdate,
    bulkDelete
  }
}
