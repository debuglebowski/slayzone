import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { McpToolsDeps } from './types'

export function registerGetCurrentTaskIdTool(server: McpServer, deps: McpToolsDeps): void {
  server.tool(
    'get_current_task_id',
    'Preferred first step before other task tools. Returns the current task ID. Pass task_id explicitly (recommended from local $SLAYZONE_TASK_ID env var in task terminals).',
    {
      task_id: z
        .string()
        .optional()
        .describe('Optional explicit task ID (recommended: pass $SLAYZONE_TASK_ID)')
    },
    // Shown to people in MCP clients (the Claude app's tool permissions), and how a
    // client decides what to ask before calling (MCP tool annotations).
    {
      title: 'Get current task',
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false
    },
    async ({ task_id }) => {
      if (!task_id) {
        return {
          content: [
            {
              type: 'text' as const,
              text: 'No current task ID available. Pass task_id (from $SLAYZONE_TASK_ID).'
            }
          ],
          isError: true
        }
      }

      const exists = (await deps.db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(task_id)) as
        | { 1: number }
        | undefined
      if (!exists) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `Task ${task_id} not found`
            }
          ],
          isError: true
        }
      }

      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify({ task_id }, null, 2)
          }
        ]
      }
    }
  )
}
