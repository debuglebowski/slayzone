import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { unarchiveTaskOp } from '@slayzone/task/server'
import { unarchiveInputSchema } from '@slayzone/task-contracts'
import { NOOP_TASK_BUS } from '../rest-api/types'
import type { McpToolsDeps } from './types'

export function registerUnarchiveTaskTool(server: McpServer, deps: McpToolsDeps): void {
  server.tool(
    'unarchive_task',
    'Unarchive a task (restores from archive back to the kanban). Accepts a task id. In task terminals, source from $SLAYZONE_TASK_ID.',
    {
      ...unarchiveInputSchema.shape,
      id: unarchiveInputSchema.shape.id.optional()
    },
    // Shown to people in MCP clients (the Claude app's tool permissions), and how a
    // client decides what to ask before calling (MCP tool annotations).
    {
      title: 'Unarchive task',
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
      let unarchived
      try {
        unarchived = await unarchiveTaskOp(deps.db, id, {
          ipcMain: deps.taskBus ?? NOOP_TASK_BUS,
          onMutation: deps.notifyRenderer
        })
      } catch (err) {
        return {
          content: [{ type: 'text' as const, text: (err as Error).message }],
          isError: true
        }
      }
      if (!unarchived) {
        return {
          content: [{ type: 'text' as const, text: `Task ${id} not found` }],
          isError: true
        }
      }
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(unarchived, null, 2)
          }
        ]
      }
    }
  )
}
