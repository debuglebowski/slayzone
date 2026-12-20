import { useEffect, useState } from 'react'
import { isCompletedStatus, parseEstimateScale } from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { buildStatusOptions, useStableCallback } from '@slayzone/ui'
import type { QueueWrite } from './queueTaskActions'
import type { TaskEditField } from './taskChange'
import { useTaskFieldEdits } from './useTaskFieldEdits'
import { showSlayModeToast } from './slayModeToast'
import type { SlayModeBoard } from './useSlayModeData'

/** Reuse the task's field pickers. Only offer values valid across the whole selection. */
export function QueueFieldDialog({
  field,
  tasks,
  board,
  onCancel,
  onSubmit
}: {
  field: TaskEditField
  tasks: readonly Task[]
  board: SlayModeBoard
  onCancel: () => void
  onSubmit: (action: QueueWrite) => void
}): React.JSX.Element | null {
  const task = tasks[0]
  const [created, setCreated] = useState<Tag[]>([])
  const projects = [...new Set(tasks.map((t) => t.project_id))].map((id) =>
    board.projects.find((p) => p.id === id)
  )
  const columns = projects[0]?.columns_config
  const scale = parseEstimateScale(projects[0]?.estimate_scale)
  const statusOptions = buildStatusOptions(columns).filter((option) =>
    projects.every(
      (p) =>
        buildStatusOptions(p?.columns_config).some((o) => o.value === option.value) &&
        isCompletedStatus(option.value, p?.columns_config) ===
          isCompletedStatus(option.value, columns)
    )
  )
  const initial = (board.taskTags?.get(task.id) ?? []).filter((id) =>
    tasks.every((t) => board.taskTags?.get(t.id)?.includes(id))
  )
  const tags = (board.tags ?? []).filter((t) => t.project_id === task.project_id)
  const { runs, dialog } = useTaskFieldEdits({
    task,
    active: true,
    selection: tasks,
    statusOptions,
    estimateScale: projects.every((p) => parseEstimateScale(p?.estimate_scale) === scale)
      ? scale
      : null,
    tags: [...tags, ...created.filter((tag) => !tags.some((t) => t.id === tag.id))],
    taskTagIds: initial,
    onTagCreated: (tag) => setCreated((prev) => [...prev, tag]),
    editField: async (edit) => {
      if (
        edit.field === 'tags' &&
        edit.value.length === edit.initial.length &&
        edit.value.every((id) => edit.initial.includes(id))
      )
        return null
      if (edit.field === 'status' && isCompletedStatus(edit.value, columns))
        onSubmit({ kind: 'done', status: edit.value })
      else onSubmit({ kind: 'edit', ...edit })
      return null
    }
  })
  const open = useStableCallback(async () => {
    if (field === 'tags' && projects.length > 1)
      return showSlayModeToast('Select tasks from one project to edit tags')
    if (field === 'status' && !statusOptions.length)
      return showSlayModeToast('These projects have no statuses in common')
    const run = runs[field]
    if (!run) return showSlayModeToast('Select tasks with the same size scale')
    await run()
  })
  const close = useStableCallback(onCancel)
  useEffect(() => {
    let active = true
    void open().then(() => {
      if (active) close()
    })
    return () => {
      active = false
    }
  }, [open, close])
  return <>{dialog}</>
}
