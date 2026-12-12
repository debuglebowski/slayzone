import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { createTaskOp } from '@slayzone/task/server'
import { z } from 'zod'
import { CreateTaskInputSchema } from '@slayzone/task-contracts'
import { resolveAgentIdAlias } from '../agent-id-alias'
import { NOOP_TASK_BUS } from '../rest-api/types'
import type { McpToolsDeps } from './types'
import { applyTaskSizeEstimateRef } from '../rest-api/tasks/estimate-ref'

export function registerCreateTaskTool(server: McpServer, deps: McpToolsDeps): void {
  server.tool(
    'create_task',
    "Create a task in a project. Requires projectId + title. Optional: description, status, priority, taskSizeEstimate (the whole task's size on the project's scale: a number, or XS-XL on a t-shirt scale), taskSizeEstimateBy ('agent' when you size it; a person's estimate is kept), dueDate, assignee (external name), assigneeUserId (a hub user in the project), agentId, parentId, *Flags, templateId, isTemporary, repoName, externalId, externalProvider, intake ('triage' to land in triage; default 'external': triage only when the project triages external tasks). Returns the created task.",
    {
      ...CreateTaskInputSchema.shape,
      taskSizeEstimate: z
        .union([z.number(), z.string()])
        .nullable()
        .optional()
        .describe(
          "The whole task's size, on the project's estimate scale: a number, or XS-XL on a t-shirt scale"
        ),
      estimate: z
        .union([z.number(), z.string()])
        .nullable()
        .optional()
        .describe('Deprecated old name of taskSizeEstimate; prefer taskSizeEstimate'),
      estimateBy: z
        .enum(['user', 'agent'])
        .optional()
        .describe('Deprecated old name of taskSizeEstimateBy; prefer taskSizeEstimateBy'),
      terminalMode: z
        .string()
        .min(1)
        .optional()
        .describe('Deprecated old name of agentId; prefer agentId')
    },
    // Shown to people in MCP clients (the Claude app's tool permissions), and how a
    // client decides what to ask before calling (MCP tool annotations).
    {
      title: 'Create task',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },
    async (rawInput) => {
      const body: Record<string, unknown> = { ...rawInput }
      const alias = resolveAgentIdAlias(body)
      if (!alias.ok) {
        return { content: [{ type: 'text' as const, text: alias.error }], isError: true }
      }
      if (typeof body.projectId === 'string') {
        const estimateFailure = await applyTaskSizeEstimateRef(deps.db, body, body.projectId)
        if (estimateFailure) {
          return {
            content: [{ type: 'text' as const, text: estimateFailure.error }],
            isError: true
          }
        }
      }
      try {
        // An agent's task comes from outside the board: triage when the project says so.
        const input = { intake: 'external' as const, ...CreateTaskInputSchema.parse(body) }
        const task = await createTaskOp(deps.db, input, {
          ipcMain: deps.taskBus ?? NOOP_TASK_BUS,
          onMutation: deps.notifyRenderer
        })
        if (!task) {
          return {
            content: [{ type: 'text' as const, text: 'Failed to create task' }],
            isError: true
          }
        }
        return { content: [{ type: 'text' as const, text: JSON.stringify(task) }] }
      } catch (err) {
        return { content: [{ type: 'text' as const, text: (err as Error).message }], isError: true }
      }
    }
  )
}
