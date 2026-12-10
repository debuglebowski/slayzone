import type { ReactNode } from 'react'
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'
import {
  AlarmClock,
  AlarmClockOff,
  ArrowRight,
  Ban,
  CheckCheck,
  CircleCheck,
  CircleSlash,
  History,
  Redo2,
  Sword,
  Timer,
  Undo2
} from 'lucide-react'
import type {
  SuperSlayHistoryEntry,
  SuperSlaySessionMeta,
  SuperSlaySessionRecord
} from '@slayzone/history/shared'
import { superSlayLengthLabel } from '@slayzone/tabs-state'
import { cn } from '@slayzone/ui'
import { getTrpcClient } from '../trpc'
import { formatSnoozeAt } from '../snooze-time'
import {
  redoSuperSlay,
  undoSuperSlay,
  useSuperSlayHistory,
  useSuperSlayUndoable
} from './superSlayHistory'
import { useSuperSlay } from './superSlayStore'
import type { SuperSlayBoard } from './useSuperSlayData'

const PAGE = 10

/**
 * SuperSlay's History panel: what happened in this session and every one before it,
 * newest first, each session under a header of its own (when, how long, what it
 * counted), and undo / redo of the session's actions (Z, ⇧Z). A task's title shows it.
 */
export function SuperSlayHistoryPanel({
  board,
  sessionMinutes,
  onShow
}: {
  board: SuperSlayBoard
  /** This session's length (minutes); 0: none. */
  sessionMinutes: number
  onShow: (taskId: string) => void
}): React.JSX.Element {
  const session = useSuperSlay((s) => s.session)
  const entries = useSuperSlayHistory((s) => s.entries)
  const unsaved = useSuperSlayHistory((s) => s.unsaved)
  const endedSaved = useSuperSlayHistory((s) => s.endedSaved)
  const { canUndo, canRedo } = useSuperSlayUndoable()
  // Sessions before this one: from the hub, page by page.
  const past = useInfiniteQuery({
    // Read again as a session starts, and once the one before is saved as ended.
    queryKey: ['superslay-history', session?.id ?? null, endedSaved],
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam }) =>
      getTrpcClient().history.superslay.listSessions.query({ before: pageParam, limit: PAGE }),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.nextBefore,
    retry: false
  })
  const sessions = (past.data?.pages ?? [])
    .flatMap((p) => p.sessions)
    .filter((s) => s.id !== session?.id)
  const taskTitle = (taskId: string, record?: SuperSlaySessionRecord): string | null =>
    board.tasks.find((t) => t.id === taskId)?.title ?? record?.titles[taskId] ?? null
  const onBoard = (taskId: string): boolean => board.tasks.some((t) => t.id === taskId)

  return (
    <section
      data-testid="superslay-history"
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
          keyHint="Z"
          icon={<Undo2 className="size-3.5" />}
          disabled={!canUndo}
          onClick={() => void undoSuperSlay()}
          testId="superslay-undo"
        />
        <HistoryButton
          label="Redo"
          keyHint="⇧Z"
          icon={<Redo2 className="size-3.5" />}
          disabled={!canRedo}
          onClick={() => void redoSuperSlay()}
          testId="superslay-redo"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
        {session && (
          <SessionSection
            testId="superslay-history-current"
            title="This session"
            startedAt={session.startedAt}
            endedAt={null}
            meta={{
              lengthMinutes: sessionMinutes,
              extendedMs: session.extendedMs,
              slain: session.tally?.slain ?? 0,
              done: session.tally?.done ?? 0,
              projectIds: []
            }}
            entries={entries}
            projects={board.projects}
            titleOf={(id) => taskTitle(id)}
            onBoard={onBoard}
            onShow={onShow}
            note={
              unsaved
                ? 'This hub keeps no SuperSlay history: this session stays in this window.'
                : null
            }
          />
        )}
        {sessions.map((s) => (
          <SessionSection
            key={s.id}
            testId="superslay-history-session"
            title={dayLabel(s.startedAt)}
            startedAt={s.startedAt}
            endedAt={s.endedAt ?? s.events.at(-1)?.at ?? null}
            meta={s.meta}
            entries={s.events}
            projects={board.projects}
            titleOf={(id) => taskTitle(id, s)}
            onBoard={onBoard}
            onShow={onShow}
            note={null}
          />
        ))}
        {past.hasNextPage && (
          <button
            type="button"
            onClick={() => void past.fetchNextPage()}
            disabled={past.isFetchingNextPage}
            data-testid="superslay-history-more"
            className="mx-auto my-2 block rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            {past.isFetchingNextPage ? 'Loading…' : 'Earlier sessions'}
          </button>
        )}
        {!session && sessions.length === 0 && !past.isPending && (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">No sessions yet.</div>
        )}
      </div>
    </section>
  )
}

function HistoryButton({
  label,
  keyHint,
  icon,
  disabled,
  onClick,
  testId
}: {
  label: string
  keyHint: string
  icon: ReactNode
  disabled: boolean
  onClick: () => void
  testId: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      title={`${label} (${keyHint})`}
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
  )
}

/** One session: its header, then its entries, newest first. */
function SessionSection({
  testId,
  title,
  startedAt,
  endedAt,
  meta,
  entries,
  projects,
  titleOf,
  onBoard,
  onShow,
  note
}: {
  testId: string
  title: string
  startedAt: number
  /** Null: still running. */
  endedAt: number | null
  meta: SuperSlaySessionMeta
  entries: readonly SuperSlayHistoryEntry[]
  projects: SuperSlayBoard['projects']
  titleOf: (taskId: string) => string | null
  onBoard: (taskId: string) => boolean
  onShow: (taskId: string) => void
  note: string | null
}): React.JSX.Element {
  const projectNames = meta.projectIds
    .map((id) => projects.find((p) => p.id === id)?.name)
    .filter((n): n is string => !!n)
  const facts = [
    `${clock(startedAt)}${endedAt ? `–${clock(endedAt)}` : ''}`,
    endedAt ? duration(endedAt - startedAt) : null,
    `${meta.slain} slain`,
    `${meta.done} done`,
    meta.lengthMinutes ? superSlayLengthLabel(meta.lengthMinutes) : null,
    projectNames.length ? projectNames.join(', ') : null
  ].filter(Boolean)
  return (
    <div data-testid={testId} className="mb-2">
      <div className="sticky top-0 z-10 flex items-baseline gap-2 bg-surface-1 px-1 py-1.5">
        <span className="shrink-0 text-[11px] font-semibold tracking-wide text-foreground uppercase">
          {title}
        </span>
        <span className="min-w-0 truncate text-[11px] text-muted-foreground">
          {facts.join(' · ')}
        </span>
      </div>
      {note && <div className="px-2 pb-1 text-[11px] text-muted-foreground">{note}</div>}
      {entries.length === 0 ? (
        <div className="px-2 py-1 text-xs text-muted-foreground">Nothing yet.</div>
      ) : (
        [...entries]
          .reverse()
          .map((e) => (
            <EntryRow
              key={e.id}
              entry={e}
              title={e.taskId ? titleOf(e.taskId) : null}
              canShow={!!e.taskId && onBoard(e.taskId)}
              onShow={() => e.taskId && onShow(e.taskId)}
            />
          ))
      )}
    </div>
  )
}

const LOOK: Record<SuperSlayHistoryEntry['kind'], { icon: ReactNode; tone: string }> = {
  acknowledge: { icon: <CheckCheck className="size-3.5" />, tone: 'text-warning' },
  snooze: { icon: <AlarmClock className="size-3.5" />, tone: 'text-muted-foreground' },
  unsnooze: { icon: <AlarmClockOff className="size-3.5" />, tone: 'text-muted-foreground' },
  block: { icon: <Ban className="size-3.5" />, tone: 'text-destructive' },
  unblock: { icon: <CircleSlash className="size-3.5" />, tone: 'text-muted-foreground' },
  done: { icon: <CircleCheck className="size-3.5" />, tone: 'text-success' },
  show: { icon: <ArrowRight className="size-3.5" />, tone: 'text-muted-foreground' },
  slain: { icon: <Sword className="size-3.5" />, tone: 'text-foreground' },
  extend: { icon: <Timer className="size-3.5" />, tone: 'text-info' }
}

/** What an entry says, before its task's title. */
function verb(entry: SuperSlayHistoryEntry): string {
  const p = entry.payload ?? {}
  switch (entry.kind) {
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
          : 'Marked blocked'
    case 'unblock':
      return 'Unblocked'
    case 'done':
      return 'Done'
    case 'show':
      return p.via === 'prev' ? 'Back to' : p.via === 'pick' ? 'Picked' : 'Moved on to'
    case 'slain':
      return 'Slain'
    case 'extend':
      return `Kept going · ${typeof p.minutes === 'number' ? p.minutes : '?'} min more`
  }
}

function EntryRow({
  entry,
  title,
  canShow,
  onShow
}: {
  entry: SuperSlayHistoryEntry
  title: string | null
  canShow: boolean
  onShow: () => void
}): React.JSX.Element {
  const { icon, tone } = LOOK[entry.kind]
  const undone = entry.undo === 'undone' || entry.undo === 'final'
  const quiet = entry.kind === 'show'
  return (
    <div
      data-testid="superslay-history-entry"
      data-kind={entry.kind}
      data-undo={entry.undo ?? undefined}
      className={cn(
        'flex min-h-7 items-center gap-2 rounded-md px-1.5 text-xs',
        quiet ? 'text-muted-foreground' : 'text-foreground'
      )}
    >
      <span className="w-9 shrink-0 text-[11px] text-muted-foreground tabular-nums">
        {clock(entry.at)}
      </span>
      <span className={cn('shrink-0', tone, undone && 'opacity-50')}>{icon}</span>
      <span
        className={cn(
          'flex min-w-0 flex-1 items-baseline gap-1',
          undone && 'line-through opacity-60'
        )}
      >
        <span className="shrink-0">{verb(entry)}</span>
        {entry.taskId &&
          (canShow ? (
            <button
              type="button"
              onClick={onShow}
              title="Show this task"
              className="min-w-0 truncate text-left font-medium hover:underline"
            >
              {title ?? 'a task'}
            </button>
          ) : (
            <span className="min-w-0 truncate text-muted-foreground">
              {title ?? 'a task no longer here'}
            </span>
          ))}
      </span>
      {entry.undo && (
        <span
          className={cn(
            'shrink-0 rounded px-1 text-[10px]',
            entry.undo === 'stale'
              ? 'bg-warning/10 text-warning'
              : 'bg-muted-foreground/10 text-muted-foreground'
          )}
        >
          {entry.undo === 'stale' ? 'Changed since' : 'Undone'}
        </span>
      )}
    </div>
  )
}

const clock = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function duration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 60) return `${minutes} min`
  const rest = minutes % 60
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`
}

function dayLabel(at: number, now: number = Date.now()): string {
  const day = (t: number) => new Date(t).toDateString()
  if (day(at) === day(now)) return 'Today'
  if (day(at) === day(now - 86_400_000)) return 'Yesterday'
  return new Date(at).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
}
