import type { SlayzoneDb } from '@slayzone/platform'
import { readEffectiveSettingValue } from '@slayzone/settings-core/server'
import type { ProviderConfig, Task } from '@slayzone/task-contracts'
import { chatOwnsSpawnFlags } from '@slayzone/terminal-contracts'
import { taskEvents } from '../events.js'
import { getEnabledModeDefaults, maybeAutoCreateWorktree, parseTask } from './shared.js'
import { insertTaskRow } from './insert.js'

/**
 * Input for creating a task from an external integration import (Linear, GitHub, ...).
 *
 * Importer is responsible for mapping external state → local fields (status, priority,
 * assignee identity, markdown→HTML for description). The task domain owns persistence,
 * worktree provisioning, activity log, and the `task:created` event.
 *
 * Note: imports do NOT emit `db:tasks:create:done` IPC. That IPC triggers
 * `pushNewTaskToProviders` which would push imported tasks back to their source.
 */
export interface CreateImportedTaskInput {
  projectId: string
  title: string
  /** Description as HTML (importer converts markdown). Null when issue has no body. */
  descriptionHtml: string | null
  status: string
  priority: number
  assignee: string | null
  /** Source-of-truth timestamp from the external system (preserves sync skew detection). */
  externalUpdatedAt: string
  /**
   * Start acknowledged (out of Needs you): a bulk import — an integration's first sync,
   * or issues the user imports by hand. False: an issue that arrived later starts in
   * Needs you, as any new task (`insertTaskRow`).
   */
  acknowledged: boolean
}

export async function createImportedTaskOp(
  db: SlayzoneDb,
  data: CreateImportedTaskInput
): Promise<Task | null> {
  const id = crypto.randomUUID()

  // Default agent: the project's own, else the hub's (no template path for imports)
  const agentId =
    (await readEffectiveSettingValue(db, 'default_agent_id', data.projectId)) ?? 'claude-code'

  // Provider config from agents defaults
  const providerConfig: ProviderConfig = {}
  for (const row of await getEnabledModeDefaults(db)) {
    // Claude chat's pills own its spawn flags — no default flags seeded.
    providerConfig[row.id] = chatOwnsSpawnFlags(row.id) ? {} : { flags: row.default_flags ?? '' }
  }

  const initialTask = await insertTaskRow(db, {
    id,
    projectId: data.projectId,
    parentId: null,
    title: data.title,
    description: data.descriptionHtml,
    descriptionFormat: 'html',
    assignee: data.assignee,
    status: data.status,
    priority: data.priority,
    dueDate: null,
    agentId,
    providerConfig,
    isTemporary: false,
    repoName: null,
    dangerouslySkipPermissions: false,
    panelVisibility: null,
    panelSizes: null,
    browserTabs: null,
    webPanelUrls: null,
    updatedAt: data.externalUpdatedAt,
    acknowledged: data.acknowledged
  })

  if (!initialTask) return null

  await maybeAutoCreateWorktree(db, id, data.projectId, data.title, null)

  const row = await db.get<Record<string, unknown>>('SELECT * FROM tasks WHERE id = ?', [id])
  const task = parseTask(row)
  if (task) {
    taskEvents.emit('task:created', { taskId: id, projectId: data.projectId })
    // No db:tasks:create:done emit — prevents push-back loop to source provider.
  }
  return task
}
