import { useCallback } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useHubIdForTask, useHubOwnershipStore } from '@slayzone/transport/client'
import { useTRPC, useClientForTask } from './trpc'
import type { DragEndEvent } from '@dnd-kit/core'
import { arrayMove } from '@dnd-kit/sortable'
import type { CreateTaskInput, Task } from '@slayzone/task-contracts'
import { useTrack } from '@slayzone/telemetry/client'
import { settleDeleteTaskResult } from './deleteTaskResult'
import { withDefaultPanelLayout } from './layouts/newTaskLayout'

export interface UseSubTasksReturn {
  subTasks: Task[]
  createSubTask: (params: {
    projectId: string
    title: string
    status: string
  }) => Promise<Task | null>
  updateSubTask: (subId: string, updates: Record<string, unknown>) => Promise<void>
  /** Deletes and tells the user how it ended; rejects when the subtask still exists. */
  deleteSubTask: (subId: string) => Promise<void>
  handleDragEnd: (event: DragEndEvent) => void
}

export function useSubTasks(
  parentId: string | null | undefined,
  initialSubTasks?: Task[]
): UseSubTasksReturn {
  const { trackTask } = useTrack()
  const trpc = useTRPC()
  const queryClient = useQueryClient()

  // Subtasks are query-backed. (They used to live in local `useState` fed ONLY
  // by a fire-and-forget subscription refetch, so a plain `invalidateQueries()`
  // — e.g. __slayzone_refreshData or an external CLI/MCP write — could never
  // reload them and they raced on mount.) A real `useQuery` reloads on mount,
  // on any matching invalidation, and lets optimistic edits land via setQueryData.
  const subTasksQuery = useQuery(
    trpc.task.getSubTasks.queryOptions(
      { parentId: parentId ?? '' },
      { enabled: !!parentId, initialData: parentId ? initialSubTasks : undefined }
    )
  )
  const subTasks = subTasksQuery.data ?? []

  // Create routes by the PARENT's hub (a subtask lives in its parent's project,
  // hence its parent's DB) rather than by the ambient scope. The two agree
  // whenever this hook renders inside its task tab's HubScope — but "correct by
  // construction" beats "correct by mount position", and a subtask INSERT
  // carries the same `project_id` foreign key as any other task.
  const parentHubId = useHubIdForTask(parentId)
  const createClient = useClientForTask(parentId)
  const { mutateAsync: createTask } = useMutation({
    mutationFn: async (input: CreateTaskInput) =>
      createClient.task.create.mutate(await withDefaultPanelLayout(input))
  })
  const { mutateAsync: updateTask } = useMutation(trpc.task.update.mutationOptions())
  const { mutateAsync: deleteTask } = useMutation(trpc.task.delete.mutationOptions())
  const { mutateAsync: reorderTasks } = useMutation(trpc.task.reorder.mutationOptions())

  // External changes (CLI, MCP, bulk ops) refetch this query through the app's
  // single `tasks-changed` subscription (`refreshTaskScopedQueries`), which
  // defers it while this tab is hidden.

  const createSubTask = useCallback(
    async (params: { projectId: string; title: string; status: string }): Promise<Task | null> => {
      if (!parentId) return null
      const sub = await createTask({
        projectId: params.projectId,
        title: params.title,
        parentId,
        status: params.status
      })
      if (sub) {
        if (parentHubId) useHubOwnershipStore.getState().noteTaskHub(sub.id, parentHubId)
        queryClient.setQueryData<Task[]>(trpc.task.getSubTasks.queryKey({ parentId }), (prev) => [
          ...(prev ?? []),
          sub
        ])
        trackTask(parentId, 'subtask_created')
      }
      return sub
    },
    [parentId, parentHubId, createTask, queryClient, trpc, trackTask]
  )

  const updateSubTask = useCallback(
    async (subId: string, updates: Record<string, unknown>): Promise<void> => {
      const updated = await updateTask({ id: subId, ...updates })
      if (updated && parentId) {
        queryClient.setQueryData<Task[]>(trpc.task.getSubTasks.queryKey({ parentId }), (prev) =>
          (prev ?? []).map((s) => (s.id === subId ? updated : s))
        )
      }
    },
    [parentId, updateTask, queryClient, trpc]
  )

  const deleteSubTask = useCallback(
    async (subId: string): Promise<void> => {
      settleDeleteTaskResult(await deleteTask({ id: subId }))
      if (parentId) {
        queryClient.setQueryData<Task[]>(trpc.task.getSubTasks.queryKey({ parentId }), (prev) =>
          (prev ?? []).filter((s) => s.id !== subId)
        )
      }
    },
    [parentId, deleteTask, queryClient, trpc]
  )

  const handleDragEnd = useCallback(
    (event: DragEndEvent): void => {
      const { active, over } = event
      if (!over || active.id === over.id || !parentId) return
      queryClient.setQueryData<Task[]>(trpc.task.getSubTasks.queryKey({ parentId }), (prev) => {
        const list = prev ?? []
        const oldIndex = list.findIndex((s) => s.id === active.id)
        const newIndex = list.findIndex((s) => s.id === over.id)
        const reordered = arrayMove(list, oldIndex, newIndex)
        void reorderTasks({ taskIds: reordered.map((t) => t.id) })
        return reordered
      })
    },
    [parentId, reorderTasks, queryClient, trpc]
  )

  return { subTasks, createSubTask, updateSubTask, deleteSubTask, handleDragEnd }
}
