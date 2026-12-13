import type { SlayzoneDb } from '@slayzone/platform'
import {
  isCompletedStatus,
  isTerminalStatus,
  parseColumnsConfig
} from '@slayzone/projects-contracts'
import {
  addInterval,
  calendarSlot,
  recurrenceParams,
  type Automation,
  type AutomationRow
} from '../shared'

interface TaskState {
  id: string
  status: string
  created_at: string
  archived_at: string | null
}

const stateColumns = 'id, status, created_at, archived_at'

function timestamp(value: string): Date {
  return new Date(value.includes('T') ? value : value.replace(' ', 'T') + 'Z')
}

export async function activeAutomationTask(
  db: SlayzoneDb,
  automation: Automation
): Promise<TaskState | undefined> {
  if (!automation.task_id) return undefined
  return db.get<TaskState>(
    'SELECT ' +
      stateColumns +
      ' FROM tasks WHERE id = ? AND project_id = ? AND deleted_at IS NULL AND archived_at IS NULL',
    [automation.task_id, automation.project_id]
  )
}

export interface RecurringRun {
  cursor: string
  scheduledFor: string
  taskId?: string
  skipReason?: string
}

export async function recurringRun(
  db: SlayzoneDb,
  row: AutomationRow,
  automation: Automation,
  now: Date
): Promise<RecurringRun | null> {
  const rule = recurrenceParams(automation.trigger_config.params)
  if (!rule) return null
  const anchor = timestamp(row.recurrence_since ?? row.created_at)
  if (!Number.isFinite(anchor.getTime())) return null

  const linked = await activeAutomationTask(db, automation)
  if (automation.task_id && !linked) return null
  const createsTask = automation.actions.some((action) => action.type === 'create_task')
  const changesStatus = automation.actions.some((action) => action.type === 'set_task_status')
  const latest = createsTask
    ? await db.get<TaskState>(
        'SELECT ' +
          stateColumns +
          ' FROM tasks WHERE created_by_automation_id = ? AND project_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1',
        [automation.id, automation.project_id]
      )
    : undefined
  const previous = latest ?? linked
  const subject = changesStatus ? linked : previous

  if (rule.mode === 'calendar') {
    const prior = row.recurrence_cursor ? timestamp(row.recurrence_cursor) : null
    const { due } = calendarSlot(rule, anchor, prior, now)
    if (!due) return null
    const scheduledFor = due.toISOString()
    const result: RecurringRun = { cursor: scheduledFor, scheduledFor, taskId: subject?.id }
    if (createsTask && rule.skipOpen !== false && previous && !previous.archived_at) {
      const row = await db.get<{ columns_config: string | null }>(
        'SELECT columns_config FROM projects WHERE id = ?',
        [automation.project_id]
      )
      if (!isTerminalStatus(previous.status, parseColumnsConfig(row?.columns_config))) {
        result.skipReason = 'Previous occurrence is still open'
      }
    }
    return result
  }

  if (!subject) return null
  const project = await db.get<{ columns_config: string | null }>(
    'SELECT columns_config FROM projects WHERE id = ?',
    [automation.project_id]
  )
  if (!isCompletedStatus(subject.status, parseColumnsConfig(project?.columns_config))) return null

  const completion = await db.get<{ id: string; created_at: string }>(
    "SELECT id, created_at FROM activity_events WHERE task_id = ? AND kind = 'task.status_changed' AND json_extract(payload_json, '$.to') = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
    [subject.id, subject.status]
  )
  const cursor = completion?.id ?? subject.id
  if (cursor === row.recurrence_cursor) return null
  const due = addInterval(
    timestamp(completion?.created_at ?? subject.created_at),
    rule.every,
    rule.unit
  )
  const scheduledFor = new Date(Math.max(due.getTime(), anchor.getTime()))
  if (!Number.isFinite(scheduledFor.getTime()) || scheduledFor > now) return null
  return { cursor, scheduledFor: scheduledFor.toISOString(), taskId: subject.id }
}
