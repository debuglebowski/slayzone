import {
  nextTurnMinutes,
  SMART_INPUT_LABELS,
  smartContextOf,
  smartSize,
  smartWhy,
  type SmartSize,
  type SmartWhy,
  type SmartWhyKey,
  type SuperSlayFacts,
  type SuperSlaySort,
  type WaitingTask
} from '@slayzone/tabs-state'
import { nextTurnTimeEstimateChip, type Task } from '@slayzone/task-contracts'
import { cn } from '@slayzone/ui'

/** What a queue row shows of the Smart rule: why it is where it is, its size, its Next run. */
export interface SmartChips {
  why: SmartWhy
  size: SmartSize
  /** The task has no estimate: its size is the M Smart assumes. */
  sizeAssumed: boolean
  /** An agent (not a person) set the estimate. */
  sizeByAgent: boolean
  nextTurn: { minutes: number; stated: boolean } | null
}

/**
 * Each waiting task's Smart chips, while the order has a Smart rule; null without one
 * (the rows show none).
 */
export function smartChipsOf(
  sorts: readonly SuperSlaySort[],
  facts: SuperSlayFacts
): ((w: WaitingTask<Task>) => SmartChips) | null {
  const rule = sorts.find((r) => r.field === 'smart')
  if (!rule?.weights) return null
  const weights = rule.weights
  const ctx = smartContextOf(facts)
  return (w) => ({
    why: smartWhy(weights, w, ctx),
    size: smartSize(w.task.task_size_estimate),
    sizeAssumed: w.task.task_size_estimate == null,
    sizeByAgent: w.task.task_size_estimate_source === 'agent',
    nextTurn: nextTurnMinutes(w, ctx)
  })
}

const WHY_TONE: Record<SmartWhyKey, string> = {
  fits: 'bg-warning/15 text-warning',
  quick: 'bg-success/15 text-success',
  unblocks: 'bg-info/15 text-info',
  importance: 'bg-destructive/15 text-destructive',
  waited: 'bg-muted text-muted-foreground'
}

/** The breakdown a row's tooltip reads: "Importance 40% · Quick 35% · …". */
export function smartBreakdown(c: SmartChips): string {
  const parts = c.why.shares
    .filter((s) => s.share > 0)
    .map((s) => `${SMART_INPUT_LABELS[s.input]} ${Math.round(s.share * 100)}%`)
  const size = `size ${c.size}${c.sizeAssumed ? ' (assumed)' : c.sizeByAgent ? ' (agent)' : ''}`
  return [
    `Smart: ${parts.join(' · ') || 'no score'}`,
    size,
    c.why.tired && 'tired: quick ones first'
  ]
    .filter(Boolean)
    .join(' · ')
}

/** A row's Smart chips: next turn time estimate, size, and why it is here. */
export function SmartChipRow({ chips }: { chips: SmartChips }): React.JSX.Element {
  const { why, size, sizeAssumed, sizeByAgent, nextTurn } = chips
  const nextTurnChip = nextTurnTimeEstimateChip(nextTurn?.minutes)
  return (
    <>
      {nextTurnChip && nextTurn && (
        <span
          data-testid="superslay-chip-next-turn"
          title={
            nextTurn.stated
              ? `${nextTurnChip.title} (stated by its agent)`
              : `${nextTurnChip.title} (guessed from its task size)`
          }
          className={cn(
            'shrink-0 text-[11px] tabular-nums whitespace-nowrap text-info',
            !nextTurn.stated && 'opacity-60'
          )}
        >
          {nextTurnChip.text}
        </span>
      )}
      <span
        data-testid="superslay-chip-size"
        data-size={size}
        className={cn(
          'shrink-0 rounded border border-border px-1 text-[10px] leading-4 text-muted-foreground',
          sizeAssumed && 'border-dashed opacity-60'
        )}
      >
        {size}
        {sizeByAgent && <span className="ml-0.5 text-primary">✦</span>}
      </span>
      <span
        data-testid="superslay-chip-why"
        data-why={why.key}
        className={cn(
          'shrink-0 rounded px-1.5 text-[10px] leading-4 whitespace-nowrap',
          WHY_TONE[why.key]
        )}
      >
        {why.label}
      </span>
    </>
  )
}
