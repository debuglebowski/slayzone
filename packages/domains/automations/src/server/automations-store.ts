import type { SlayzoneDb } from '@slayzone/platform'
import type {
  Automation,
  AutomationRow,
  AutomationRun,
  CreateAutomationInput,
  UpdateAutomationInput
} from '../shared'
import { calendarSlot, parseAutomationRow, recurrenceParams } from '../shared'
import { validateAutomation } from './validate-automation'
import { signalAutomationsChanged } from './automations-events'
// Loads the TxnRegistry augmentation that types this file's `db.namedTxn` calls.
import type {} from './automations-txns'

/**
 * Pure, electron-free DB ops for the automations domain. Shared by the
 * `db:automations:*` IPC handlers (src/main/handlers.ts) and the tRPC
 * `automationsRouter` (transport) so both speak to one implementation during
 * the IPC→tRPC migration. Built on the async `SlayzoneDb` proxy — the
 * `automations:create` named-txn + the recorder helpers live in the DB worker
 * (see automations-txns.ts); these wrappers only marshal params.
 */

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

export async function listAutomationsByProject(
  db: SlayzoneDb,
  projectId: string
): Promise<Automation[]> {
  const rows = await db.all<AutomationRow>(
    'SELECT * FROM automations WHERE project_id = ? ORDER BY sort_order, created_at',
    [projectId]
  )
  const now = new Date()
  return rows.map((row) => {
    const automation = parseAutomationRow(row)
    if (
      !automation.enabled ||
      automation.trigger_config.type !== 'recurring' ||
      !row.recurrence_since
    )
      return automation
    const recurrence = recurrenceParams(automation.trigger_config.params)
    if (recurrence?.mode !== 'calendar') return automation
    const prior = row.recurrence_cursor ? new Date(row.recurrence_cursor) : null
    const { due, next } = calendarSlot(recurrence, new Date(row.recurrence_since), prior, now)
    return { ...automation, next_run_at: (due ?? next).toISOString() }
  })
}

export async function getAutomation(db: SlayzoneDb, id: string): Promise<Automation | null> {
  const row = await db.get<AutomationRow>('SELECT * FROM automations WHERE id = ?', [id])
  return row ? parseAutomationRow(row) : null
}

/**
 * The automations a reference (`automation:<id or prefix>`, `@slayzone/refs`) may name:
 * the exact id first, then up to one more the prefix matches (two = ambiguous).
 */
export async function resolveAutomationRef(db: SlayzoneDb, ref: string): Promise<Automation[]> {
  const rows = await db.all<AutomationRow>(
    `SELECT * FROM automations WHERE id LIKE ? || '%' ORDER BY (id = ?) DESC, id LIMIT 2`,
    [ref, ref]
  )
  return rows.map(parseAutomationRow)
}

async function createAutomationRow(
  db: SlayzoneDb,
  data: CreateAutomationInput
): Promise<Automation> {
  await validateAutomation(db, data)
  const id = crypto.randomUUID()
  const row = await db.namedTxn('automations:create', {
    id,
    projectId: data.project_id,
    taskId: data.task_id ?? null,
    recurrenceSince: data.trigger_config.type === 'recurring' ? new Date().toISOString() : null,
    name: data.name,
    description: data.description ?? null,
    triggerConfig: JSON.stringify(data.trigger_config),
    conditions: JSON.stringify(data.conditions ?? []),
    actions: JSON.stringify(data.actions),
    catchupOnStart: data.catchup_on_start === false ? 0 : 1
  })
  return parseAutomationRow(row)
}

async function updateAutomationRow(
  db: SlayzoneDb,
  data: UpdateAutomationInput
): Promise<Automation> {
  const previous = await getAutomation(db, data.id)
  if (!previous) throw new Error('Automation not found')
  const next = { ...previous, ...data }
  if (
    data.task_id !== undefined ||
    data.trigger_config !== undefined ||
    data.actions !== undefined
  ) {
    await validateAutomation(db, next)
  }
  const fields: string[] = []
  const values: unknown[] = []

  if (data.name !== undefined) {
    fields.push('name = ?')
    values.push(data.name)
  }
  if (data.task_id !== undefined) {
    fields.push('task_id = ?')
    values.push(data.task_id)
  }
  if (
    (data.task_id !== undefined && data.task_id !== previous.task_id) ||
    (data.trigger_config !== undefined &&
      JSON.stringify(data.trigger_config) !== JSON.stringify(previous.trigger_config))
  ) {
    fields.push('recurrence_since = ?', 'recurrence_cursor = NULL')
    values.push(next.trigger_config.type === 'recurring' ? new Date().toISOString() : null)
  }
  if (data.description !== undefined) {
    fields.push('description = ?')
    values.push(data.description)
  }
  if (data.enabled !== undefined) {
    fields.push('enabled = ?')
    values.push(data.enabled ? 1 : 0)
  }
  if (data.trigger_config !== undefined) {
    fields.push('trigger_config = ?')
    values.push(JSON.stringify(data.trigger_config))
  }
  if (data.conditions !== undefined) {
    fields.push('conditions = ?')
    values.push(JSON.stringify(data.conditions))
  }
  if (data.actions !== undefined) {
    fields.push('actions = ?')
    values.push(JSON.stringify(data.actions))
  }
  if (data.sort_order !== undefined) {
    fields.push('sort_order = ?')
    values.push(data.sort_order)
  }
  if (data.catchup_on_start !== undefined) {
    fields.push('catchup_on_start = ?')
    values.push(data.catchup_on_start ? 1 : 0)
  }

  if (fields.length > 0) {
    fields.push("updated_at = datetime('now')")
    values.push(data.id)
    await db.run(`UPDATE automations SET ${fields.join(', ')} WHERE id = ?`, values)
  }

  const row = (await db.get<AutomationRow>('SELECT * FROM automations WHERE id = ?', [
    data.id
  ])) as AutomationRow
  return parseAutomationRow(row)
}

export async function deleteAutomation(db: SlayzoneDb, id: string): Promise<boolean> {
  const result = await db.run('DELETE FROM automations WHERE id = ?', [id])
  if (result.changes > 0) signalAutomationsChanged()
  return result.changes > 0
}

export async function toggleAutomation(
  db: SlayzoneDb,
  id: string,
  enabled: boolean
): Promise<Automation> {
  await db.run("UPDATE automations SET enabled = ?, updated_at = datetime('now') WHERE id = ?", [
    enabled ? 1 : 0,
    id
  ])
  const row = (await db.get<AutomationRow>('SELECT * FROM automations WHERE id = ?', [
    id
  ])) as AutomationRow
  signalAutomationsChanged()
  return parseAutomationRow(row)
}

export async function reorderAutomations(db: SlayzoneDb, ids: string[]): Promise<void> {
  await db.batchTxn(
    ids.map((id, i) => ({
      type: 'run' as const,
      sql: 'UPDATE automations SET sort_order = ? WHERE id = ?',
      params: [i, id]
    }))
  )
}

export async function listAutomationRuns(
  db: SlayzoneDb,
  automationId: string,
  limit?: number
): Promise<AutomationRun[]> {
  const rows = await db.all<{ trigger_event: string | null } & Record<string, unknown>>(
    'SELECT * FROM automation_runs WHERE automation_id = ? ORDER BY started_at DESC LIMIT ?',
    [automationId, limit ?? 50]
  )
  return rows.map((row) => ({
    ...row,
    trigger_event: row.trigger_event ? safeParse(row.trigger_event) : null
  })) as unknown as AutomationRun[]
}

export async function clearAutomationRuns(db: SlayzoneDb, automationId: string): Promise<void> {
  await db.run('DELETE FROM automation_runs WHERE automation_id = ?', [automationId])
}

/**
 * Called after an automation is created or changed — its actions may name a folder the
 * local computer must be allowed to work in (hub computer-project-sync, M6).
 */
let automationWritten: (() => void) | null = null
export function setAutomationWrittenListener(fn: (() => void) | null): void {
  automationWritten = fn
}

export async function createAutomation(
  ...args: Parameters<typeof createAutomationRow>
): ReturnType<typeof createAutomationRow> {
  const created = await createAutomationRow(...args)
  automationWritten?.()
  signalAutomationsChanged()
  return created
}

export async function updateAutomation(
  ...args: Parameters<typeof updateAutomationRow>
): ReturnType<typeof updateAutomationRow> {
  const updated = await updateAutomationRow(...args)
  automationWritten?.()
  signalAutomationsChanged()
  return updated
}
