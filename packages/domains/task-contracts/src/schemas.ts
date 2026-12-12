import { z } from 'zod'
import type { TaskStatus } from './types'

// Status keys are project-defined at runtime.
export const taskStatusEnum = z.string().min(1)

// Priority 1-5
export const prioritySchema = z.number().int().min(1).max(5)

// Task size estimate points 1-16: every value of every scale (projects-contracts
// `estimates.ts`, whose ESTIMATE_MAX this mirrors). Whether it is on the project's scale
// is the caller's check (`parseEstimateInput`); a scale switch keeps old values.
export const taskSizeEstimateSchema = z.number().int().min(1).max(16)

/** Who sets a task's size estimate (`TaskSizeEstimateSource`). */
export const taskSizeEstimateSourceSchema = z.enum(['user', 'agent'])

/** An agent turn's time estimate in minutes (current or next turn): up to a day. */
export const turnTimeEstimateMinutesSchema = z.number().int().min(1).max(1440)

/** A task's progress, 0-100 % of the whole task. */
export const taskProgressSchema = z.number().int().min(0).max(100)

/**
 * Input keys from before v261's renames, and their names now. Every create/update entry
 * (tRPC, REST, MCP, the ops) still takes them, so an older CLI or app keeps working.
 */
export const LEGACY_TASK_INPUT_KEYS = {
  progress: 'taskProgress',
  estimate: 'taskSizeEstimate',
  estimateBy: 'taskSizeEstimateBy',
  nextRunMinutes: 'nextTurnTimeEstimateMinutes'
} as const

/**
 * Moves a create/update body's legacy keys (`LEGACY_TASK_INPUT_KEYS`) to their names
 * now, in place; a key given both ways keeps the new one.
 */
export function renameLegacyTaskInputKeys(body: Record<string, unknown>): void {
  for (const [legacy, now] of Object.entries(LEGACY_TASK_INPUT_KEYS)) {
    if (!(legacy in body)) continue
    if (body[now] === undefined) body[now] = body[legacy]
    delete body[legacy]
  }
}

/** `renameLegacyTaskInputKeys` on a copy. Anything not an object: as is. */
export function withTaskInputKeysRenamed<T>(input: T): T {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return input
  const raw = input as Record<string, unknown>
  if (!Object.keys(LEGACY_TASK_INPUT_KEYS).some((k) => k in raw)) return input
  const out: Record<string, unknown> = { ...raw }
  renameLegacyTaskInputKeys(out)
  return out as T
}

// Task creation schema - explicit non-optional for form
export const createTaskSchema = z.object({
  projectId: z.string().min(1, 'Project required'),
  title: z.string().min(1, 'Title required').max(200, 'Title too long'),
  description: z.string(),
  status: taskStatusEnum,
  priority: prioritySchema,
  dueDate: z.string().nullable(),
  tagIds: z.array(z.string())
})

// Task update schema
export const updateTaskSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).max(200),
  description: z.string().nullable(),
  status: taskStatusEnum,
  priority: prioritySchema,
  dueDate: z.string().nullable()
})

// Project creation schema
export const createProjectSchema = z.object({
  name: z.string().min(1, 'Name required').max(100, 'Name too long'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid hex color')
})

// Project update schema
export const updateProjectSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(100).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
})

// Form data types - explicit for forms
export interface CreateTaskFormData {
  projectId: string
  title: string
  description: string
  status: TaskStatus
  priority: number
  dueDate: string | null
  tagIds: string[]
}

export interface UpdateTaskFormData {
  id: string
  title: string
  description: string | null
  status: TaskStatus
  priority: number
  dueDate: string | null
}

export type CreateProjectFormData = z.infer<typeof createProjectSchema>
export type UpdateProjectFormData = z.infer<typeof updateProjectSchema>

// Priority options for Select
export const priorityOptions = [
  { value: 1, label: 'Urgent' },
  { value: 2, label: 'High' },
  { value: 3, label: 'Medium' },
  { value: 4, label: 'Low' },
  { value: 5, label: 'Someday' }
] as const
