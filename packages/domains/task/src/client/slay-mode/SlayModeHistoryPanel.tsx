import { formatMonthDay, formatTime, formatWeekday } from '@slayzone/date-format'
import { useState, type ReactNode } from 'react'
import { useInfiniteQuery } from '@slayzone/transport/client/pane-queries'
import { keepPreviousData } from '@tanstack/react-query'
import {
  AlarmClock,
  AlarmClockOff,
  ArrowRight,
  Ban,
  CheckCheck,
  CornerUpLeft,
  ChevronRight,
  CircleDot,
  CircleCheck,
  CircleSlash,
  History,
  Inbox,
  ListEnd,
  ListRestart,
  Pencil,
  Redo2,
  Sword,
  Timer,
  Undo2
} from 'lucide-react'
import {
  SLAY_MODE_HISTORY_KINDS,
  type SlayModeHistoryEntry,
  type SlayModeSessionRecord
} from '@slayzone/history/shared'
import { sessionLeftMs, slayModeLengthLabel } from '@slayzone/tabs-state'
import { cn, useNow } from '@slayzone/ui'
import { getTrpcClient } from '../trpc'
import { formatSnoozeAt } from '@slayzone/task-contracts/snooze-time'
import {
  redoSlayMode,
  undoSlayMode,
  useSlayModeHistory,
  useSlayModeHistoryEntries,
  useSlayModeUndoLabel,
  useSlayModeUndoTarget
} from './slayModeHistory'
import { hubKeepsSlayModeHistory } from './slayModeHistoryHub'
import { editFieldOf, TASK_EDIT_LABEL } from './taskChange'
import { useSlayMode, type SlayModeSession } from './slayModeStore'
import type { SlayModeBoard } from './useSlayModeData'
import { SlayModeTip } from './SlayModeTip'

const PAGE = 10

/**
 * Slay Mode's History panel: this session (its counts and clock, then what happened,
 * newest first, on a timeline), and every session before it, one line each that opens
 * to its own timeline. The controls replay the next action on the shared task log.
 * A task's title shows it.
 */
export function SlayModeHistoryPanel({
  board,
  sessionMinutes,
  onShow
}: {
  board: SlayModeBoard
  /** This session's length (minutes); 0: none. */
  sessionMinutes: number
  onShow: (taskId: string) => void
}): React.JSX.Element {
  const session = useSlayMode((s) => s.session)
  const entries = useSlayModeHistoryEntries()
  const unsaved = useSlayModeHistory((s) => s.unsaved)
  const endedSaved = useSlayModeHistory((s) => s.endedSaved)
  const undoLabel = useSlayModeUndoLabel('undo')
  const redoLabel = useSlayModeUndoLabel('redo')
  // Sessions before this one: from the hub, page by page.
  const past = useInfiniteQuery({
    // Read again as a session starts, and once the one before is saved as ended.
    queryKey: ['slay-mode-history', session?.id ?? null, endedSaved],
    placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }) =>
      // A hub older than `history.slayMode` keeps no earlier sessions: none to list.
      (await hubKeepsSlayModeHistory())
        ? getTrpcClient().history.slayMode.listSessions.query({
            before: pageParam,
            limit: PAGE,
            // Every kind this panel draws (a hub sends an app that names none only the
            // older kinds); an older hub ignores it and sends what it keeps.
            kinds: [...SLAY_MODE_HISTORY_KINDS]
          })
        : { sessions: [], nextBefore: null },
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.nextBefore,
    retry: false
  })
  const sessions = (past.data?.pages ?? [])
    .flatMap((p) => p.sessions)
    .filter((s) => s.id !== session?.id)
  const taskTitle = (taskId: string, record?: SlayModeSessionRecord): string | null =>
    board.tasks.find((t) => t.id === taskId)?.title ?? record?.titles[taskId] ?? null
  const onBoard = (taskId: string): boolean => board.tasks.some((t) => t.id === taskId)

  return (
    <section
      data-testid="slay-mode-history"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div
        data-panel-header
        className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border px-2"
      >
        <History className="size-3.5 shrink-0 text-chart-5" />
        <span className="text-xs font-medium text-foreground">History</span>
        <span className="flex-1" />
        <HistoryButton
          label="Undo"
          tip={undoLabel ? `Undo ${undoLabel}` : 'Undo the last task action'}
          shortcut="undo"
          keyHint="Z"
          icon={<Undo2 className="size-3.5" />}
          disabled={undoLabel === undefined}
          onClick={() => void undoSlayMode()}
          testId="slay-mode-undo"
        />
        <HistoryButton
          label="Redo"
          tip={redoLabel ? `Redo ${redoLabel}` : 'Redo the last undone task action'}
          shortcut="redo"
          keyHint="⇧Z"
          icon={<Redo2 className="size-3.5" />}
          disabled={redoLabel === undefined}
          onClick={() => void redoSlayMode()}
          testId="slay-mode-redo"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {session && (
          <CurrentSession
            session={session}
            sessionMinutes={sessionMinutes}
            entries={entries}
            note={
              unsaved
                ? 'This hub keeps no Slay Mode history: this session stays in this window.'
                : null
            }
            titleOf={(id) => taskTitle(id)}
            onBoard={onBoard}
            onShow={onShow}
          />
        )}
        {sessions.map((s) => (
          <PastSession
            key={s.id}
            record={s}
            titleOf={(id) => taskTitle(id, s)}
            onBoard={onBoard}
            onShow={onShow}
          />
        ))}
        {past.hasNextPage && (
          <SlayModeTip tip="Load the sessions before these">
            <button
              type="button"
              onClick={() => void past.fetchNextPage()}
              disabled={past.isFetchingNextPage}
              data-testid="slay-mode-history-more"
              className="mx-auto my-2 block rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {past.isFetchingNextPage ? 'Loading…' : 'Earlier sessions'}
            </button>
          </SlayModeTip>
        )}
        {!session && sessions.length === 0 && !past.isPending && (
          <div className="px-3 py-2 text-xs text-muted-foreground">No sessions yet.</div>
        )}
      </div>
    </section>
  )
}

function HistoryButton({
  label,
  tip,
  shortcut,
  keyHint,
  icon,
  disabled,
  onClick,
  testId
}: {
  label: string
  tip: string
  /** Its registry shortcut too, as bound (⌘Z, ⇧⌘Z). */
  shortcut: string
  keyHint: string
  icon: ReactNode
  disabled: boolean
  onClick: () => void
  testId: string
}): React.JSX.Element {
  return (
    <SlayModeTip tip={tip} keys={keyHint} shortcut={shortcut} wrap>
      <button
        type="button"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        data-testid={testId}
        className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
      >
        {icon}
        <kbd className="inline-flex h-4 items-center rounded border border-current/25 px-1 font-sans text-[10px] leading-none opacity-70">
          {keyHint}
        </kbd>
      </button>
    </SlayModeTip>
  )
}

/** What of a session's entries shows: its actions (with the time on the task before
 * each), newest first. Showing a task is not one: it times the next action. */
function timeline(
  entries: readonly SlayModeHistoryEntry[],
  startedAt: number
): { entry: SlayModeHistoryEntry; spentMs: number | null }[] {
  const shownAt = new Map<string, number>()
  const out: { entry: SlayModeHistoryEntry; spentMs: number | null }[] = []
  for (const e of entries) {
    if (e.kind === 'show') {
      if (e.taskId) shownAt.set(e.taskId, e.at)
      continue
    }
    const since = e.taskId ? (shownAt.get(e.taskId) ?? null) : null
    out.push({
      entry: e,
      spentMs: e.taskId && e.kind !== 'slain' ? e.at - (since ?? startedAt) : null
    })
  }
  return out.reverse()
}

/** This session: its counts, its clock, the task on now, then what happened. */
function CurrentSession({
  session,
  sessionMinutes,
  entries,
  note,
  titleOf,
  onBoard,
  onShow
}: {
  session: SlayModeSession
  sessionMinutes: number
  entries: readonly SlayModeHistoryEntry[]
  note: string | null
  titleOf: (taskId: string) => string | null
  onBoard: (taskId: string) => boolean
  onShow: (taskId: string) => void
}): React.JSX.Element {
  const now = useNow(1000)
  const currentId = useSlayMode((s) => s.currentId)
  const shownAt = useSlayMode((s) => s.shownAt)
  const undoId = useSlayModeUndoTarget('undo')
  const redoId = useSlayModeUndoTarget('redo')
  const left = sessionLeftMs(session, sessionMinutes, now)
  const totalMs = sessionMinutes * 60_000 + session.extendedMs
  const rows = timeline(entries, session.startedAt)
  const currentTitle = currentId ? titleOf(currentId) : null
  return (
    <div data-testid="slay-mode-history-current">
      <div className="grid grid-cols-3 gap-1.5 px-3 pt-3">
        <Tile
          value={session.tally?.slain ?? 0}
          label="slain"
          tone="text-info"
          tip="Tasks you answered this session"
        />
        <Tile
          value={session.tally?.done ?? 0}
          label="done"
          tone="text-success"
          tip="Tasks marked done this session"
        />
        {left === null ? (
          <Tile
            value={shortSpan(now - session.startedAt)}
            label="in session"
            tip="How long this session has run (it has no length)"
          />
        ) : (
          <Tile
            value={shortSpan(Math.max(0, left))}
            label={`left of ${slayModeLengthLabel(Math.round(totalMs / 60_000))}`}
            tone={left <= 5 * 60_000 ? 'text-warning' : undefined}
            tip="Time left in this session"
          />
        )}
      </div>
      {left !== null && totalMs > 0 && (
        <div className="px-3 pt-2.5">
          <SlayModeTip tip="The session so far: its start, and when its time is up">
            <div className="h-1 overflow-hidden rounded-full bg-surface-3">
              <div
                className="h-full rounded-full bg-primary"
                style={{
                  width: `${Math.min(100, Math.max(0, ((now - session.startedAt) / totalMs) * 100))}%`
                }}
              />
            </div>
          </SlayModeTip>
          <div className="mt-1 flex justify-between text-[10px] text-muted-foreground tabular-nums">
            <span>{clockOf(session.startedAt)}</span>
            <span>{clockOf(session.startedAt + totalMs)}</span>
          </div>
        </div>
      )}
      {note && <div className="px-3 pt-2 text-[11px] text-muted-foreground">{note}</div>}
      <div className="px-3 pt-3 pb-2">
        {currentId && (
          <Row
            time="now"
            dot={<Dot className="border-primary text-primary" hollow />}
            title={currentTitle}
            canShow={false}
            onShow={() => undefined}
            first
            last={rows.length === 0}
          >
            <SlayModeTip tip="The task Slay Mode shows now">
              <Pill className="text-primary" icon={<CircleDot className="size-3" />}>
                On it
              </Pill>
            </SlayModeTip>
            {shownAt > 0 && (
              <span className="text-[11px] text-muted-foreground">
                since {clockOf(shownAt, false)}
              </span>
            )}
          </Row>
        )}
        {rows.map(({ entry, spentMs }, i) => (
          <EntryRow
            key={entry.id}
            entry={entry}
            spentMs={spentMs}
            title={entry.taskId ? titleOf(entry.taskId) : null}
            canShow={!!entry.taskId && onBoard(entry.taskId)}
            onShow={() => entry.taskId && onShow(entry.taskId)}
            first={!currentId && i === 0}
            last={i === rows.length - 1}
            undo={entry.id === undoId}
            redo={entry.id === redoId}
          />
        ))}
        {!currentId && rows.length === 0 && (
          <div className="py-1 text-xs text-muted-foreground">Nothing yet.</div>
        )}
      </div>
    </div>
  )
}

/** A session before this one: one line (when, how long, what it counted); a click
 * shows what happened in it. */
function PastSession({
  record,
  titleOf,
  onBoard,
  onShow
}: {
  record: SlayModeSessionRecord
  titleOf: (taskId: string) => string | null
  onBoard: (taskId: string) => boolean
  onShow: (taskId: string) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const endedAt = record.endedAt ?? record.events.at(-1)?.at ?? null
  const rows = timeline(record.events, record.startedAt)
  const facts = [
    endedAt ? spanLabel(endedAt - record.startedAt) : null,
    `${record.meta.slain} slain`,
    `${record.meta.done} done`
  ].filter(Boolean)
  return (
    <div data-testid="slay-mode-history-session" data-open={open || undefined}>
      <SlayModeTip tip={open ? 'Fold this session' : 'Show what happened in this session'}>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          data-testid="slay-mode-history-session-header"
          className="group flex w-full items-center gap-1.5 px-3 py-2 text-left text-[11px]"
        >
          <ChevronRight
            className={cn(
              'size-3 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-90'
            )}
          />
          <span className="shrink-0 font-medium text-foreground group-hover:underline">
            {dayLabel(record.startedAt)} · {clockOf(record.startedAt)}
          </span>
          <span className="min-w-0 truncate text-muted-foreground">{facts.join(' · ')}</span>
          <span className="h-px min-w-3 flex-1 bg-border" />
        </button>
      </SlayModeTip>
      {open && (
        <div className="px-3 pb-2">
          {rows.length === 0 ? (
            <div className="py-1 pl-14 text-xs text-muted-foreground">Nothing happened.</div>
          ) : (
            rows.map(({ entry, spentMs }, i) => (
              <EntryRow
                key={entry.id}
                entry={entry}
                spentMs={spentMs}
                title={entry.taskId ? titleOf(entry.taskId) : null}
                canShow={!!entry.taskId && onBoard(entry.taskId)}
                onShow={() => entry.taskId && onShow(entry.taskId)}
                first={i === 0}
                last={i === rows.length - 1}
                undo={false}
                redo={false}
              />
            ))
          )}
        </div>
      )}
    </div>
  )
}

function Tile({
  value,
  label,
  tone,
  tip
}: {
  value: ReactNode
  label: string
  tone?: string
  tip: string
}): React.JSX.Element {
  return (
    <SlayModeTip tip={tip}>
      <div className="min-w-0 rounded-md bg-surface-2 px-2 py-1.5">
        <div
          className={cn(
            'text-base leading-tight font-semibold tabular-nums',
            tone ?? 'text-foreground'
          )}
        >
          {value}
        </div>
        <div className="truncate text-[10px] text-muted-foreground">{label}</div>
      </div>
    </SlayModeTip>
  )
}

/** A row of the timeline: time, a dot on the rail, the task, what happened to it. */
function Row({
  time,
  dot,
  title,
  canShow,
  onShow,
  first,
  last,
  faded,
  children,
  ...data
}: {
  time: string
  dot: ReactNode
  title: string | null
  canShow: boolean
  onShow: () => void
  first: boolean
  last: boolean
  faded?: boolean
  children: ReactNode
  [key: `data-${string}`]: string | undefined
}): React.JSX.Element {
  return (
    <div {...data} className="group/row grid grid-cols-[2.75rem_1.125rem_minmax(0,1fr)]">
      <span className="pt-0.5 pr-2 text-right text-[10.5px] text-muted-foreground tabular-nums">
        {time}
      </span>
      <span className="relative flex justify-center">
        <span
          className={cn(
            'absolute w-px bg-border',
            first ? 'top-2' : 'top-0',
            last ? 'h-2' : 'bottom-0'
          )}
        />
        {dot}
      </span>
      <div className="min-w-0 pb-3.5 pl-1.5">
        {canShow ? (
          <SlayModeTip tip="Show this task">
            <button
              type="button"
              onClick={onShow}
              className={cn(
                'line-clamp-2 text-left text-xs font-medium hover:underline',
                faded ? 'text-muted-foreground line-through' : 'text-foreground'
              )}
            >
              {title ?? 'A task'}
            </button>
          </SlayModeTip>
        ) : (
          <div
            className={cn(
              'line-clamp-2 text-xs font-medium',
              faded || !title ? 'text-muted-foreground' : 'text-foreground',
              faded && 'line-through'
            )}
          >
            {title ?? 'A task no longer here'}
          </div>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-1.5">{children}</div>
      </div>
    </div>
  )
}

function Dot({ className, hollow }: { className: string; hollow?: boolean }): React.JSX.Element {
  return (
    <span
      className={cn(
        'relative mt-1 size-2.5 rounded-full border-[1.5px] ring-[3px] ring-surface-1',
        hollow ? 'bg-surface-1' : 'bg-current',
        className
      )}
    />
  )
}

function Pill({
  className,
  icon,
  children
}: {
  className: string
  icon: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded-full bg-current/12 py-px pr-2 pl-1.5 text-[10.5px] font-semibold',
        className
      )}
    >
      {icon}
      <span className="truncate">{children}</span>
    </span>
  )
}

const LOOK: Record<SlayModeHistoryEntry['kind'], { icon: ReactNode; tone: string }> = {
  'back-to-todo': { icon: <CornerUpLeft className="size-3" />, tone: 'text-chart-1' },
  // Retired with Acknowledge: older sessions' entries.
  acknowledge: { icon: <CheckCheck className="size-3" />, tone: 'text-chart-1' },
  snooze: { icon: <AlarmClock className="size-3" />, tone: 'text-warning' },
  unsnooze: { icon: <AlarmClockOff className="size-3" />, tone: 'text-muted-foreground' },
  block: { icon: <Ban className="size-3" />, tone: 'text-destructive' },
  unblock: { icon: <CircleSlash className="size-3" />, tone: 'text-muted-foreground' },
  done: { icon: <CircleCheck className="size-3" />, tone: 'text-success' },
  edit: { icon: <Pencil className="size-3" />, tone: 'text-muted-foreground' },
  triage: { icon: <Inbox className="size-3" />, tone: 'text-chart-2' },
  'not-now': { icon: <ListEnd className="size-3" />, tone: 'text-muted-foreground' },
  'clear-not-now': { icon: <ListRestart className="size-3" />, tone: 'text-muted-foreground' },
  show: { icon: <ArrowRight className="size-3" />, tone: 'text-muted-foreground' },
  slain: { icon: <Sword className="size-3" />, tone: 'text-info' },
  extend: { icon: <Timer className="size-3" />, tone: 'text-muted-foreground' }
}

/** What happened, on the entry's pill. */
function verb(entry: SlayModeHistoryEntry): string {
  const p = entry.payload ?? {}
  switch (entry.kind) {
    case 'back-to-todo':
      return `Back to ${typeof p.label === 'string' ? p.label : 'Todo'}`
    case 'acknowledge':
      return 'Acknowledged'
    case 'snooze':
      return typeof p.until === 'string'
        ? `Snoozed until ${formatSnoozeAt(new Date(p.until), new Date(entry.at))}`
        : 'Snoozed'
    case 'unsnooze':
      return 'Unsnoozed'
    case 'block':
      return typeof p.blockers === 'number' && p.blockers > 0
        ? `Blocked on ${p.blockers} ${p.blockers === 1 ? 'task' : 'tasks'}`
        : typeof p.until === 'string'
          ? `Blocked until ${formatSnoozeAt(new Date(p.until), new Date(entry.at))}`
          : 'Blocked'
    case 'unblock':
      return 'Unblocked'
    case 'done':
      return 'Done'
    case 'edit': {
      const field = editFieldOf(p)
      if (!field) return 'Edited'
      if (field === 'tags') {
        const added = typeof p.added === 'number' ? p.added : 0
        const removed = typeof p.removed === 'number' ? p.removed : 0
        return `Tags +${added} −${removed}`
      }
      return typeof p.to === 'string'
        ? `${TASK_EDIT_LABEL[field]}: ${p.to}`
        : `${TASK_EDIT_LABEL[field]} cleared`
    }
    case 'triage':
      switch (p.action) {
        case 'accept':
          return typeof p.to === 'string' ? `Accepted to ${p.to}` : 'Accepted'
        case 'decline':
          return 'Declined'
        case 'duplicate':
          return 'Marked duplicate'
        case 'snooze':
          return typeof p.until === 'string'
            ? `Snoozed until ${formatSnoozeAt(new Date(p.until), new Date(entry.at))}`
            : 'Snoozed'
        default:
          return 'Triaged'
      }
    case 'show':
      return 'Shown'
    case 'not-now':
      return 'Not now'
    case 'clear-not-now':
      return typeof p.count === 'number'
        ? `${p.count} ${p.count === 1 ? 'task' : 'tasks'} back in line`
        : 'Cleared'
    case 'slain':
      return 'Slain'
    case 'extend':
      return `${typeof p.minutes === 'number' ? p.minutes : '?'} min more`
  }
}

function EntryRow({
  entry,
  spentMs,
  title,
  canShow,
  onShow,
  first,
  last,
  undo,
  redo
}: {
  entry: SlayModeHistoryEntry
  /** Time on the task before this happened; null: not timed. */
  spentMs: number | null
  title: string | null
  canShow: boolean
  onShow: () => void
  first: boolean
  last: boolean
  /** Undo takes this one next: its Undo shows on hover. */
  undo: boolean
  /** Redo takes this one next. */
  redo: boolean
}): React.JSX.Element {
  const { icon, tone } = LOOK[entry.kind]
  const undone = entry.undo === 'undone' || entry.undo === 'final'
  return (
    <Row
      data-testid="slay-mode-history-entry"
      data-kind={entry.kind}
      data-undo={entry.undo ?? undefined}
      time={clockOf(entry.at, false)}
      dot={
        <Dot
          className={
            undone ? 'border-muted-foreground text-muted-foreground' : cn('border-current', tone)
          }
          hollow={undone}
        />
      }
      title={
        entry.kind === 'extend'
          ? 'Session extended'
          : entry.kind === 'clear-not-now'
            ? 'Clear not now'
            : !entry.taskId && typeof entry.payload?.count === 'number'
              ? `${entry.payload.count} tasks`
              : title
      }
      canShow={entry.kind !== 'extend' && canShow}
      onShow={onShow}
      first={first}
      last={last}
      faded={undone}
    >
      <Pill className={undone ? 'text-muted-foreground' : tone} icon={icon}>
        {verb(entry)}
      </Pill>
      {undone && (
        <Pill className="text-muted-foreground" icon={<Undo2 className="size-3" />}>
          Undone
        </Pill>
      )}
      {entry.undo === 'stale' && (
        <SlayModeTip tip="The task changed after this, so this can’t be undone: it’s left as it is">
          <span className="rounded border border-warning/40 px-1 text-[10px] text-warning">
            Changed since
          </span>
        </SlayModeTip>
      )}
      {spentMs !== null && (
        <SlayModeTip tip="Time on the task before this">
          <span className="text-[10.5px] text-muted-foreground tabular-nums">
            {shortSpan(spentMs)}
          </span>
        </SlayModeTip>
      )}
      {undo && (
        <InlineAction
          onClick={() => void undoSlayMode(entry.id)}
          icon={<Undo2 className="size-3" />}
          tip="Undo this action"
          keys="Z"
          shortcut="undo"
        >
          Undo
        </InlineAction>
      )}
      {redo && (
        <InlineAction
          onClick={() => void redoSlayMode(entry.id)}
          icon={<Redo2 className="size-3" />}
          tip="Redo this"
          keys="⇧Z"
          shortcut="redo"
        >
          Redo
        </InlineAction>
      )}
    </Row>
  )
}

function InlineAction({
  onClick,
  icon,
  tip,
  keys,
  shortcut,
  children
}: {
  onClick: () => void
  icon: ReactNode
  tip: string
  keys: string
  shortcut: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <SlayModeTip tip={tip} keys={keys} shortcut={shortcut}>
      <button
        type="button"
        onClick={onClick}
        className="hidden items-center gap-1 rounded px-1 text-[10.5px] text-muted-foreground group-hover/row:inline-flex hover:bg-accent hover:text-foreground"
      >
        {icon}
        {children}
      </button>
    </SlayModeTip>
  )
}

/** "6:41 PM" (`withPeriod`), or "6:41": the clock in the user's region ("18:41"). */
function clockOf(at: number, withPeriod = true): string {
  return formatTime(at, { period: withPeriod })
}

/** "35s", "1m 12s", "2h 5m". */
function shortSpan(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return s % 60 && m < 10 ? `${m}m ${s % 60}s` : `${m}m`
  return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
}

/** "25 min", "1 h 10 min". */
function spanLabel(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 60) return `${minutes} min`
  const rest = minutes % 60
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`
}

function dayLabel(at: number, now: number = Date.now()): string {
  const day = (t: number) => new Date(t).toDateString()
  if (day(at) === day(now)) return 'Today'
  if (day(at) === day(now - 86_400_000)) return 'Yesterday'
  return formatWeekday(at, 'long').concat(
    now - at > 6 * 86_400_000 ? `, ${formatMonthDay(at)}` : ''
  )
}
