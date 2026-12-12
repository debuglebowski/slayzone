import { currentTurnTimeEstimateChip, type Task } from '@slayzone/task-contracts'
import { cn, useNow } from '@slayzone/ui'

/**
 * The agent's current turn time estimate as a card / row shows it: `turn ~12m left`,
 * counting down each half minute, `turn +3m over` once past. Nothing while unset.
 */
export function TaskTurnTimeEstimateChip({
  task,
  className
}: {
  task: Pick<Task, 'current_turn_time_estimate_at'>
  className?: string
}): React.JSX.Element | null {
  const endsAt = task.current_turn_time_estimate_at
  if (endsAt == null) return null
  return <Countdown endsAt={endsAt} className={className} />
}

function Countdown({
  endsAt,
  className
}: {
  endsAt: number
  className?: string
}): React.JSX.Element | null {
  const now = useNow(30_000)
  const chip = currentTurnTimeEstimateChip(endsAt, now)
  if (!chip) return null
  return (
    <span
      data-testid="task-current-turn-time-estimate"
      data-overdue={chip.overdue || undefined}
      title={chip.title}
      className={cn(
        'flex shrink-0 items-center text-[10px] font-medium tabular-nums whitespace-nowrap',
        chip.overdue ? 'text-warning' : 'text-info',
        className
      )}
    >
      {chip.text}
    </span>
  )
}
