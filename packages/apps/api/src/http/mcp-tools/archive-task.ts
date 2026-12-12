import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { archiveTaskOp } from '@slayzone/task/server'
import { ArchiveTaskInput } from '@slayzone/task-contracts'
import { NOOP_TASK_BUS } from '../rest-api/types'
import type { McpToolsDeps } from './types'
import { completionDeps } from '../task-completion-guard'

export function registerArchiveTaskTool(server: McpServer, deps: McpToolsDeps): void {
  server.tool(
    'archive_task',
    'Archive a task (hides from kanban, preserves in DB). Accepts a task id. In task terminals, source from $SLAYZONE_TASK_ID.',
    {
      ...ArchiveTaskInput.shape,
      id: ArchiveTaskInput.shape.id.optional()
    },
    // Shown to people in MCP clients (the Claude app's tool permissions), and how a
    // client decides what to ask before calling (MCP tool annotations).
    {
      title: 'Archive task',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    async ({ id }) => {
      if (!id) {
        return {
          content: [
            {
              type: 'text' as const,
              text: 'No task ID available. Pass id (from $SLAYZONE_TASK_ID).'
            }
          ],
          isError: true
        }
      }
      let archived
      try {
        archived = await archiveTaskOp(deps.db, id, {
          ipcMain: deps.taskBus ?? NOOP_TASK_BUS,
          onMutation: deps.notifyRenderer,
          // Archiving closes the task's tab (`archiveTasksOp`).
          closeTaskTab: completionDeps(deps).closeTaskTab
        })
      } catch (err) {
        return {
          content: [{ type: 'text' as const, text: (err as Error).message }],
          isError: true
        }
      }
      if (!archived) {
        return {
          content: [{ type: 'text' as const, text: `Task ${id} not found` }],
          isError: true
        }
      }
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(archived, null, 2)
          }
        ]
      }
    }
  )
}
