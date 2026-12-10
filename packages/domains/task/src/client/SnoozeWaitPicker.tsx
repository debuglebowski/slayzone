import { useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button, cn, SegmentedControl } from '@slayzone/ui'
import type { SnoozeWakeOn, Task } from '@slayzone/task-contracts'
import { parseSnoozeText } from './snooze-text'
import { formatSnoozeAt } from './snooze-time'
import { useBoardTasksAndProjects } from './useBoardTasks'
import {
  TaskWatchPicker,
  WATCH_LABEL as LABEL,
  watchesAlreadyMet,
  type WatchBoard
} from './TaskWatchPicker'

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
  const loaded = useBoardTasksAndProjects({ enabled: true })
  const [watches, setWatches] = useState<SnoozeWakeOn['watches']>(
    () => initial?.watches.map(({ taskId, state }) => ({ taskId, state })) ?? []
  )
  const [match, setMatch] = useState<'all' | 'any'>(initial?.match ?? 'all')
  const [limitText, setLimitText] = useState('')
  const now = new Date()

  const board: WatchBoard = {
    tasks: loaded?.tasks ?? [],
    columnsOf: (task: Task | undefined) =>
      task ? loaded?.projects.find((p) => p.id === task.project_id)?.columns_config : undefined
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
  const alreadyMet = watchesAlreadyMet(watches, board)
  const wakesAtOnce =
    watches.length > 0 &&
    (match === 'any' ? alreadyMet.length > 0 : alreadyMet.length === watches.length)
  const hint = limitBad
    ? 'no time in the limit'
    : wakesAtOnce
      ? `${alreadyMet.join(', ')} already`
      : error
  const canSnooze = watches.length > 0 && !limitBad && !wakesAtOnce && !busy

  const submit = (): void => {
    if (canSnooze) onSnooze({ match, watches }, limit ? limit.toISOString() : null)
  }

  return (
    <div data-testid="snooze-wait">
      <TaskWatchPicker
        board={board}
        watches={watches}
        onChange={setWatches}
        excludeTaskIds={excludeTaskIds}
        label="until"
        placeholder="Wait for a task…"
        fullPlaceholder="That is as many as one snooze waits for"
        ariaLabel="Task to wait for"
        removeLabel={(title) => `Stop waiting for ${title}`}
        onSubmit={submit}
        testIdPrefix="snooze-wait"
      >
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
      </TaskWatchPicker>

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
