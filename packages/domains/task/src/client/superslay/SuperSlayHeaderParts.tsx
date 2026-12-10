import type { ReactNode } from 'react'
import { AppWindow, Bot, ChartGantt, History, LayoutList } from 'lucide-react'
import type { SuperSlayPanel } from '@slayzone/tabs-state'
import { cn } from '@slayzone/ui'
import { SuperSlayTip } from './SuperSlayTip'

/** The panel toggles in the header, the single key of each, and what the panel holds. */
export const PANEL_TOGGLES: ReadonlyArray<{
  panel: SuperSlayPanel
  label: string
  keyHint: string
  /** The toggle's tip, after Show / Hide the … panel. */
  holds: string
  icon: ReactNode
}> = [
  {
    panel: 'queue',
    label: 'Queue',
    keyHint: 'Q',
    holds: 'the tasks waiting on you, in order',
    icon: <LayoutList className="size-4 text-chart-2" />
  },
  {
    panel: 'task',
    label: 'Task',
    keyHint: 'T',
    holds: 'the whole page of the task you’re on',
    icon: <AppWindow className="size-4 text-info" />
  },
  {
    panel: 'agent',
    label: 'Agent',
    keyHint: 'G',
    holds: 'the agent of a task you pick, your orchestrator say',
    icon: <Bot className="size-4 text-agent" />
  },
  {
    panel: 'timeline',
    label: 'Timeline',
    keyHint: 'L',
    holds: 'your projects’ tasks over time',
    icon: <ChartGantt className="size-4 text-chart-4" />
  },
  {
    panel: 'history',
    label: 'History',
    keyHint: 'E',
    holds: 'what you did this session and before, with undo',
    icon: <History className="size-4 text-chart-5" />
  }
]

/** A panel toggle's look, on or off. */
export const panelToggleClass = (on: boolean): string =>
  cn(
    'relative grid size-7 shrink-0 place-items-center rounded-md border transition-colors active:translate-y-px',
    on
      ? 'border-ring/55 bg-surface-3 text-foreground'
      : 'border-transparent bg-surface-1 text-muted-foreground hover:bg-surface-2 hover:text-foreground'
  )

/** One of the header's counts: an icon, the value, and words after it. */
export function Stat({
  icon,
  value,
  label,
  tone = 'text-foreground',
  tip,
  testId
}: {
  icon: ReactNode
  value: ReactNode
  /** Words after the value; none: the value alone. */
  label?: string
  tone?: string
  /** What the count is, on hover; none: inside a control with a tip of its own. */
  tip?: string
  testId?: string
}): React.JSX.Element {
  const stat = (
    <span className="flex items-center gap-1.5 whitespace-nowrap" data-testid={testId}>
      {icon}
      <b className={cn('font-medium tabular-nums', tone)} data-testid={testId && `${testId}-value`}>
        {value}
      </b>
      {label}
    </span>
  )
  return tip ? <SuperSlayTip tip={tip}>{stat}</SuperSlayTip> : stat
}

export function Dot(): React.JSX.Element {
  return <span aria-hidden className="mx-2 size-1 shrink-0 rounded-full bg-muted-foreground/30" />
}
