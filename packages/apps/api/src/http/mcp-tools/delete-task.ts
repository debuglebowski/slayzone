import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { deleteTaskOp } from '@slayzone/task/server'
import { deleteTaskInputSchema } from '@slayzone/task-contracts'
import { NOOP_TASK_BUS } from '../rest-api/types'
import type { McpToolsDeps } from './types'

export function registerDeleteTaskTool(server: McpServer, deps: McpToolsDeps): void {
  server.tool(
    'delete_task',
    'Permanently erase a task and its SlayZone content, with no undo. Accepts a task id. In task terminals, source from $SLAYZONE_TASK_ID. Fails if the task is linked to an external provider. Reports any incomplete computer/file cleanup.',
    {
      ...deleteTaskInputSchema.shape,
      id: deleteTaskInputSchema.shape.id.optional()
    },
    // Shown to people in MCP clients (the Claude app's tool permissions), and how a
    // client decides what to ask before calling (MCP tool annotations).
    {
      title: 'Delete task',
      readOnlyHint: false,
      destructiveHint: true,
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

      let result
      try {
        result = await deleteTaskOp(deps.db, id, {
          ipcMain: deps.taskBus ?? NOOP_TASK_BUS,
          onMutation: deps.notifyRenderer
        })
      } catch (err) {
        return {
          content: [{ type: 'text' as const, text: (err as Error).message }],
          isError: true
        }
      }

      if (result === false) {
        return {
          content: [{ type: 'text' as const, text: `Task ${id} not found` }],
          isError: true
        }
      }

      if (typeof result === 'object' && 'blocked' in result) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `Task ${id} cannot be deleted: linked to an external provider. Unlink first.`
            }
          ],
          isError: true
        }
      }
      if (typeof result === 'object' && 'incomplete' in result) {
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({ id, deleted: false, erasure: result.erasure })
            }
          ],
          isError: true
        }
      }

      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify({ id: id, deleted: true }, null, 2)
          }
        ]
      }
    }
  )
}
