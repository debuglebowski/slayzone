import { useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { cn } from '@slayzone/ui'
import {
  describeSnoozeWatchState,
  SNOOZE_WATCH_LIMIT,
  snoozeWatchMet,
  type SnoozeWatchState,
  type Task
} from '@slayzone/task-contracts'
import type { ColumnConfig } from '@slayzone/workflow'
import { DEFAULT_WATCH_STATE, WatchStateSelect } from './WatchStateSelect'

export const WATCH_ROW =
  'flex w-full items-center gap-3 px-9 py-2.5 text-left font-mono text-[14px]'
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
  children
}: {
  board: WatchBoard
  watches: readonly TaskWatch[]
  onChange: (watches: TaskWatch[]) => void
  /** Tasks that cannot be picked (the ones it is for). */
  excludeTaskIds: readonly string[]
  /** Above the picks: "until", "on". */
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
  /** More below the picks, while there are any (Snooze's match and time limit). */
  children?: ReactNode
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const taskById = new Map(board.tasks.map((t) => [t.id, t]))
  const chosen = new Set(watches.map((w) => w.taskId))
  const excluded = new Set(excludeTaskIds)
  const q = query.trim().toLowerCase()
  const results = board.tasks
    .filter(
      (t) =>
        !excluded.has(t.id) &&
        !chosen.has(t.id) &&
        !t.archived_at &&
        !t.is_temporary &&
        (!q || t.title.toLowerCase().includes(q))
    )
    .slice(0, 8)
  const active = Math.min(selected, results.length - 1)
  const full = watches.length >= SNOOZE_WATCH_LIMIT

  const add = (task: Task | undefined): void => {
    if (!task || full) return
    onChange([...watches, { taskId: task.id, state: DEFAULT_WATCH_STATE }])
    setQuery('')
    setSelected(0)
  }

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

  return (
    <>
      <div className="flex items-center gap-4 border-l-2 border-primary py-4 pr-9 pl-[34px]">
        <input
          ref={inputRef}
          autoFocus={autoFocus}
          data-testid={`${testIdPrefix}-search`}
          aria-label={ariaLabel}
          placeholder={full ? fullPlaceholder : placeholder}
          disabled={full}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setSelected(0)
          }}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent font-mono text-xl text-foreground outline-none placeholder:text-muted-foreground/60"
        />
      </div>

      {(q || watches.length === 0) && (
        <div role="listbox" aria-label="Tasks" className="pb-2">
          {results.length === 0 ? (
            <div className={cn(WATCH_ROW, 'text-muted-foreground')}>no task matches</div>
          ) : (
            results.map((task, i) => (
              <button
                key={task.id}
                type="button"
                role="option"
                aria-selected={i === active}
                data-testid={`${testIdPrefix}-result`}
                onMouseMove={() => setSelected(i)}
                onClick={() => add(task)}
                className={cn(
                  WATCH_ROW,
                  i === active ? 'bg-accent text-foreground' : 'text-muted-foreground'
                )}
              >
                <span className="min-w-0 flex-1 truncate">{task.title}</span>
              </button>
            ))
          )}
        </div>
      )}

      {watches.length > 0 && (
        <div className="flex flex-col gap-1 px-9 pb-3">
          <span className={WATCH_LABEL}>{label}</span>
          {watches.map((watch, i) => {
            const task = taskById.get(watch.taskId)
            return (
              <div
                key={watch.taskId}
                data-testid={`${testIdPrefix}-watch`}
                className="flex items-center gap-2 text-sm"
              >
                <span className="min-w-0 flex-1 truncate">{task?.title ?? 'a task'}</span>
                <WatchStateSelect
                  value={watch.state}
                  onChange={(state) =>
                    onChange(watches.map((w, j) => (j === i ? { ...w, state } : w)))
                  }
                  columns={board.columnsOf(task)}
                  ariaLabel={`State of ${task?.title ?? 'the task'}`}
                  className="w-44"
                />
                <button
                  type="button"
                  aria-label={removeLabel(task?.title ?? 'the task')}
                  onClick={() => onChange(watches.filter((_, j) => j !== i))}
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
