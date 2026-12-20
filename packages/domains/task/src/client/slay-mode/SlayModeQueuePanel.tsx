import { mainAgentSessionId } from '@slayzone/task-contracts'
import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import {
  AlarmClock,
  AlarmClockOff,
  ArrowUpDown,
  Ban,
  CornerUpLeft,
  ChevronDown,
  CircleCheck,
  LayoutList,
  ListChecks,
  ListEnd,
  ShieldCheck,
  X,
  Zap,
  ZapOff,
  type LucideIcon
} from 'lucide-react'
import { SLAY_MODE_ORDERS, type SlayModeOrder, type WaitingTask } from '@slayzone/tabs-state'
import type { Task } from '@slayzone/task-contracts'
import { useTerminalStateStore } from '@slayzone/terminal'
import { HubScope, useHubId, useHubOwnershipStore } from '@slayzone/transport/client'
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
import { describeBlocked, type BlockerLookup } from '../blocked-describe'
import { describeSnooze } from '../snooze-describe'
import { useTRPC } from '../trpc'
import { useHubHasFeature } from '../useHubHasFeature'
import { useSlayMode } from './slayModeStore'
import type { SlayModeBoard } from './useSlayModeData'
import { SlayModeTip } from './SlayModeTip'
import type { QueueSelection } from './SlayModeQueueSelection'
import { SmartChipRow, smartBreakdown, type SmartChips } from './smartChips'

/** What each section of the queue holds, on its header's hover. */
const SECTION_TIPS: Record<string, string> = {
  'needs-you': 'Tasks waiting on you, in the order Slay Mode takes you through them',
  running: 'Tasks whose agents are at work: they join Needs you when they stop',
  snoozed: 'Tasks you snoozed: they join Needs you when they wake',
  blocked: 'Tasks blocked on something: they join Needs you once it clears',
  'left-out': 'Tasks you hid from Slay Mode: right-click one to show it again'
}

/** 4m, 3h, 2d — how long a task has waited. */
function ageLabel(since: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - since) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}

/** What a snoozed or blocked task waits for: a mark (time left, how many cleared) and
 *  the sentence. */
interface QueueWait {
  Icon: LucideIcon
  short: string | null
  long: string
}

/**
 * Slay Mode's Queue panel: every task it takes you through, in its order (Needs you),
 * then the tasks whose agents are at work (Running), the snoozed and the blocked ones
 * (out of the queue until they wake or what blocks them clears; each with what it waits
 * for), then — folded — the tasks you left out (Hidden). A click shows the task; the one shown is marked, and ringed while the
 * keys are Slay Mode's (J / K move through them). A right-click leaves a task out, or
 * brings it back.
 */
export function SlayModeQueuePanel({
  queue,
  selection,
  working,
  snoozed = [],
  blocked = [],
  tasks = [],
  leftOut,
  onLeaveOut,
  onWake,
  projects,
  currentId,
  order,
  onOrder,
  onPick,
  chipsOf = null
}: {
  queue: readonly WaitingTask<Task>[]
  selection?: QueueSelection
  working: readonly Task[]
  /** Snoozed tasks Slay Mode takes once they wake, soonest first. */
  snoozed?: readonly Task[]
  /** Blocked tasks Slay Mode takes once what blocks them clears, soonest first. */
  blocked?: readonly Task[]
  /** The board's tasks: what a snooze or a block waits on is named from them. */
  tasks?: readonly Task[]
  /** Open tasks left out of Slay Mode. */
  leftOut: readonly Task[]
  /** Leave the task out (true) or bring it back (false). */
  onLeaveOut: (taskId: string, leave: boolean) => void
  /** Unsnooze or unblock a snoozed or blocked task (its menu); absent: not offered. */
  onWake?: (taskId: string, kind: 'unsnooze' | 'unblock') => void
  projects: SlayModeBoard['projects']
  currentId: string | null
  /** The Time waiting rule's direction; null when no rule sorts by it. */
  order: SlayModeOrder | null
  onOrder: (order: SlayModeOrder) => void
  onPick: (taskId: string) => void
  /** A waiting task's Smart chips, while the order has a Smart rule; null: none. */
  chipsOf?: ((w: WaitingTask<Task>) => SmartChips) | null
}): React.JSX.Element {
  const now = useNow(30_000)
  const [folded, setFolded] = useState<ReadonlySet<string>>(
    new Set(['snoozed', 'blocked', 'left-out'])
  )
  const fold = (key: string): void =>
    setFolded((f) => {
      const next = new Set(f)
      if (!next.delete(key)) next.add(key)
      return next
    })
  const lookup: BlockerLookup = (id) => {
    const t = tasks.find((x) => x.id === id)
    if (!t) return undefined
    return {
      title: t.title,
      columns: projects.find((p) => p.id === t.project_id)?.columns_config
    }
  }
  const snoozeWait = (task: Task): QueueWait | null => {
    const d = describeSnooze(task, new Date(now))
    return d && { Icon: AlarmClockOff, short: d.short, long: d.long }
  }
  const orderLabel = chipsOf
    ? 'Smart'
    : (SLAY_MODE_ORDERS.find((o) => o.key === order)?.label ?? 'Custom')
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
      key: 'snoozed',
      label: 'Snoozed',
      tone: 'text-muted-foreground',
      rows: snoozed.map((task) => ({ task, since: null as number | null, chips: null }))
    },
    {
      key: 'blocked',
      label: 'Blocked',
      tone: 'text-muted-foreground',
      rows: blocked.map((task) => ({ task, since: null as number | null, chips: null }))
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
      data-testid="slay-mode-queue"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div
        data-panel-header
        className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border px-2"
      >
        <LayoutList className="size-3.5 shrink-0 text-chart-2" />
        <span className="text-xs font-medium text-foreground">Queue</span>
        <span className="flex-1" />
        {selection && (
          <SlayModeTip tip="Select queue tasks" keys="V">
            <button
              type="button"
              aria-label="Select queue tasks"
              onClick={selection.openPicker}
              disabled={!queue.length || selection.busy}
              className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
            >
              <ListChecks className="size-4" />
            </button>
          </SlayModeTip>
        )}
        <DropdownMenu>
          <SlayModeTip tip="Queue order: by time waiting">
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-testid="slay-mode-queue-order"
                className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-expanded:bg-accent"
              >
                <ArrowUpDown className="size-3" />
                {orderLabel}
                <ChevronDown className="size-3 opacity-60" />
              </button>
            </DropdownMenuTrigger>
          </SlayModeTip>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuRadioGroup
              value={order ?? ''}
              onValueChange={(v) => onOrder(v as SlayModeOrder)}
            >
              {SLAY_MODE_ORDERS.map((o) => (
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
            <div key={section.key} data-testid={`slay-mode-queue-${section.key}`} className="mb-1">
              <SlayModeTip
                tip={`${SECTION_TIPS[section.key]}. Click to ${folded.has(section.key) ? 'unfold' : 'fold'}`}
                side="right"
              >
                <button
                  type="button"
                  aria-expanded={!folded.has(section.key)}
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
              </SlayModeTip>
              {!folded.has(section.key) &&
                section.rows.map(({ task, since, chips }) => {
                  const row = (wait: QueueWait | null): React.JSX.Element => (
                    <QueueRow
                      task={task}
                      selection={section.key === 'needs-you' ? selection : undefined}
                      chips={chips}
                      wait={wait}
                      project={projects.find((p) => p.id === task.project_id)}
                      age={since === null ? null : ageLabel(since, now)}
                      active={task.id === currentId}
                      onPick={() => {
                        selection?.clear()
                        onPick(task.id)
                      }}
                      leftOut={section.key === 'left-out'}
                      onLeaveOut={(leave) => onLeaveOut(task.id, leave)}
                      onWake={
                        onWake && (section.key === 'snoozed' || section.key === 'blocked')
                          ? () =>
                              onWake(task.id, section.key === 'snoozed' ? 'unsnooze' : 'unblock')
                          : undefined
                      }
                      wakeKind={section.key === 'snoozed' ? 'unsnooze' : 'unblock'}
                    />
                  )
                  if (section.key === 'blocked')
                    return (
                      <BlockedQueueRow key={task.id} task={task} lookup={lookup} now={now}>
                        {row}
                      </BlockedQueueRow>
                    )
                  return (
                    <Fragment key={task.id}>
                      {row(section.key === 'snoozed' ? snoozeWait(task) : null)}
                    </Fragment>
                  )
                })}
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

/**
 * A blocked task's row: what blocks it is read from the task's own hub (its links,
 * `task.getBlockerWaits`), then worded (`describeBlocked`); until then, or on a hub too
 * old to say, from the task's fields alone.
 */
function BlockedQueueRow({
  task,
  lookup,
  now,
  children
}: {
  task: Task
  lookup: BlockerLookup
  now: number
  children: (wait: QueueWait) => React.JSX.Element
}): ReactNode {
  const ambientHubId = useHubId()
  const taskHubId = useHubOwnershipStore((s) => s.hubIdByTask.get(task.id))
  const wait = (waits: Parameters<typeof describeBlocked>[1]): QueueWait => ({
    Icon: Ban,
    ...describeBlocked(task, waits, lookup, new Date(now))
  })
  const body = (
    <BlockerWaitsReader taskId={task.id}>{(waits) => children(wait(waits))}</BlockerWaitsReader>
  )
  return taskHubId && taskHubId !== ambientHubId ? (
    <HubScope hubId={taskHubId} fallback={children(wait(null))}>
      {body}
    </HubScope>
  ) : (
    body
  )
}

/** A task's links to its blockers, from the hub in scope; null until read, or on a hub
 *  without them. Read again when the board's blocked set changes. */
function BlockerWaitsReader({
  taskId,
  children
}: {
  taskId: string
  children: (waits: Parameters<typeof describeBlocked>[1]) => React.JSX.Element
}): React.JSX.Element {
  const trpc = useTRPC()
  const hasWaits = useHubHasFeature('blocker-waits') === true
  const { data, refetch } = useQuery(
    // Fresh on mount: a copy cached before the task got blocked (its page's Blocked by
    // section) would show none, and the board's change came before this row did.
    trpc.task.getBlockerWaits.queryOptions(
      { taskId },
      { enabled: hasWaits, refetchOnMount: 'always' }
    )
  )
  useEffect(() => {
    if (!hasWaits) return
    const again = (): void => void refetch()
    window.addEventListener('slayzone:blocked-changed', again)
    return () => window.removeEventListener('slayzone:blocked-changed', again)
  }, [hasWaits, refetch])
  return children(hasWaits ? (data ?? null) : null)
}

function QueueRow({
  task,
  selection,
  chips,
  wait,
  project,
  age,
  active,
  onPick,
  leftOut,
  onLeaveOut,
  onWake,
  wakeKind
}: {
  task: Task
  selection?: QueueSelection
  chips: SmartChips | null
  /** What a snoozed or blocked task waits for; null: it waits on nothing. */
  wait: QueueWait | null
  project: SlayModeBoard['projects'][number] | undefined
  age: string | null
  active: boolean
  onPick: () => void
  leftOut: boolean
  onLeaveOut: (leave: boolean) => void
  /** Unsnooze or unblock it (`wakeKind`); absent: not offered. */
  onWake?: () => void
  wakeKind: 'unsnooze' | 'unblock'
}): React.JSX.Element {
  const state = useTerminalStateStore((s) => s.byId[mainAgentSessionId(task)])
  // Set aside this session (N): shown dimmed, behind its group.
  const notNow = useSlayMode((s) => s.notNow.includes(task.id))
  const selected = selection?.selected.has(task.id) ?? false
  const count = selected && selection ? selection.selected.size : 1
  return (
    <ContextMenu>
      <SlayModeTip
        tip={[
          task.title || 'Untitled',
          project?.name,
          `agent ${(getTerminalStateStyle(state)?.label ?? 'not started').toLowerCase()}`,
          age && `waiting ${age}`,
          notNow && 'not now (R puts it back)',
          wait?.long,
          chips && smartBreakdown(chips)
        ]
          .filter(Boolean)
          .join(' · ')
          .concat(
            selection
              ? '. Click to show · ⌘/Ctrl-click to toggle · Shift-click for a range · Right-click for actions'
              : `. ${active ? 'Shown now' : 'Click to show it'}; right-click to ${onWake ? `${wakeKind} it or ` : ''}${leftOut ? 'show it in' : 'hide it from'} Slay Mode`
          )}
        keys={active ? undefined : 'J / K'}
        side="right"
      >
        <ContextMenuTrigger asChild>
          <button
            type="button"
            data-testid={`slay-mode-queue-row-${task.id}`}
            data-active={active ? '' : undefined}
            data-not-now={notNow ? '' : undefined}
            aria-current={active ? 'true' : undefined}
            aria-pressed={selection ? selected : undefined}
            onClick={(event) => {
              if (selection && (event.metaKey || event.ctrlKey || event.shiftKey))
                selection.toggle(task.id, event.shiftKey)
              else onPick()
            }}
            className={cn(
              'flex h-8 w-full items-center gap-2 rounded-md border border-transparent px-1.5 text-left text-sm transition-colors',
              selected
                ? 'bg-primary/15 text-foreground hover:bg-primary/20'
                : active
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground',
              active && 'in-data-[mode=control]:border-ring/55',
              notNow && !active && !selected && 'opacity-50'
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
            {wait && (
              <span
                data-testid="slay-mode-queue-row-wait"
                aria-label={wait.long}
                className="flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground tabular-nums"
              >
                <wait.Icon className="size-3" />
                {wait.short}
              </span>
            )}
            {age && (
              <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{age}</span>
            )}
          </button>
        </ContextMenuTrigger>
      </SlayModeTip>
      <ContextMenuContent>
        {selection && (
          <>
            <ContextMenuItem
              disabled={selection.busy}
              onSelect={() => selection.run('back-to-todo', task.id)}
            >
              <CornerUpLeft className="mr-2 size-3.5" />
              <span>{count > 1 ? `Back to Todo: ${count} tasks` : 'Back to Todo'}</span>
              <span className="ml-auto pl-4 text-xs text-muted-foreground">A</span>
            </ContextMenuItem>
            <ContextMenuItem
              disabled={selection.busy}
              onSelect={() => selection.run('snooze', task.id)}
            >
              <AlarmClock className="mr-2 size-3.5" />
              <span>{count > 1 ? `Snooze ${count} tasks…` : 'Snooze…'}</span>
              <span className="ml-auto pl-4 text-xs text-muted-foreground">H</span>
            </ContextMenuItem>
            <ContextMenuItem
              disabled={selection.busy}
              onSelect={() => selection.run('block', task.id)}
            >
              <Ban className="mr-2 size-3.5" />
              <span>{count > 1 ? `Block ${count} tasks…` : 'Block…'}</span>
              <span className="ml-auto pl-4 text-xs text-muted-foreground">B</span>
            </ContextMenuItem>
            <ContextMenuItem
              disabled={selection.busy}
              onSelect={() => selection.run('done', task.id)}
            >
              <CircleCheck className="mr-2 size-3.5" />
              <span>{count > 1 ? `Mark ${count} tasks done` : 'Mark done'}</span>
              <span className="ml-auto pl-4 text-xs text-muted-foreground">D</span>
            </ContextMenuItem>
            <ContextMenuItem
              disabled={selection.busy}
              onSelect={() => selection.run('not-now', task.id)}
            >
              <ListEnd className="mr-2 size-3.5" />
              <span>Move to back of group</span>
              <span className="ml-auto pl-4 text-xs text-muted-foreground">N</span>
            </ContextMenuItem>
          </>
        )}
        {onWake && (
          <ContextMenuItem data-testid={`slay-mode-queue-row-${wakeKind}`} onSelect={onWake}>
            {wakeKind === 'unsnooze' ? (
              <X className="mr-2 size-3.5" />
            ) : (
              <ShieldCheck className="mr-2 size-3.5" />
            )}
            {wakeKind === 'unsnooze' ? 'Unsnooze' : 'Unblock'}
          </ContextMenuItem>
        )}
        {count === 1 && (
          <ContextMenuItem
            data-testid="slay-mode-queue-row-left-out"
            onSelect={() => onLeaveOut(!leftOut)}
          >
            {leftOut ? <Zap className="mr-2 size-3.5" /> : <ZapOff className="mr-2 size-3.5" />}
            {leftOut ? 'Show in Slay Mode' : 'Hide from Slay Mode'}
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}
