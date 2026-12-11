import { useState } from 'react'
import { ArrowUpDown, ChevronDown, LayoutList, Zap, ZapOff } from 'lucide-react'
import { SUPERSLAY_ORDERS, type SuperSlayOrder, type WaitingTask } from '@slayzone/tabs-state'
import type { Task } from '@slayzone/task-contracts'
import { useTerminalStateStore } from '@slayzone/terminal'
import {
  cn,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  getTerminalStateStyle,
  TerminalProgressDot,
  useNow
} from '@slayzone/ui'
import type { SuperSlayBoard } from './useSuperSlayData'
import { SuperSlayTip } from './SuperSlayTip'
import { SmartChipRow, smartBreakdown, type SmartChips } from './smartChips'

/** What each section of the queue holds, on its header's hover. */
const SECTION_TIPS: Record<string, string> = {
  'needs-you': 'Tasks waiting on you, in the order SuperSlay takes you through them',
  running: 'Tasks whose agents are at work: they join Needs you when they stop',
  'left-out': 'Tasks you hid from SuperSlay: right-click one to show it again'
}

/** 4m, 3h, 2d — how long a task has waited. */
function ageLabel(since: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - since) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}

/**
 * SuperSlay's Queue panel: every task it takes you through, in its order (Needs you),
 * then the tasks whose agents are at work (Running), then — folded — the tasks you left
 * out (Hidden). A click shows the task; the one shown is marked, and ringed while the
 * keys are SuperSlay's (J / K move through them). A right-click leaves a task out, or
 * brings it back.
 */
export function SuperSlayQueuePanel({
  queue,
  working,
  leftOut,
  onLeaveOut,
  projects,
  currentId,
  order,
  onOrder,
  onPick,
  chipsOf = null
}: {
  queue: readonly WaitingTask<Task>[]
  working: readonly Task[]
  /** Open tasks left out of SuperSlay. */
  leftOut: readonly Task[]
  /** Leave the task out (true) or bring it back (false). */
  onLeaveOut: (taskId: string, leave: boolean) => void
  projects: SuperSlayBoard['projects']
  currentId: string | null
  /** The Time waiting rule's direction; null when no rule sorts by it. */
  order: SuperSlayOrder | null
  onOrder: (order: SuperSlayOrder) => void
  onPick: (taskId: string) => void
  /** A waiting task's Smart chips, while the order has a Smart rule; null: none. */
  chipsOf?: ((w: WaitingTask<Task>) => SmartChips) | null
}): React.JSX.Element {
  const now = useNow(30_000)
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set(['left-out']))
  const fold = (key: string): void =>
    setFolded((f) => {
      const next = new Set(f)
      if (!next.delete(key)) next.add(key)
      return next
    })
  const orderLabel = chipsOf
    ? 'Smart'
    : (SUPERSLAY_ORDERS.find((o) => o.key === order)?.label ?? 'Custom')
  const sections = [
    {
      key: 'needs-you',
      label: 'Needs you',
      tone: 'text-warning',
      rows: queue.map((w) => ({ task: w.task, since: w.since, chips: chipsOf?.(w) ?? null }))
    },
    {
      key: 'running',
      label: 'Running',
      tone: 'text-muted-foreground',
      rows: working.map((task) => ({ task, since: null as number | null, chips: null }))
    },
    {
      key: 'left-out',
      label: 'Hidden',
      tone: 'text-muted-foreground',
      rows: leftOut.map((task) => ({ task, since: null as number | null, chips: null }))
    }
  ]
  return (
    <section
      data-testid="superslay-queue"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div
        data-panel-header
        className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border px-2"
      >
        <LayoutList className="size-3.5 shrink-0 text-chart-2" />
        <span className="text-xs font-medium text-foreground">Queue</span>
        <span className="flex-1" />
        <DropdownMenu>
          <SuperSlayTip tip="Queue order: by time waiting">
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-testid="superslay-queue-order"
                className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-expanded:bg-accent"
              >
                <ArrowUpDown className="size-3" />
                {orderLabel}
                <ChevronDown className="size-3 opacity-60" />
              </button>
            </DropdownMenuTrigger>
          </SuperSlayTip>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuRadioGroup
              value={order ?? ''}
              onValueChange={(v) => onOrder(v as SuperSlayOrder)}
            >
              {SUPERSLAY_ORDERS.map((o) => (
                <DropdownMenuRadioItem key={o.key} value={o.key}>
                  {o.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
        {sections.map((section) =>
          section.rows.length === 0 && section.key !== 'needs-you' ? null : (
            <div key={section.key} data-testid={`superslay-queue-${section.key}`} className="mb-1">
              <SuperSlayTip
                tip={`${SECTION_TIPS[section.key]}. Click to ${folded.has(section.key) ? 'unfold' : 'fold'}`}
                side="right"
              >
                <button
                  type="button"
                  onClick={() => fold(section.key)}
                  className={cn(
                    'flex h-7 w-full items-center gap-1 px-1 text-[11px] font-semibold tracking-wide uppercase',
                    section.tone
                  )}
                >
                  <ChevronDown
                    className={cn(
                      'size-3 transition-transform',
                      folded.has(section.key) && '-rotate-90'
                    )}
                  />
                  {section.label} · {section.rows.length}
                </button>
              </SuperSlayTip>
              {!folded.has(section.key) &&
                section.rows.map(({ task, since, chips }) => (
                  <QueueRow
                    key={task.id}
                    task={task}
                    chips={chips}
                    project={projects.find((p) => p.id === task.project_id)}
                    age={since === null ? null : ageLabel(since, now)}
                    active={task.id === currentId}
                    onPick={() => onPick(task.id)}
                    leftOut={section.key === 'left-out'}
                    onLeaveOut={(leave) => onLeaveOut(task.id, leave)}
                  />
                ))}
              {section.key === 'needs-you' && section.rows.length === 0 && (
                <div className="px-2 py-1.5 text-xs text-muted-foreground">
                  Nothing waits on you.
                </div>
              )}
            </div>
          )
        )}
      </div>
    </section>
  )
}

function QueueRow({
  task,
  chips,
  project,
  age,
  active,
  onPick,
  leftOut,
  onLeaveOut
}: {
  task: Task
  chips: SmartChips | null
  project: SuperSlayBoard['projects'][number] | undefined
  age: string | null
  active: boolean
  onPick: () => void
  leftOut: boolean
  onLeaveOut: (leave: boolean) => void
}): React.JSX.Element {
  const state = useTerminalStateStore((s) => s.byId[`${task.id}:${task.id}`])
  return (
    <ContextMenu>
      <SuperSlayTip
        tip={[
          task.title || 'Untitled',
          project?.name,
          `agent ${(getTerminalStateStyle(state)?.label ?? 'not started').toLowerCase()}`,
          age && `waiting ${age}`,
          chips && smartBreakdown(chips)
        ]
          .filter(Boolean)
          .join(' · ')
          .concat(
            `. ${active ? 'Shown now' : 'Click to show it'}; right-click to ${leftOut ? 'show it in' : 'hide it from'} SuperSlay`
          )}
        keys={active ? undefined : 'J / K'}
        side="right"
      >
        <ContextMenuTrigger asChild>
          <button
            type="button"
            data-testid={`superslay-queue-row-${task.id}`}
            data-active={active ? '' : undefined}
            aria-current={active ? 'true' : undefined}
            onClick={onPick}
            className={cn(
              'flex h-8 w-full items-center gap-2 rounded-md border border-transparent px-1.5 text-left text-sm transition-colors',
              active
                ? 'bg-accent text-foreground in-data-[mode=control]:border-ring/55'
                : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground'
            )}
          >
            <TerminalProgressDot state={state} alwaysShow noTooltip size={8} activeSize={12} />
            {project && (
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: project.color }}
              />
            )}
            <span className="min-w-0 flex-1 truncate">{task.title || 'Untitled'}</span>
            {chips && <SmartChipRow chips={chips} />}
            {age && (
              <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{age}</span>
            )}
          </button>
        </ContextMenuTrigger>
      </SuperSlayTip>
      <ContextMenuContent>
        <ContextMenuItem
          data-testid="superslay-queue-row-left-out"
          onSelect={() => onLeaveOut(!leftOut)}
        >
          {leftOut ? <Zap className="mr-2 size-3.5" /> : <ZapOff className="mr-2 size-3.5" />}
          {leftOut ? 'Show in SuperSlay' : 'Hide from SuperSlay'}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
