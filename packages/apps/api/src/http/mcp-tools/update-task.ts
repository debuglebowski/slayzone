import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { updateOrCompleteTaskOp } from '@slayzone/task/server'
import { isKnownStatus, isTerminalStatus } from '@slayzone/projects-contracts'
import { getProjectColumns, getAllowedStatusesText } from './shared'
import { NOOP_TASK_BUS } from '../rest-api/types'
import type { McpToolsDeps } from './types'
import { completionDeps, completionRefusal } from '../task-completion-guard'
import { applyTaskSizeEstimateRef } from '../rest-api/tasks/estimate-ref'

export function registerUpdateTaskTool(server: McpServer, deps: McpToolsDeps): void {
  server.tool(
    'update_task',
    "Update a task's details (title, description, status, priority, task size estimate, task progress, turn time estimates, assignee, due date). Prefer calling get_current_task_id first, then pass that as task_id. In task terminals, you can source task_id from local $SLAYZONE_TASK_ID.",
    {
      task_id: z
        .string()
        .optional()
        .describe('The task ID to update (read from $SLAYZONE_TASK_ID env var)'),
      title: z.string().optional().describe('New title'),
      description: z.string().nullable().optional().describe('New description (null to clear)'),
      status: z.string().optional().describe('New status'),
      priority: z.number().min(1).max(5).optional().describe('Priority 1-5 (1=highest)'),
      task_size_estimate: z
        .union([z.number(), z.string()])
        .nullable()
        .optional()
        .describe(
          "The whole task's size, on the project's estimate scale: a number, or XS-XL on a t-shirt scale (null to clear)"
        ),
      task_size_estimate_by: z
        .enum(['user', 'agent'])
        .optional()
        .describe("Who sets task_size_estimate: 'agent' when you size it (a person's is kept)"),
      estimate: z
        .union([z.number(), z.string()])
        .nullable()
        .optional()
        .describe('Deprecated old name of task_size_estimate; prefer task_size_estimate'),
      task_progress: z
        .number()
        .int()
        .min(0)
        .max(100)
        .optional()
        .describe('Share of the whole task done, 0-100'),
      current_turn_time_estimate_minutes: z
        .number()
        .int()
        .min(1)
        .max(1440)
        .nullable()
        .optional()
        .describe('Minutes until your current turn ends (null to clear)'),
      next_turn_time_estimate_minutes: z
        .number()
        .int()
        .min(1)
        .max(1440)
        .nullable()
        .optional()
        .describe(
          'Minutes your next turn takes once the user answers; set just before you wait (null to clear)'
        ),
      assignee: z.string().nullable().optional().describe('Assignee name (null to clear)'),
      assignee_user_id: z
        .string()
        .nullable()
        .optional()
        .describe('Hub user id to assign (null to clear); on a hub with login'),
      due_date: z.string().nullable().optional().describe('Due date ISO string (null to clear)'),
      parent_id: z
        .string()
        .nullable()
        .optional()
        .describe(
          'Reparent task. String = new parent id (must be in same project, no cycles, not archived). null = detach to root.'
        ),
      close: z.boolean().optional().describe('Close the task tab in the UI'),
      force: z
        .boolean()
        .optional()
        .describe(
          'With a done/canceled status: complete even while an agent of the task is mid-reply (yours included). Completion stops every agent of the task.'
        )
    },
    // Shown to people in MCP clients (the Claude app's tool permissions), and how a
    // client decides what to ask before calling (MCP tool annotations).
    {
      title: 'Update task',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    async ({
      task_id,
      due_date,
      parent_id,
      close,
      force,
      assignee_user_id,
      estimate: legacyEstimate,
      task_size_estimate,
      task_size_estimate_by,
      task_progress,
      current_turn_time_estimate_minutes,
      next_turn_time_estimate_minutes,
      ...fields
    }) => {
      const estimate = task_size_estimate !== undefined ? task_size_estimate : legacyEstimate
      if (!task_id) {
        return {
          content: [
            {
              type: 'text' as const,
              text: 'No task ID available. Pass task_id (from $SLAYZONE_TASK_ID).'
            }
          ],
          isError: true
        }
      }

      if (fields.status !== undefined) {
        const taskRow = (await deps.db
          .prepare('SELECT project_id FROM tasks WHERE id = ?')
          .get(task_id)) as { project_id: string } | undefined
        if (!taskRow) {
          return {
            content: [{ type: 'text' as const, text: `Task ${task_id} not found` }],
            isError: true
          }
        }

        const projectColumns = await getProjectColumns(deps.db, taskRow.project_id)
        if (!isKnownStatus(fields.status, projectColumns)) {
          const allowed = getAllowedStatusesText(projectColumns)
          return {
            content: [
              {
                type: 'text' as const,
                text: `Unknown status "${fields.status}" for task ${task_id}. Allowed statuses: ${allowed}.`
              }
            ],
            isError: true
          }
        }
        if (isTerminalStatus(fields.status, projectColumns)) {
          const refusal = await completionRefusal(deps.taskAgents, task_id, {
            force: force === true,
            forceHint: 'Pass force: true to complete anyway.'
          })
          if (refusal) {
            return { content: [{ type: 'text' as const, text: refusal }], isError: true }
          }
        }
      }

      // The task size estimate is on the scale of the task's project.
      const estimateBody: Record<string, unknown> = { taskSizeEstimate: estimate }
      if (estimate !== undefined) {
        const taskRow = (await deps.db
          .prepare('SELECT project_id FROM tasks WHERE id = ?')
          .get(task_id)) as { project_id: string } | undefined
        if (!taskRow) {
          return {
            content: [{ type: 'text' as const, text: `Task ${task_id} not found` }],
            isError: true
          }
        }
        const failure = await applyTaskSizeEstimateRef(deps.db, estimateBody, taskRow.project_id)
        if (failure) {
          return { content: [{ type: 'text' as const, text: failure.error }], isError: true }
        }
      }

      let updated
      try {
        // Into a completed column: the "mark done" path, its tab closed (guarded above).
        updated = await updateOrCompleteTaskOp(
          deps.db,
          {
            id: task_id,
            ...fields,
            taskSizeEstimate: estimateBody.taskSizeEstimate as number | null | undefined,
            taskSizeEstimateBy: task_size_estimate_by,
            taskProgress: task_progress,
            currentTurnTimeEstimateMinutes: current_turn_time_estimate_minutes,
            nextTurnTimeEstimateMinutes: next_turn_time_estimate_minutes,
            dueDate: due_date,
            parentId: parent_id,
            assigneeUserId: assignee_user_id
          },
          // The op names the task's row: clients patch it, no full board reload.
          {
            ipcMain: deps.taskBus ?? NOOP_TASK_BUS,
            onMutation: deps.notifyRenderer,
            ...completionDeps(deps)
          },
          { force: true }
        )
      } catch (err) {
        return { content: [{ type: 'text' as const, text: (err as Error).message }], isError: true }
      }
      if (!updated) {
        return {
          content: [{ type: 'text' as const, text: `Task ${task_id} not found` }],
          isError: true
        }
      }
      if (close) {
        deps.menu?.emit('close-task', task_id)
        deps.legacyBroadcast?.('app:close-task', task_id) // slice 5: drop legacy send
      }
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(updated, null, 2)
          }
        ]
      }
    }
  )
}
