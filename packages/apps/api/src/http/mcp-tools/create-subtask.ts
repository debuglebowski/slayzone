import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { readEffectiveSettingValue } from '@slayzone/settings-core/server'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { insertTaskRow, InvalidTaskUpdateError, updateTask } from '@slayzone/task/server'
import { getDefaultStatus, isKnownStatus } from '@slayzone/projects-contracts'
import { getProjectColumns, getAllowedStatusesText, buildDefaultProviderConfig } from './shared'
import type { McpToolsDeps } from './types'

export function registerCreateSubtaskTool(server: McpServer, deps: McpToolsDeps): void {
  server.tool(
    'create_subtask',
    'Create a subtask under a parent task. Prefer calling get_current_task_id first, then pass that as parent_task_id. In task terminals, you can source parent_task_id from local $SLAYZONE_TASK_ID.',
    {
      parent_task_id: z
        .string()
        .optional()
        .describe('Parent task ID (recommended: pass $SLAYZONE_TASK_ID)'),
      title: z.string().describe('Subtask title'),
      description: z.string().nullable().optional().describe('Subtask description (null to clear)'),
      status: z
        .string()
        .optional()
        .describe('Initial status (default: first non-terminal project status)'),
      priority: z
        .number()
        .min(1)
        .max(5)
        .optional()
        .describe('Priority 1-5 (1=highest, default: 3)'),
      assignee: z.string().nullable().optional().describe('Assignee name (null to clear)'),
      assignee_user_id: z
        .string()
        .min(1)
        .max(200)
        .nullable()
        .optional()
        .describe("Hub user to assign: the project's owner or a member (null: nobody)"),
      due_date: z.string().nullable().optional().describe('Due date ISO string (null to clear)')
    },
    // Shown to people in MCP clients (the Claude app's tool permissions), and how a
    // client decides what to ask before calling (MCP tool annotations).
    {
      title: 'Create subtask',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },
    async ({
      parent_task_id,
      due_date,
      title,
      description,
      status,
      priority,
      assignee,
      assignee_user_id
    }) => {
      if (!parent_task_id) {
        return {
          content: [
            {
              type: 'text' as const,
              text: 'No parent task ID available. Pass parent_task_id (from $SLAYZONE_TASK_ID).'
            }
          ],
          isError: true
        }
      }

      const parent = (await deps.db
        .prepare('SELECT id, project_id, agent_id FROM tasks WHERE id = ?')
        .get(parent_task_id)) as
        | { id: string; project_id: string; agent_id: string | null }
        | undefined

      if (!parent) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `Parent task ${parent_task_id} not found`
            }
          ],
          isError: true
        }
      }

      const id = randomUUID()
      const agentId =
        parent.agent_id ??
        (await readEffectiveSettingValue(deps.db, 'default_agent_id', parent.project_id)) ??
        'claude-code'
      const providerConfig = await buildDefaultProviderConfig(deps.db)
      const projectColumns = await getProjectColumns(deps.db, parent.project_id)
      if (status && !isKnownStatus(status, projectColumns)) {
        const allowed = getAllowedStatusesText(projectColumns)
        return {
          content: [
            {
              type: 'text' as const,
              text: `Unknown status "${status}" for project ${parent.project_id}. Allowed statuses: ${allowed}.`
            }
          ],
          isError: true
        }
      }
      const initialStatus = status ?? getDefaultStatus(projectColumns)

      // The shared insert, so the subtask gets its `task.created` history entry. It
      // refuses an assignee outside the project (the caller's error, said as such).
      const inserted = await insertTaskRow(deps.db, {
        id,
        projectId: parent.project_id,
        parentId: parent.id,
        title,
        description: description ?? null,
        descriptionFormat: 'markdown',
        assignee: assignee ?? null,
        assigneeUserId: assignee_user_id ?? null,
        status: initialStatus,
        priority: priority ?? 3,
        dueDate: due_date ?? null,
        agentId,
        providerConfig,
        isTemporary: false,
        repoName: null,
        dangerouslySkipPermissions: false,
        panelVisibility: null,
        panelSizes: null,
        browserTabs: null,
        webPanelUrls: null
      }).catch((err: unknown) => {
        if (err instanceof InvalidTaskUpdateError) return err
        throw err
      })
      if (inserted instanceof InvalidTaskUpdateError) {
        return { content: [{ type: 'text' as const, text: inserted.message }], isError: true }
      }

      const created = await updateTask(deps.db, { id })
      if (!created) {
        return {
          content: [
            { type: 'text' as const, text: `Failed to create subtask under ${parent_task_id}` }
          ],
          isError: true
        }
      }

      // The new row (placed by its board successor) and its parent's.
      deps.notifyRenderer({ taskIds: [id, parent.id] })
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(created, null, 2)
          }
        ]
      }
    }
  )
}
