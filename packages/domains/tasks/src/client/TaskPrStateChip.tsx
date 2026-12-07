import type { PrPhase } from '@slayzone/task-contracts'

/**
 * The card's mark for a task's PR phase (`task.pr_state`, set by the hub's PR
 * watcher): ✅ when approved, a flag when closed without merging — the two phases
 * that, by default, leave the card where it is. The others move the card instead.
 */
const CHIP: Partial<Record<PrPhase, { text: string; title: string; className: string }>> = {
  approved: {
    text: '✅ Approved',
    title: 'Pull request approved',
    className: 'text-success ring-success/60'
  },
  closed: {
    text: 'PR closed',
    title: 'Pull request closed without merging',
    className: 'text-destructive ring-destructive/60'
  }
}

export function showsPrStateChip(state: PrPhase | null | undefined): boolean {
  return !!state && !!CHIP[state]
}

export function TaskPrStateChip({ state }: { state: PrPhase | null | undefined }) {
  const chip = state ? CHIP[state] : undefined
  if (!chip) return null
  return (
    <span
      className={`shrink-0 h-5 rounded-full ring-1 px-2 text-[10px] font-medium leading-none flex items-center ${chip.className}`}
      title={chip.title}
      data-testid="task-pr-state"
      data-state={state}
    >
      {chip.text}
    </span>
  )
}
