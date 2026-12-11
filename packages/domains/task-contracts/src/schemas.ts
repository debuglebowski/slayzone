import { z } from 'zod'
import type { TaskStatus } from './types'

// Status keys are project-defined at runtime.
export const taskStatusEnum = z.string().min(1)

// Priority 1-5
export const prioritySchema = z.number().int().min(1).max(5)

// Estimate points 1-16: every value of every scale (projects-contracts `estimates.ts`,
// whose ESTIMATE_MAX this mirrors). Whether it is on the project's scale is the
// caller's check (`parseEstimateInput`); a scale switch keeps old values.
export const estimateSchema = z.number().int().min(1).max(16)

/** Who sets a task's estimate (`EstimateSource`). */
export const estimateSourceSchema = z.enum(['user', 'agent'])

/** Minutes an agent says it works alone after your answer (`next_run_minutes`): up to a day. */
export const nextRunMinutesSchema = z.number().int().min(1).max(1440)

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
