import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { archiveManyTasksOp } from '@slayzone/task/server'
import { archiveManyInputSchema } from '@slayzone/task-contracts'
import { NOOP_TASK_BUS } from '../rest-api/types'
import type { McpToolsDeps } from './types'
import { completionDeps } from '../task-completion-guard'

export function registerArchiveManyTaskTool(server: McpServer, deps: McpToolsDeps): void {
  server.tool(
    'archive_many_task',
    'Archive many tasks at once (hides from kanban, preserves in DB). Accepts an array of task ids. Also archives sub-tasks of any given parents.',
    archiveManyInputSchema.shape,
    // Shown to people in MCP clients (the Claude app's tool permissions), and how a
    // client decides what to ask before calling (MCP tool annotations).
    {
      title: 'Archive tasks',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    async ({ ids }) => {
      try {
        await archiveManyTasksOp(deps.db, ids, {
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
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify({ archived: ids.length, ids }, null, 2)
          }
        ]
      }
    }
  )
}
