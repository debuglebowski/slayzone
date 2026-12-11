import { useState, type ReactNode } from 'react'
import { Search, X } from 'lucide-react'
import { cn, useNow } from '@slayzone/ui'
import {
  describeSnoozeWatchState,
  SNOOZE_WATCH_LIMIT,
  snoozeWatchMet,
  type SnoozeWatchState,
  type Task
} from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import { isTerminalStatus, type ColumnConfig } from '@slayzone/workflow'
import { BlockerStatusIcon } from './BlockerStatusIcon'
import { DEFAULT_WATCH_STATE, WatchStateSelect } from './WatchStateSelect'

export const WATCH_LABEL = 'font-mono text-xs uppercase tracking-wide text-muted-foreground'

/** A task picked, and the state it waits for. */
export interface TaskWatch {
  taskId: string
  state: SnoozeWatchState
}

/** The board the picker searches: its tasks, and each one's project columns. */
export interface WatchBoard {
  tasks: readonly Task[]
  columnsOf: (task: Task | undefined) => ColumnConfig[] | null | undefined
  /** Each one's project, beside it (its name and color); absent: not shown. */
  projectOf?: (task: Task | undefined) => Pick<Project, 'name' | 'color'> | undefined
}

/** The picker's board, from the board's tasks and projects (`useBoardTasksAndProjects`). */
export function watchBoardOf(
  loaded: { tasks: readonly Task[]; projects: readonly Project[] } | undefined
): WatchBoard {
  const projectOf = (task: Task | undefined) =>
    task ? loaded?.projects.find((p) => p.id === task.project_id) : undefined
  return {
    tasks: loaded?.tasks ?? [],
    columnsOf: (task) => projectOf(task)?.columns_config,
    projectOf
  }
}

/** Most results the picker lists (it scrolls). */
const RESULT_LIMIT = 50

/**
 * The tasks to offer, best first: with a query, titles starting with it, then the rest
 * matching; each group open tasks before done or canceled ones, the most recently
 * changed first.
 */
function rankTasks(tasks: readonly Task[], board: WatchBoard, q: string): Task[] {
  const rank = (t: Task): number =>
    (q && !t.title.toLowerCase().startsWith(q) ? 2 : 0) +
    (isTerminalStatus(t.status, board.columnsOf(t)) ? 1 : 0)
  const changed = (t: Task): number => Date.parse(t.updated_at ?? '') || 0
  return tasks
    .map((t) => ({ t, rank: rank(t), at: changed(t) }))
    .sort((a, b) => a.rank - b.rank || b.at - a.at)
    .map((r) => r.t)
}

/** How long ago, short: "5m", "2h", "3d", "4mo". */
function shortAge(iso: string | null | undefined, now: number): string | null {
  const at = Date.parse(iso ?? '')
  if (!Number.isFinite(at)) return null
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  if (minutes < 60) return `${Math.max(1, minutes)}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  return days < 30 ? `${days}d` : `${Math.round(days / 30)}mo`
}

/** A title, the part matching `q` raised. */
function Highlighted({ title, q }: { title: string; q: string }): React.ReactNode {
  const at = q ? title.toLowerCase().indexOf(q) : -1
  if (at < 0) return title
  return (
    <>
      {title.slice(0, at)}
      <span className="font-semibold text-foreground">{title.slice(at, at + q.length)}</span>
      {title.slice(at + q.length)}
    </>
  )
}

/** A task's project: its color dot and name. */
function ProjectTag({ project }: { project: Pick<Project, 'name' | 'color'> | undefined }) {
  if (!project?.name) return null
  return (
    <span className="flex max-w-40 shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
      <span className="truncate">{project.name}</span>
    </span>
  )
}

/**
 * The picks already so, read from the board (a status; an agent state is the hub's to
 * judge): waiting on them would end at once. Each in words: "Alpha is done".
 */
export function watchesAlreadyMet(watches: readonly TaskWatch[], board: WatchBoard): string[] {
  const byId = new Map(board.tasks.map((t) => [t.id, t]))
  const met: string[] = []
  for (const w of watches) {
    if (w.state.kind === 'agent') continue
    const task = byId.get(w.taskId)
    if (!task) continue
    const columns = board.columnsOf(task)
    if (
      snoozeWatchMet(w.state, {
        status: task.status,
        columns,
        mainState: undefined,
        agentGroup: 'none'
      })
    )
      met.push(`${task.title} ${describeSnoozeWatchState(w.state, columns)}`)
  }
  return met
}

/**
 * Pick tasks to wait for, each with the state it waits for (a column of its project,
 * done, where its agent stands): a search (↑/↓, Enter adds; Backspace on an empty search
 * drops the last), then the picks, each with its state. Snooze's "until a task…" and the
 * Blocked dialog's "blocked on" share it. Enter on an empty search is `onSubmit`.
 */
export function TaskWatchPicker({
  board,
  watches,
  onChange,
  excludeTaskIds,
  label,
  placeholder,
  fullPlaceholder,
  ariaLabel,
  removeLabel,
  onSubmit,
  testIdPrefix,
  autoFocus = true,
  inputRef,
  look = 'flush',
  children
}: {
  board: WatchBoard
  watches: readonly TaskWatch[]
  onChange: (watches: TaskWatch[]) => void
  /** Tasks that cannot be picked (the ones it is for). */
  excludeTaskIds: readonly string[]
  /** Above the picks: "until", "on" (flush only). */
  label: string
  placeholder: string
  /** The search's placeholder once it holds as many as it can. */
  fullPlaceholder: string
  ariaLabel: string
  /** A pick's remove button, given its title: "Stop waiting for Alpha". */
  removeLabel: (title: string) => string
  onSubmit: () => void
  /** `<prefix>-search`, `-result`, `-watch`. */
  testIdPrefix: string
  autoFocus?: boolean
  /** The search field, to focus it from around the picker. */
  inputRef?: React.Ref<HTMLInputElement>
  /**
   * flush: a big search line across the dialog, the picks listed under it (Snooze).
   * raised: a search field in a raised card, the picks as tokens inside it (Blocked).
   */
  look?: 'flush' | 'raised'
  /** More below the picks, while there are any (Snooze's match and time limit; flush only). */
  children?: ReactNode
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const taskById = new Map(board.tasks.map((t) => [t.id, t]))
  const chosen = new Set(watches.map((w) => w.taskId))
  const excluded = new Set(excludeTaskIds)
  const q = query.trim().toLowerCase()
  const ranked = rankTasks(
    board.tasks.filter(
      (t) =>
        !excluded.has(t.id) &&
        !chosen.has(t.id) &&
        !t.archived_at &&
        !t.is_temporary &&
        (!q || t.title.toLowerCase().includes(q))
    ),
    board,
    q
  ).slice(0, RESULT_LIMIT)
  // Listed open first, then done or canceled: the keys walk them in that order.
  const isOver = (t: Task): boolean => isTerminalStatus(t.status, board.columnsOf(t))
  const open = ranked.filter((t) => !isOver(t))
  const over = ranked.filter(isOver)
  const results = [...open, ...over]
  const active = Math.min(selected, results.length - 1)
  const full = watches.length >= SNOOZE_WATCH_LIMIT
  const raised = look === 'raised'
  // The ages ("5m", "3h") count in minutes: a minute's tick keeps them current.
  const now = useNow(60_000)

  const add = (task: Task | undefined): void => {
    if (!task || full) return
    onChange([...watches, { taskId: task.id, state: DEFAULT_WATCH_STATE }])
    setQuery('')
    setSelected(0)
  }
  const setState = (i: number, state: SnoozeWatchState): void =>
    onChange(watches.map((w, j) => (j === i ? { ...w, state } : w)))
  const remove = (i: number): void => onChange(watches.filter((_, j) => j !== i))

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (results.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setSelected((active + step + results.length) % results.length)
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      // With a query: add the task picked. Without one: submit with what is chosen.
      if (q && results.length > 0) add(results[active])
      else onSubmit()
    } else if (e.key === 'Backspace' && !query && watches.length > 0) {
      onChange(watches.slice(0, -1))
    }
  }

  const input = (
    <input
      ref={inputRef}
      autoFocus={autoFocus}
      data-testid={`${testIdPrefix}-search`}
      aria-label={ariaLabel}
      placeholder={watches.length > 0 && raised ? '' : full ? fullPlaceholder : placeholder}
      disabled={full}
      value={query}
      onChange={(e) => {
        setQuery(e.target.value)
        setSelected(0)
      }}
      onKeyDown={onKeyDown}
      className={cn(
        'min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/60',
        raised ? 'min-w-40 text-[15px]' : 'font-mono text-xl'
      )}
    />
  )

  const row = (task: Task, i: number): React.JSX.Element => {
    const age = shortAge(task.updated_at, now)
    return (
      <button
        key={task.id}
        ref={i === active ? (el) => el?.scrollIntoView?.({ block: 'nearest' }) : undefined}
        type="button"
        role="option"
        tabIndex={-1}
        aria-selected={i === active}
        data-testid={`${testIdPrefix}-result`}
        onMouseMove={() => setSelected(i)}
        onClick={() => add(task)}
        className={cn(
          'flex w-full items-center gap-3 rounded-lg py-2 text-left text-sm',
          raised ? 'px-2.5' : 'px-3',
          i === active
            ? cn(raised ? 'bg-surface-3' : 'bg-accent', 'text-foreground')
            : 'text-foreground/80'
        )}
      >
        <span className="flex size-3.5 shrink-0 items-center justify-center">
          <BlockerStatusIcon task={task} columns={board.columnsOf(task)} />
        </span>
        <span data-part="title" className="min-w-0 flex-1 truncate">
          <Highlighted title={task.title} q={q} />
        </span>
        <ProjectTag project={board.projectOf?.(task)} />
        {age && (
          <span className="w-7 shrink-0 text-right text-[11px] text-muted-foreground/60 tabular-nums">
            {age}
          </span>
        )}
        <kbd
          className={cn(
            'shrink-0 rounded border border-border px-1 font-sans text-[10px] text-muted-foreground/60',
            i !== active && 'invisible'
          )}
        >
          ↵
        </kbd>
      </button>
    )
  }

  const group = (name: string, tasks: Task[], from: number): React.ReactNode =>
    tasks.length > 0 && (
      <>
        <span className={cn(WATCH_LABEL, 'px-2.5 pt-2.5 pb-1 text-[11px]')}>{name}</span>
        {tasks.map((t, i) => row(t, from + i))}
      </>
    )

  const list = (q || watches.length === 0) && (
    <div
      role="listbox"
      aria-label="Tasks"
      className={cn(
        'flex max-h-80 flex-col gap-0.5 overflow-y-auto',
        raised ? 'pt-1' : 'px-6 pb-3'
      )}
    >
      {results.length === 0 ? (
        <div className="px-3 py-2 text-sm text-muted-foreground">no task matches</div>
      ) : (
        <>
          {group(q ? 'matches' : 'open · recent', open, 0)}
          {group('done', over, open.length)}
        </>
      )}
    </div>
  )

  if (raised) {
    return (
      <>
        <div
          className="flex min-h-[46px] flex-wrap items-center gap-2 rounded-[9px] border border-border bg-modal px-3 py-2"
          onMouseDown={(e) => {
            // A click on the field's blank space types into the search.
            if (e.target === e.currentTarget) {
              e.preventDefault()
              e.currentTarget.querySelector('input')?.focus()
            }
          }}
        >
          <Search className="size-4 shrink-0 text-muted-foreground/60" />
          {watches.map((watch, i) => {
            const task = taskById.get(watch.taskId)
            return (
              <span
                key={watch.taskId}
                data-testid={`${testIdPrefix}-watch`}
                className="inline-flex max-w-full items-center gap-2 rounded-md bg-surface-3 py-0.5 pr-1 pl-2 text-[13px]"
              >
                <span className="flex size-3 shrink-0 items-center justify-center">
                  {task && <BlockerStatusIcon task={task} columns={board.columnsOf(task)} />}
                </span>
                <span className="max-w-56 truncate">{task?.title ?? 'a task'}</span>
                <WatchStateSelect
                  value={watch.state}
                  onChange={(state) => setState(i, state)}
                  columns={board.columnsOf(task)}
                  ariaLabel={`State of ${task?.title ?? 'the task'}`}
                  className="h-6 gap-1 border-0 border-l border-border bg-transparent px-2 text-xs text-muted-foreground shadow-none dark:bg-transparent"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={removeLabel(task?.title ?? 'the task')}
                  onClick={() => remove(i)}
                  className="shrink-0 text-muted-foreground/60 hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </span>
            )
          })}
          {input}
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            <kbd className="rounded border border-border px-1 font-sans text-[10px] text-muted-foreground/60">
              ↑↓
            </kbd>
            <kbd className="rounded border border-border px-1 font-sans text-[10px] text-muted-foreground/60">
              ↵
            </kbd>
          </span>
        </div>
        {list}
      </>
    )
  }

  return (
    <>
      <div className="flex items-center gap-4 border-l-2 border-primary py-4 pr-9 pl-[34px]">
        {input}
      </div>

      {list}

      {watches.length > 0 && (
        <div className="flex flex-col gap-1.5 px-9 pb-3">
          <span className={WATCH_LABEL}>{label}</span>
          {watches.map((watch, i) => {
            const task = taskById.get(watch.taskId)
            return (
              <div
                key={watch.taskId}
                data-testid={`${testIdPrefix}-watch`}
                className="flex items-center gap-3 rounded-lg border border-border bg-surface-1 py-1.5 pr-2 pl-3 text-sm"
              >
                <span className="flex size-3.5 shrink-0 items-center justify-center">
                  {task && <BlockerStatusIcon task={task} columns={board.columnsOf(task)} />}
                </span>
                <span className="min-w-0 flex-1 truncate">{task?.title ?? 'a task'}</span>
                <ProjectTag project={board.projectOf?.(task)} />
                <WatchStateSelect
                  value={watch.state}
                  onChange={(state) => setState(i, state)}
                  columns={board.columnsOf(task)}
                  ariaLabel={`State of ${task?.title ?? 'the task'}`}
                  className="w-44"
                />
                <button
                  type="button"
                  aria-label={removeLabel(task?.title ?? 'the task')}
                  onClick={() => remove(i)}
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            )
          })}
          {children}
        </div>
      )}
    </>
  )
}
