import { z } from 'zod'
import { taskSizeEstimateSchema, taskSizeEstimateSourceSchema } from '../schemas'
import type { AgentId } from '@slayzone/terminal-contracts'
import type { CreateTaskInput } from '../types'
import { TASK_INTAKES } from '../triage'

const agentIdSchema = z.string().min(1) as unknown as z.ZodType<AgentId>

export const CreateTaskInputSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  assignee: z.string().nullable().optional(),
  // A hub user, one of the project's people (T-100); `assignee` stays the external
  // system's name.
  assigneeUserId: z.string().min(1).max(200).nullable().optional(),
  status: z.string().optional(),
  priority: z.number().int().min(1).max(5).optional(),
  taskSizeEstimate: taskSizeEstimateSchema.nullable().optional(),
  taskSizeEstimateBy: taskSizeEstimateSourceSchema.optional(),
  dueDate: z.string().optional(),
  agentId: agentIdSchema.optional(),
  claudeFlags: z.string().optional(),
  codexFlags: z.string().optional(),
  cursorFlags: z.string().optional(),
  geminiFlags: z.string().optional(),
  opencodeFlags: z.string().optional(),
  parentId: z.string().optional(),
  isTemporary: z.boolean().optional(),
  repoName: z.string().nullable().optional(),
  templateId: z.string().optional(),
  externalId: z.string().nullable().optional(),
  externalProvider: z.string().nullable().optional(),
  intake: z.enum(TASK_INTAKES).optional()
}) satisfies z.ZodType<CreateTaskInput>

export type { Task as CreateTaskOutput } from '../types'
