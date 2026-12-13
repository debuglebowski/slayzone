import type { SlayzoneDb } from '@slayzone/platform'
import { createTaskOp, updateOrCompleteTaskOp, type CompleteTasksDeps } from '@slayzone/task/server'
import {
  getDefaultStatus,
  getStatusByCategory,
  isKnownStatus,
  parseColumnsConfig
} from '@slayzone/projects-contracts'
import { automationDate, type ActionConfig, type Automation, type AutomationEvent } from '../shared'

export function isTaskAction(action: ActionConfig): boolean {
  return action.type === 'set_task_status' || action.type === 'create_task'
}

export async function runTaskAction(
  db: SlayzoneDb,
  automation: Automation,
  action: ActionConfig,
  event: AutomationEvent,
  occurrenceKey: string,
  deps: CompleteTasksDeps
): Promise<string> {
  const project = await db.get<{ columns_config: string | null }>(
    'SELECT columns_config FROM projects WHERE id = ?',
    [automation.project_id]
  )
  const columns = parseColumnsConfig(project?.columns_config)
  if (action.type === 'set_task_status') {
    const { status } = action.params
    if (typeof status !== 'string' || !isKnownStatus(status, columns)) {
      throw new Error('The configured status is no longer in this project.')
    }
    const task = await db.get<{ id: string; status: string }>(
      'SELECT id, status FROM tasks WHERE id = ? AND project_id = ? AND deleted_at IS NULL',
      [event.taskId ?? '', automation.project_id]
    )
    if (!task) throw new Error('The task is no longer in this project.')
    if (task.status !== status)
      await updateOrCompleteTaskOp(db, { id: task.id, status }, deps, { close: false })
    return 'Set task status to ' + status
  }

  const { title, description, priority, tagIds } = action.params
  if (typeof title !== 'string' || !title.trim()) throw new Error('New task needs a title.')
  const prior = await db.get<{ id: string }>(
    'SELECT id FROM tasks WHERE automation_occurrence_key = ?',
    [occurrenceKey]
  )
  if (prior) return 'Created task ' + prior.id
  const task = await createTaskOp(
    db,
    {
      projectId: automation.project_id,
      title: title.trim(),
      description: typeof description === 'string' ? description : '',
      status: getStatusByCategory('unstarted', columns) ?? getDefaultStatus(columns),
      priority: typeof priority === 'number' ? priority : 3,
      dueDate: event.scheduledFor ? automationDate(new Date(event.scheduledFor)) : undefined,
      intake: 'board'
    },
    deps,
    undefined,
    {
      id: automation.id,
      occurrenceKey,
      tagIds: Array.isArray(tagIds)
        ? tagIds.filter((id): id is string => typeof id === 'string')
        : []
    }
  )
  if (!task) throw new Error('Task could not be created.')
  return 'Created task ' + task.id
}
