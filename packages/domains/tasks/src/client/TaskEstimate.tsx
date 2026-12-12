import { createContext, useContext } from 'react'
import { Triangle } from 'lucide-react'
import {
  formatEstimate,
  parseEstimateScale,
  type EstimateScale,
  type Project
} from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import { cn } from '@slayzone/ui'

/**
 * Task estimates on a board (projects-contracts estimates.ts). A board may hold
 * several projects' tasks (a view), each on its own project's scale, so cards and
 * headers read the scale by the task's project from {@link EstimateScalesProvider}.
 */

type EstimateScales = ReadonlyMap<string, EstimateScale>

const EstimateScalesContext = createContext<EstimateScales>(new Map())

/** Each project with estimates on, by id, with its scale. */
export function estimateScalesOf(projects: readonly Project[] | undefined): EstimateScales {
  const out = new Map<string, EstimateScale>()
  for (const p of projects ?? []) {
    const scale = parseEstimateScale(p.estimate_scale)
    if (scale) out.set(p.id, scale)
  }
  return out
}

export function EstimateScalesProvider({
  projects,
  children
}: {
  projects: readonly Project[] | undefined
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <EstimateScalesContext.Provider value={estimateScalesOf(projects)}>
      {children}
    </EstimateScalesContext.Provider>
  )
}

/**
 * Total points of `tasks` on projects with estimates on; null when none of them is
 * (the header shows no total, as for a board without estimates).
 */
export function estimateTotalOf(
  tasks: readonly Pick<Task, 'project_id' | 'task_size_estimate'>[],
  scales: EstimateScales
): number | null {
  let total: number | null = null
  for (const t of tasks) {
    if (!scales.has(t.project_id)) continue
    total = (total ?? 0) + (t.task_size_estimate ?? 0)
  }
  return total
}

/** The task's estimate as a card shows it; nothing when unset or estimates are off. */
export function TaskEstimateChip({
  task,
  className
}: {
  task: Pick<Task, 'project_id' | 'task_size_estimate'>
  className?: string
}): React.JSX.Element | null {
  const scales = useContext(EstimateScalesContext)
  const label = formatEstimate(scales.get(task.project_id), task.task_size_estimate)
  if (!label) return null
  return (
    <span
      data-testid="task-estimate"
      title={`Task size estimate: ${label}`}
      className={cn(
        'flex shrink-0 items-center gap-0.5 text-[10px] font-medium text-muted-foreground',
        className
      )}
    >
      <Triangle className="size-2.5" aria-hidden />
      {label}
    </span>
  )
}

/** Whether the card shows an estimate chip (its row is laid out only when needed). */
export function useShowsEstimate(task: Pick<Task, 'project_id' | 'task_size_estimate'>): boolean {
  const scales = useContext(EstimateScalesContext)
  return formatEstimate(scales.get(task.project_id), task.task_size_estimate) !== ''
}

/** A column's / group's total points, beside its count; nothing without estimates. */
export function EstimateTotal({
  tasks
}: {
  tasks: readonly Pick<Task, 'project_id' | 'task_size_estimate'>[]
}): React.JSX.Element | null {
  const scales = useContext(EstimateScalesContext)
  const total = estimateTotalOf(tasks, scales)
  if (total === null) return null
  return (
    <span
      data-testid="estimate-total"
      title={`Task size estimate total: ${total} points`}
      className="flex items-center gap-0.5 text-xs text-muted-foreground"
    >
      <Triangle className="size-2.5" aria-hidden />
      {total}
    </span>
  )
}
