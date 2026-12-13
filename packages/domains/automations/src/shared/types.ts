// -- Trigger --

export type TriggerType =
  | 'task_status_change'
  | 'task_created'
  | 'task_archived'
  | 'task_tag_changed'
  | 'recurring'
  | 'cron'
  | 'manual'

export interface TriggerConfig {
  type: TriggerType
  params: Record<string, unknown>
}

// -- Condition --

export type ConditionType = 'task_property'

export interface ConditionConfig {
  type: ConditionType
  params: Record<string, unknown>
}

// -- Action --

export type ActionType = 'run_command' | 'ai' | 'set_task_status' | 'create_task'

export interface ActionConfig {
  type: ActionType
  params: Record<string, unknown>
}

export interface RunCommandActionParams {
  command: string
  cwd?: string
}

/**
 * AI action — run a configured AI provider in headless mode w/ a prompt.
 * `provider` is an agent id (e.g. 'claude-code'); engine reads that
 * row's `headless_command` template to build the non-interactive invocation.
 */
export interface AiActionParams {
  provider: string
  prompt: string
  flags?: string
  cwd?: string
}

// -- Automation --

export interface Automation {
  id: string
  project_id: string
  task_id?: string | null
  name: string
  description: string | null
  enabled: boolean
  trigger_config: TriggerConfig
  conditions: ConditionConfig[]
  actions: ActionConfig[]
  run_count: number
  last_run_at: string | null
  next_run_at?: string | null
  catchup_on_start: boolean
  sort_order: number
  created_at: string
  updated_at: string
}

export interface AutomationRun {
  id: string
  automation_id: string
  trigger_event: unknown
  status: 'running' | 'success' | 'error' | 'skipped'
  error: string | null
  duration_ms: number | null
  started_at: string
  completed_at: string | null
}

// -- Inputs --

export interface CreateAutomationInput {
  project_id: string
  task_id?: string | null
  name: string
  description?: string
  trigger_config: TriggerConfig
  conditions?: ConditionConfig[]
  actions: ActionConfig[]
  catchup_on_start?: boolean
}

export interface UpdateAutomationInput {
  id: string
  task_id?: string | null
  name?: string
  description?: string
  enabled?: boolean
  trigger_config?: TriggerConfig
  conditions?: ConditionConfig[]
  actions?: ActionConfig[]
  sort_order?: number
  catchup_on_start?: boolean
}

// -- Events --

export interface AutomationEvent {
  type: TriggerType
  taskId?: string
  projectId?: string
  oldStatus?: string
  newStatus?: string
  tagIds?: string[]
  cronExpression?: string
  automationId?: string
  depth?: number
  /** True when this event was synthesized by runCatchup() to replay a missed cron fire. */
  catchup?: boolean
  scheduledFor?: string
  occurrence?: string
}

// -- DB row (raw from SQLite, JSON not yet parsed) --

export interface AutomationRow {
  id: string
  project_id: string
  task_id?: string | null
  name: string
  description: string | null
  enabled: number
  trigger_config: string
  conditions: string | null
  actions: string
  run_count: number
  last_run_at: string | null
  catchup_on_start: number
  recurrence_since?: string | null
  recurrence_cursor?: string | null
  sort_order: number
  created_at: string
  updated_at: string
}

export function parseAutomationRow(row: AutomationRow): Automation {
  return {
    ...row,
    enabled: row.enabled === 1,
    catchup_on_start: row.catchup_on_start === 1,
    trigger_config: JSON.parse(row.trigger_config),
    conditions: row.conditions ? JSON.parse(row.conditions) : [],
    actions: JSON.parse(row.actions)
  }
}
