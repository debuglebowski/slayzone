import type { SlayzoneDb } from '@slayzone/platform'
import { isKnownStatus, parseColumnsConfig } from '@slayzone/projects-contracts'
import { recurrenceParams, type CreateAutomationInput } from '../shared'

export class AutomationConfigError extends Error {}

export async function validateAutomation(
  db: SlayzoneDb,
  data: Pick<CreateAutomationInput, 'project_id' | 'task_id' | 'trigger_config' | 'actions'>
): Promise<void> {
  const { task_id: taskId, trigger_config: trigger } = data
  if (
    taskId != null &&
    !(await db.get(
      'SELECT id FROM tasks WHERE id = ? AND project_id = ? AND deleted_at IS NULL AND archived_at IS NULL',
      [taskId, data.project_id]
    ))
  )
    throw new AutomationConfigError('Choose an active task in this project.')

  if (trigger.type === 'recurring') {
    const rule = recurrenceParams(trigger.params)
    if (!rule) throw new AutomationConfigError('Enter a valid recurrence interval and time.')
    if (rule.mode === 'completion' && !taskId) {
      throw new AutomationConfigError('Link a task to repeat after completion.')
    }
  }

  for (const action of data.actions) {
    if (action.type === 'set_task_status') {
      if (!taskId && !trigger.type.startsWith('task_')) {
        throw new AutomationConfigError('Link a task for this status change.')
      }
      const project = await db.get<{ columns_config: string | null }>(
        'SELECT columns_config FROM projects WHERE id = ?',
        [data.project_id]
      )
      if (
        typeof action.params.status !== 'string' ||
        !isKnownStatus(action.params.status, parseColumnsConfig(project?.columns_config))
      ) {
        throw new AutomationConfigError('Choose a status in this project.')
      }
    }
    if (action.type === 'create_task') {
      const { title, description, priority, tagIds } = action.params
      if (
        typeof title !== 'string' ||
        !title.trim() ||
        (description !== undefined && typeof description !== 'string') ||
        (priority !== undefined &&
          (typeof priority !== 'number' ||
            !Number.isInteger(priority) ||
            priority < 1 ||
            priority > 5)) ||
        (tagIds !== undefined &&
          (!Array.isArray(tagIds) || tagIds.some((id) => typeof id !== 'string')))
      ) {
        throw new AutomationConfigError('Enter valid defaults for new tasks.')
      }
    }
  }
}
