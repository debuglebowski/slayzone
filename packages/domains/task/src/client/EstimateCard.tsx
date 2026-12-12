import type { Task } from '@slayzone/task-contracts'
import { estimateOptions, formatEstimate, type EstimateScale } from '@slayzone/projects-contracts'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@slayzone/ui'
import { useTrack } from '@slayzone/telemetry/client'
import { useMutation } from '@tanstack/react-query'
import { useTRPC } from './trpc'

const NONE = 'none'

interface EstimateCardProps {
  task: Task
  /** The task's project's scale; null = estimates off, the card hides. */
  scale: EstimateScale | null | undefined
  onUpdate: (task: Task) => void
}

/** The task's estimate on its project's scale (projects-contracts estimates.ts). */
export function EstimateCard({
  task,
  scale,
  onUpdate
}: EstimateCardProps): React.JSX.Element | null {
  const { trackTask } = useTrack()
  const trpc = useTRPC()
  const updateTask = useMutation(trpc.task.update.mutationOptions())

  if (!scale) return null
  const current = task.task_size_estimate ?? null
  const options = estimateOptions(scale)
  // A value from another scale (the project switched) stays selectable as it is.
  if (current !== null && !options.some((o) => o.value === current)) {
    options.push({ value: current, label: formatEstimate(scale, current) })
    options.sort((a, b) => a.value - b.value)
  }

  const handleChange = async (v: string): Promise<void> => {
    const estimate = v === NONE ? null : Number(v)
    trackTask(task.id, 'task_estimate_changed', { estimate: String(estimate) })
    const updated = await updateTask.mutateAsync({ id: task.id, taskSizeEstimate: estimate })
    onUpdate(updated)
  }

  return (
    <div data-testid="task-estimate-card">
      <label className="mb-1 block text-sm text-muted-foreground">Task size estimate</label>
      <Select value={current === null ? NONE : String(current)} onValueChange={handleChange}>
        <SelectTrigger className="w-full" aria-label="Task size estimate">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>No estimate</SelectItem>
          {options.map((opt) => (
            <SelectItem key={opt.value} value={String(opt.value)}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
