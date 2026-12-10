import { useState } from 'react'
import { ArrowLeft, X } from 'lucide-react'
import {
  Button,
  cn,
  SegmentedControl,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@slayzone/ui'
import {
  describeSnoozeWatchState,
  SNOOZE_WATCH_LIMIT,
  snoozeWatchMet,
  type SnoozeWakeOn,
  type SnoozeWatchState,
  type Task
} from '@slayzone/task-contracts'
import { resolveColumns, type ColumnConfig } from '@slayzone/workflow'
import { parseSnoozeText } from './snooze-text'
import { formatSnoozeAt } from './snooze-time'
import { useBoardTasksAndProjects } from './useBoardTasks'

/** A state as a Select value: `category:completed`, `status:<column id>`, `agent:stopped`. */
type StateKey = string
const keyOf = (state: SnoozeWatchState): StateKey =>
  state.kind === 'status'
    ? `status:${state.status}`
    : state.kind === 'category'
      ? `category:${state.category}`
      : `agent:${state.agent}`
function stateOf(key: StateKey): SnoozeWatchState {
  const at = key.indexOf(':')
  const kind = key.slice(0, at)
  const value = key.slice(at + 1)
  if (kind === 'status') return { kind: 'status', status: value }
  if (kind === 'category') return { kind: 'category', category: value as 'completed' }
  return { kind: 'agent', agent: value as 'stopped' }
}

/** What a new watch waits for until the user says otherwise: the task being done. */
const DEFAULT_STATE: SnoozeWatchState = { kind: 'category', category: 'completed' }

const AGENT_STATES: ReadonlyArray<SnoozeWatchState & { kind: 'agent' }> = [
  { kind: 'agent', agent: 'stopped' },
  { kind: 'agent', agent: 'needs-you' },
  { kind: 'agent', agent: 'running' }
]

const ROW = 'flex w-full items-center gap-3 px-9 py-2.5 text-left font-mono text-[14px]'
const LABEL = 'font-mono text-xs uppercase tracking-wide text-muted-foreground'

/**
 * The snooze dialog's "until a task…": pick the tasks to wait for, each with the state
 * it waits for (a column of its project, done, or where its agent stands), whether all
 * or any of them must get there, and optionally a time at the latest. Refuses what is
 * already so for a status (the hub refuses an agent state already so; `error` shows it).
 */
export function SnoozeWaitPicker({
  excludeTaskIds,
  initial,
  initialUntil,
  error,
  busy,
  onBack,
  onSnooze
}: {
  /** Tasks that cannot be waited for: the ones being snoozed. */
  excludeTaskIds: readonly string[]
  /** The current wait, to change it. */
  initial?: SnoozeWakeOn | null
  initialUntil?: string | null
  /** Why the last try was refused. */
  error: string | null
  busy: boolean
  onBack: () => void
  onSnooze: (wakeOn: SnoozeWakeOn, until: string | null) => void
}): React.JSX.Element {
  const board = useBoardTasksAndProjects({ enabled: true })
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const [watches, setWatches] = useState<SnoozeWakeOn['watches']>(
    () => initial?.watches.map(({ taskId, state }) => ({ taskId, state })) ?? []
  )
  const [match, setMatch] = useState<'all' | 'any'>(initial?.match ?? 'all')
  const [limitText, setLimitText] = useState('')
  const now = new Date()

  const tasks = board?.tasks ?? []
  const taskById = new Map(tasks.map((t) => [t.id, t]))
  const columnsOf = (task: Task | undefined): ColumnConfig[] | null | undefined =>
    task ? board?.projects.find((p) => p.id === task.project_id)?.columns_config : undefined

  const chosen = new Set(watches.map((w) => w.taskId))
  const excluded = new Set(excludeTaskIds)
  const q = query.trim().toLowerCase()
  const results = tasks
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
    setWatches([...watches, { taskId: task.id, state: DEFAULT_STATE }])
    setQuery('')
    setSelected(0)
  }

  // A limit typed ("fri", "3 days"); the current one when changing a wait.
  const typedLimit = limitText.trim() ? parseSnoozeText(limitText, now) : null
  const limit =
    typedLimit ??
    (!limitText.trim() && initialUntil && new Date(initialUntil) > now
      ? new Date(initialUntil)
      : null)
  const limitBad = !!limitText.trim() && (!typedLimit || typedLimit <= now)

  // Already so (a status, read from the board): waiting would wake at once.
  const alreadyMet = watches.filter((w) => {
    if (w.state.kind === 'agent') return false
    const task = taskById.get(w.taskId)
    return (
      !!task &&
      snoozeWatchMet(w.state, {
        status: task.status,
        columns: columnsOf(task),
        mainState: undefined,
        agentGroup: 'none'
      })
    )
  })
  const wakesAtOnce =
    watches.length > 0 &&
    (match === 'any' ? alreadyMet.length > 0 : alreadyMet.length === watches.length)
  const hint = limitBad
    ? 'no time in the limit'
    : wakesAtOnce
      ? `${alreadyMet
          .map((w) => {
            const task = taskById.get(w.taskId)
            return `${task?.title ?? 'a task'} ${describeSnoozeWatchState(w.state, columnsOf(task))}`
          })
          .join(', ')} already`
      : error
  const canSnooze = watches.length > 0 && !limitBad && !wakesAtOnce && !busy

  const submit = (): void => {
    if (canSnooze) onSnooze({ match, watches }, limit ? limit.toISOString() : null)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (results.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setSelected((active + step + results.length) % results.length)
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      // With a query: add the task picked. Without one: snooze with what is chosen.
      if (q && results.length > 0) add(results[active])
      else submit()
    } else if (e.key === 'Backspace' && !query && watches.length > 0) {
      setWatches(watches.slice(0, -1))
    }
  }

  return (
    <div data-testid="snooze-wait">
      <div className="flex items-center gap-4 border-l-2 border-primary py-4 pr-9 pl-[34px]">
        <input
          autoFocus
          data-testid="snooze-wait-search"
          aria-label="Task to wait for"
          placeholder={full ? 'That is as many as one snooze waits for' : 'Wait for a task…'}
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
            <div className={cn(ROW, 'text-muted-foreground')}>no task matches</div>
          ) : (
            results.map((task, i) => (
              <button
                key={task.id}
                type="button"
                role="option"
                aria-selected={i === active}
                data-testid="snooze-wait-result"
                onMouseMove={() => setSelected(i)}
                onClick={() => add(task)}
                className={cn(
                  ROW,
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
          <span className={LABEL}>until</span>
          {watches.map((watch, i) => {
            const task = taskById.get(watch.taskId)
            const columns = resolveColumns(columnsOf(task))
            return (
              <div
                key={watch.taskId}
                data-testid="snooze-wait-watch"
                className="flex items-center gap-2 text-sm"
              >
                <span className="min-w-0 flex-1 truncate">{task?.title ?? 'a task'}</span>
                <Select
                  value={keyOf(watch.state)}
                  onValueChange={(key) =>
                    setWatches(watches.map((w, j) => (j === i ? { ...w, state: stateOf(key) } : w)))
                  }
                >
                  <SelectTrigger
                    size="sm"
                    aria-label={`State of ${task?.title ?? 'the task'}`}
                    className="w-44"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={keyOf(DEFAULT_STATE)}>is done</SelectItem>
                    <SelectGroup>
                      <SelectLabel>Status</SelectLabel>
                      {columns.map((c) => (
                        <SelectItem key={c.id} value={`status:${c.id}`}>
                          is in {c.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                    <SelectGroup>
                      <SelectLabel>Agent</SelectLabel>
                      {AGENT_STATES.map((s) => (
                        <SelectItem key={s.agent} value={keyOf(s)}>
                          {describeSnoozeWatchState(s)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <button
                  type="button"
                  aria-label={`Stop waiting for ${task?.title ?? 'the task'}`}
                  onClick={() => setWatches(watches.filter((_, j) => j !== i))}
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            )
          })}
          {watches.length > 1 && (
            <SegmentedControl
              label="Wake when"
              value={match}
              onChange={setMatch}
              options={[
                ['all', 'all get there'],
                ['any', 'any gets there']
              ]}
              testIdPrefix="snooze-wait-match"
              className="mt-2 self-start"
            />
          )}
          <div className="mt-2 flex items-center gap-3">
            <span className={cn(LABEL, 'shrink-0')}>at the latest</span>
            <input
              data-testid="snooze-wait-limit"
              aria-label="At the latest"
              placeholder={limit ? formatSnoozeAt(limit, now) : 'optional: fri, 3 days…'}
              value={limitText}
              onChange={(e) => setLimitText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  submit()
                }
              }}
              className="min-w-0 flex-1 bg-transparent font-mono text-sm text-foreground outline-none placeholder:text-muted-foreground/60"
            />
            {typedLimit && !limitBad && (
              <span className={cn(LABEL, 'shrink-0')}>{formatSnoozeAt(typedLimit, now)}</span>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 border-t border-border px-9 py-3">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="size-3.5" />
          Back
        </Button>
        {hint && (
          <span
            data-testid="snooze-wait-hint"
            className="min-w-0 flex-1 truncate text-right font-mono text-xs text-muted-foreground"
          >
            {hint}
          </span>
        )}
        <Button size="sm" data-testid="snooze-wait-submit" onClick={submit} disabled={!canSnooze}>
          Snooze
        </Button>
      </div>
    </div>
  )
}
