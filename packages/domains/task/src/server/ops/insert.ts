import type { SlayzoneDb } from '@slayzone/platform'
import { currentSecurityContext } from '@slayzone/platform/security-log'
import type { TaskSizeEstimateSource, ProviderConfig, Task } from '@slayzone/task-contracts'
import { ensureMainTab } from '@slayzone/task-terminals/server'
import { buildTaskCreatedEvents } from '../history.js'
import { assertAssigneeInProject, parseTask } from './shared.js'
// Loads the TxnRegistry augmentation that types this file's `db.namedTxn` calls.
import type {} from '../task-txns.js'

export interface TaskAutomationOrigin {
  id: string
  occurrenceKey: string
  tagIds: string[]
}

export interface TaskRowData {
  automationOrigin?: TaskAutomationOrigin
  id: string
  projectId: string
  parentId: string | null
  title: string
  description: string | null
  descriptionFormat: 'markdown' | 'html'
  assignee: string | null
  /**
   * The hub user assigned (T-100). Must be one of the project's people (its owner or
   * a member), else the insert is refused (`InvalidTaskUpdateError`).
   */
  assigneeUserId?: string | null
  status: string
  priority: number
  /** Task size estimate points (`taskSizeEstimateSchema`). Omitted: none. */
  taskSizeEstimate?: number | null
  /** Who set the task size estimate; omitted with one: a person. */
  taskSizeEstimateSource?: TaskSizeEstimateSource | null
  dueDate: string | null
  agentId: string
  providerConfig: ProviderConfig
  isTemporary: boolean
  repoName: string | null
  dangerouslySkipPermissions: boolean
  panelVisibility: string | null
  panelSizes: string | null
  /** The panel layout (serialized TaskLayout). Omitted: NULL, derived from the legacy columns. */
  panelLayout?: string | null
  browserTabs: string | null
  webPanelUrls: string | null
  /**
   * Identity in the system this task came from, and that system's name. Part of
   * the INSERT rather than a follow-up UPDATE: they are two thirds of the
   * `idx_tasks_external_dedup` unique index, so a row must never be visible in a
   * state where its external identity is missing. `slay tasks create
   * --external-id` used to patch them in afterwards, which meant the hub emitted
   * no change for the identity and subscribed clients showed the task without it.
   */
  externalId?: string | null
  externalProvider?: string | null
  /** Override updated_at (ISO string from external source). When null, SQL `datetime('now')` is used. */
  updatedAt?: string | null
  /** Board position. Omitted: the column default (0). */
  order?: number | null
  /** Who created it. Omitted: the request's acting user, else the project's owner. */
  createdByUserId?: string | null
  /**
   * Start acknowledged: out of Needs you (an integration's bulk import). Omitted: a new
   * task starts unacknowledged and untouched — in Needs you until the user acknowledges
   * it or its agent runs a real turn (`agentGroup`, @slayzone/task-contracts).
   */
  acknowledged?: boolean
}

const INSERT_SQL = `
  INSERT INTO tasks (
    id, project_id, parent_id, title, description, description_format, assignee, assignee_user_id,
    status, priority, due_date, agent_id, provider_config,
    claude_flags, codex_flags, cursor_flags, gemini_flags, opencode_flags,
    is_temporary, repo_name,
    dangerously_skip_permissions, panel_visibility, panel_sizes, panel_layout, browser_tabs,
    web_panel_urls, external_id, external_provider,
    updated_at, "order", created_by_user_id, task_size_estimate, task_size_estimate_source, acknowledged, untouched,\n    created_by_automation_id, automation_occurrence_key
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
    COALESCE(?, datetime('now')), COALESCE(?, 0),
    COALESCE(?, (SELECT owner_user_id FROM projects WHERE id = ?)), ?, ?, ?, ?, ?, ?)
`

/**
 * Canonical task INSERT seam. All task-creation paths (in-app, importers, MCP,
 * REST + MCP subtasks) route through here. A new task starts unacknowledged and
 * untouched (in Needs you) unless the caller says `acknowledged`. Atomically inserts row + records `task.created` activity event
 * via the `task:insert-row` named transaction (runs inside the DB worker).
 *
 * Also writes the task's main terminal tab row with `agent_state = 'new'`.
 *
 * Caller responsible for: post-insert hooks (worktree provisioning, events, IPC).
 */
export async function insertTaskRow(db: SlayzoneDb, row: TaskRowData): Promise<Task | null> {
  if (row.assigneeUserId) await assertAssigneeInProject(db, row.projectId, row.assigneeUserId)
  const insertParams: unknown[] = [
    row.id,
    row.projectId,
    row.parentId,
    row.title,
    row.description,
    row.descriptionFormat,
    row.assignee,
    row.assigneeUserId ?? null,
    row.status,
    row.priority,
    row.dueDate,
    row.agentId,
    JSON.stringify(row.providerConfig),
    row.providerConfig['claude-code']?.flags ?? '',
    row.providerConfig['codex']?.flags ?? '',
    row.providerConfig['cursor-agent']?.flags ?? '',
    row.providerConfig['gemini']?.flags ?? '',
    row.providerConfig['opencode']?.flags ?? '',
    row.isTemporary ? 1 : 0,
    row.repoName,
    row.dangerouslySkipPermissions ? 1 : 0,
    row.panelVisibility,
    row.panelSizes,
    row.panelLayout ?? null,
    row.browserTabs,
    row.webPanelUrls,
    row.externalId ?? null,
    // A provider without an id names nothing — and would make the dedup index
    // key on a half-populated tuple.
    row.externalId ? (row.externalProvider ?? null) : null,
    row.updatedAt ?? null,
    row.order ?? null,
    // Who created it (T-100: a private task is its creator's): the acting user of
    // the request (tRPC, REST and MCP all carry one), else the project's owner — the
    // hub itself (an automation, an import) acts for the project.
    row.createdByUserId ?? currentSecurityContext()?.actor ?? null,
    row.projectId,
    row.taskSizeEstimate ?? null,
    row.taskSizeEstimate == null ? null : (row.taskSizeEstimateSource ?? 'user'),
    row.acknowledged ? 1 : 0,
    row.acknowledged ? 0 : 1,
    row.automationOrigin?.id ?? null,
    row.automationOrigin?.occurrenceKey ?? null
  ]

  // Activity events are derived from the task being created; all fields the
  // builder reads (id/project_id/title/status/priority) are known up-front.
  const events = buildTaskCreatedEvents({
    id: row.id,
    project_id: row.projectId,
    title: row.title,
    status: row.status,
    priority: row.priority
  } as Task)

  await db.namedTxn('task:insert-row', {
    insertSql: INSERT_SQL,
    insertParams,
    events,
    tags: row.automationOrigin?.tagIds.length
      ? { ids: row.automationOrigin.tagIds, taskId: row.id, projectId: row.projectId }
      : undefined
  })
  // The main tab row, marked `new`: an agent that has never run. In the `auto`
  // startup mode that is what makes a new task start when opened, while an older
  // task (whose row is created lazily on open, as `stopped`) waits for Start.
  await ensureMainTab(db, row.id, row.agentId, 'new')

  const fetched = await db.get<Record<string, unknown>>('SELECT * FROM tasks WHERE id = ?', [
    row.id
  ])
  return parseTask(fetched)
}
