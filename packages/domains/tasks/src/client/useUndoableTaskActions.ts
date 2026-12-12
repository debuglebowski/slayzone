import { useCallback, useEffect, useRef } from 'react'
import { getHubIdForTask, useHubOwnershipStore } from '@slayzone/transport/client'
import { unarchiveTasks, type TaskActionCallOptions } from '@slayzone/task/client'
import { getClientForHub, useTRPCClient, type TasksTrpcClient } from './trpc'
import type { Task } from '@slayzone/task-contracts'
import { toast, type UndoableAction } from '@slayzone/ui'
import type { TaskUpdateOptions } from './useTasksData'
import {
  describeBoardTaskAction,
  taskActionOf,
  undoPatchOf,
  type TaskEdit
} from './board-task-action'

export interface UndoAPI {
  push: (action: UndoableAction) => void
  undo: () => Promise<string | undefined>
}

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

/** Re-note a restored task's owner so a redo (which looks owners up) routes there. */
function noteOwner(taskId: string, hubId: string | undefined): void {
  if (hubId) useHubOwnershipStore.getState().noteTaskHub(taskId, hubId)
}

/**
 * Unarchive `ids` (`unarchiveTasks`), each on the hub that owned it before the archive
 * (`captureOwners`): the restored tasks, their owners noted again.
 */
async function unarchiveOnOwners(
  ids: string[],
  owners: Map<string, string | undefined>,
  fallback: TasksTrpcClient
): Promise<Task[]> {
  const byOwner = new Map<string | undefined, string[]>()
  for (const id of ids) byOwner.set(owners.get(id), [...(byOwner.get(owners.get(id)) ?? []), id])
  const restored = await Promise.all(
    [...byOwner].map(([hubId, hubIds]) =>
      unarchiveTasks(hubIds, {
        // Same runtime client, typed by this domain's view (clients are path-based).
        client: getClientForHub(hubId, fallback) as unknown as TaskActionCallOptions['client']
      })
    )
  )
  const tasks = restored.flat()
  for (const task of tasks) noteOwner(task.id, owners.get(task.id))
  return tasks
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
export function useUndoableTaskActions(mutations: TaskMutations, undo: UndoAPI) {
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

      pushUndo({
        label: desc,
        undo: async () => {
          if (Object.keys(prev).length > 0)
            await rawContextMenuUpdate(taskId, prev, { replay: true })
        },
        redo: async () => {
          await rawContextMenuUpdate(taskId, edit, { replay: true })
        }
      })
      toast(desc, {
        action: { label: 'Undo', onClick: () => void runUndo() }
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

      pushUndo({
        label: `Archived "${task.title}"`,
        undo: async () => {
          for (const restored of await unarchiveOnOwners([taskId], owners, trpcClient))
            updateTask(restored)
        },
        redo: () => rawArchive(taskId)
      })
      toast(`Archived "${task.title}"`, {
        action: { label: 'Undo', onClick: () => void runUndo() }
      })
    },
    [rawArchive, updateTask, pushUndo, runUndo, trpcClient]
  )

  const archiveTasks = useCallback(
    async (taskIds: string[]) => {
      const owners = captureOwners(taskIds)
      const archivedIds = await rawArchiveMany(taskIds)
      if (archivedIds.length === 0) return archivedIds

      pushUndo({
        label: `Archived ${archivedIds.length} tasks`,
        undo: async () => {
          for (const restored of await unarchiveOnOwners(archivedIds, owners, trpcClient))
            updateTask(restored)
        },
        redo: async () => {
          await rawArchiveMany(archivedIds)
        }
      })
      toast(`Archived ${archivedIds.length} tasks`, {
        action: { label: 'Undo', onClick: () => void runUndo() }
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
      const prevById = new Map<string, Partial<Task>>()
      for (const [id, before] of beforeById) {
        prevById.set(
          id,
          action
            ? undoPatchOf(before, writtenById.get(id))
            : fieldsBefore(before, edit as Partial<Task>)
        )
      }

      const subject = `${updatedIds.length} tasks`
      const desc = action
        ? describeBoardTaskAction(action, subject)
        : describeFieldsEdit(edit as Partial<Task>, subject)

      pushUndo({
        label: desc,
        undo: async () => {
          // Per-id restore — heterogeneous, so apply individually
          for (const id of updatedIds) {
            const prev = prevById.get(id)
            if (prev && Object.keys(prev).length > 0)
              await rawContextMenuUpdate(id, prev, { replay: true })
          }
        },
        redo: async () => {
          await rawBulkContextMenuUpdate(updatedIds, edit, { replay: true })
        }
      })
      toast(desc, {
        action: { label: 'Undo', onClick: () => void runUndo() }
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
