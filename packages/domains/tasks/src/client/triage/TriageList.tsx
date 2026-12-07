/**
 * The Triage panel's body: new tasks in triage across the view's projects (every hub's,
 * from the app's one board data), newest first, and what to do with each.
 *
 * Keys (focus in the panel, not in a field or a dialog): J/K or ↓/↑ move, Enter opens
 * the task, A accept, D decline (an optional reason), M mark duplicate (pick the
 * original), S snooze (pick a time). Each row's buttons do the same.
 *
 * The picked task is the Triage view's shared selection (`selection.ts`): a pick here
 * marks the row in the Triage space block; a request from elsewhere (a block row, a
 * notification) picks it and scrolls to it once.
 *
 * What an action does is the hub's (`task.triage`): `onTriage` sends it to the task's
 * hub. Once it lands, the task leaves triage and the next row is picked.
 *
 * @module tasks/client/triage/TriageList
 */
import { useEffect, useRef, useState } from 'react'
import { addDays, addHours, nextMonday, setHours, setMinutes, startOfDay } from 'date-fns'
import { AlarmClock, Check, Copy, Inbox, X } from 'lucide-react'
import type { Project } from '@slayzone/projects-contracts'
import { triageTasks, timeOf, type Task, type TriageInput } from '@slayzone/task-contracts'
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  isTextEntryElement,
  Textarea,
  useNow
} from '@slayzone/ui'
import {
  clearTriageRequest,
  selectTriageTask,
  useTriageRequest,
  useTriageSelection
} from './selection'

/** A triage action, without the task (the list adds it). */
export type TriageRequest = DistributiveOmit<TriageInput, 'id'>
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

export interface TriageListProps {
  /** Every task the user has (any hub). */
  tasks: readonly Task[]
  /** Every project the user has (any hub): each task's columns, name and colour. */
  projects: readonly Project[]
  /** The view's projects; empty: every project. */
  projectIds: readonly string[]
  /** Do `request` to `task` on its hub; rejects when the hub refused (the list says so). */
  onTriage: (task: Task, request: TriageRequest) => Promise<void>
  onOpenTask: (taskId: string) => void
}

/** "now", "5m", "3h", "2d", "4w": how long a task has waited. */
export function triageAge(createdAt: string, now: number): string {
  const minutes = Math.floor(Math.max(0, now - timeOf(createdAt)) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  return days < 7 ? `${days}d` : `${Math.floor(days / 7)}w`
}

/** The snooze times offered (S): ids are test ids too. */
export function triageSnoozeOptions(now: Date): { id: string; label: string; at: Date }[] {
  const nineAm = (d: Date): Date => setMinutes(setHours(startOfDay(d), 9), 0)
  return [
    { id: '3h', label: 'In 3 hours', at: addHours(now, 3) },
    { id: 'tomorrow', label: 'Tomorrow', at: nineAm(addDays(now, 1)) },
    { id: 'next-week', label: 'Next week', at: nineAm(nextMonday(now)) },
    { id: 'month', label: 'In a month', at: nineAm(addDays(now, 30)) }
  ]
}

const ACTIONS: { key: string; label: string; testId: string; icon: typeof Check }[] = [
  { key: 'A', label: 'Accept', testId: 'triage-accept', icon: Check },
  { key: 'D', label: 'Decline', testId: 'triage-decline', icon: X },
  { key: 'M', label: 'Duplicate', testId: 'triage-duplicate', icon: Copy },
  { key: 'S', label: 'Snooze', testId: 'triage-snooze', icon: AlarmClock }
]

type Dialog = { kind: 'decline' | 'duplicate' | 'snooze'; task: Task } | null

export function TriageList({
  tasks,
  projects,
  projectIds,
  onTriage,
  onOpenTask
}: TriageListProps): React.JSX.Element {
  // A minute's clock: a snooze that lapses brings its task back.
  const now = useNow(60_000)
  const columnsByProjectId = new Map(projects.map((p) => [p.id, p.columns_config]))
  const projectById = new Map(projects.map((p) => [p.id, p]))
  const rows = triageTasks(tasks, columnsByProjectId, new Date(now), projectIds)
  const selected = useTriageSelection()
  const request = useTriageRequest()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const index = rows.findIndex((t) => t.id === selected)
  const current = index >= 0 ? rows[index] : (rows[0] ?? null)

  // A request from outside: picked already; bring it into view once it is listed.
  useEffect(() => {
    if (!request) return
    const row = listRef.current?.querySelector(`[data-task-id="${CSS.escape(request)}"]`)
    if (!row) return
    row.scrollIntoView?.({ block: 'nearest' })
    clearTriageRequest()
  })

  const pickAt = (i: number): void => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, i))]
    if (row) selectTriageTask(row.id)
  }

  const run = (task: Task, req: TriageRequest): void => {
    // The next row is picked once this one leaves.
    const at = rows.findIndex((t) => t.id === task.id)
    const next = rows[at + 1] ?? rows[at - 1] ?? null
    setBusy(task.id)
    setError(null)
    onTriage(task, req)
      .then(() => selectTriageTask(next?.id ?? null))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setBusy(null))
  }

  const act = (task: Task, key: string): void => {
    if (key === 'A') run(task, { action: 'accept' })
    else if (key === 'D') setDialog({ kind: 'decline', task })
    else if (key === 'M') setDialog({ kind: 'duplicate', task })
    else if (key === 'S') setDialog({ kind: 'snooze', task })
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const target = e.target as HTMLElement
    if (dialog || isTextEntryElement(target) || target.closest('[role="dialog"]')) return
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const key = e.key
    // Nothing picked shows the first row picked: moves start there.
    const at = Math.max(0, index)
    if (key === 'j' || key === 'ArrowDown') pickAt(at + 1)
    else if (key === 'k' || key === 'ArrowUp') pickAt(at - 1)
    else if (key === 'Enter' && current) onOpenTask(current.id)
    else if (current && ['a', 'd', 'm', 's'].includes(key.toLowerCase()) && !e.shiftKey)
      act(current, key.toUpperCase())
    else return
    e.preventDefault()
  }

  return (
    <div
      tabIndex={-1}
      ref={listRef}
      data-testid="triage-keys"
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 w-full flex-col outline-none"
    >
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3">
        <Inbox className="size-3.5 text-muted-foreground" />
        <span className="text-sm font-medium">Triage</span>
        <span
          data-testid="triage-count"
          className="rounded-full bg-muted px-1.5 text-[10px] leading-4 font-semibold tabular-nums text-muted-foreground"
        >
          {rows.length}
        </span>
        <span className="flex-1" />
        <span className="hidden text-[11px] text-muted-foreground @md:inline">
          A accept · D decline · M duplicate · S snooze
        </span>
      </div>
      {error && (
        <div
          role="alert"
          data-testid="triage-error"
          className="border-b border-border bg-destructive/10 px-3 py-1.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}
      {rows.length === 0 ? (
        <div
          data-testid="triage-empty"
          className="flex flex-1 flex-col items-center justify-center gap-1 px-6 text-center"
        >
          <Inbox className="size-6 text-muted-foreground" />
          <div className="text-sm">Triage is clear</div>
          <div className="text-xs text-muted-foreground">
            New tasks from outside the board land here until someone accepts or declines them.
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto py-1" role="listbox" aria-label="Triage">
          {rows.map((task) => {
            const project = projectById.get(task.project_id)
            const active = current?.id === task.id
            return (
              <div
                key={task.id}
                role="option"
                aria-selected={active}
                data-testid="triage-row"
                data-task-id={task.id}
                data-active={active}
                onClick={() => selectTriageTask(task.id)}
                onDoubleClick={() => onOpenTask(task.id)}
                className={cn(
                  'group mx-1 flex h-9 cursor-default items-center gap-2 rounded-md px-2 text-sm transition-colors',
                  active ? 'bg-accent' : 'hover:bg-accent/50',
                  busy === task.id && 'opacity-50'
                )}
              >
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: project?.color }}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate text-foreground">{task.title}</span>
                {project && projects.length > 1 && (
                  <span className="max-w-32 shrink-0 truncate text-xs text-muted-foreground">
                    {project.name}
                  </span>
                )}
                <span className="w-8 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {triageAge(task.created_at, now)}
                </span>
                <span
                  className={cn(
                    'flex shrink-0 items-center gap-0.5',
                    active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  )}
                >
                  {ACTIONS.map(({ key, label, testId, icon: Icon }) => (
                    <Button
                      key={key}
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-6"
                      data-testid={testId}
                      aria-label={`${label} (${key})`}
                      title={`${label} (${key})`}
                      disabled={busy === task.id}
                      onClick={(e) => {
                        e.stopPropagation()
                        selectTriageTask(task.id)
                        act(task, key)
                      }}
                    >
                      <Icon className="size-3.5" />
                    </Button>
                  ))}
                </span>
              </div>
            )
          })}
        </div>
      )}
      <DeclineDialog
        task={dialog?.kind === 'decline' ? dialog.task : null}
        onClose={() => setDialog(null)}
        onDecline={(task, reason) => {
          setDialog(null)
          run(task, reason ? { action: 'decline', reason } : { action: 'decline' })
        }}
      />
      <DuplicateDialog
        task={dialog?.kind === 'duplicate' ? dialog.task : null}
        tasks={tasks}
        projectById={projectById}
        onClose={() => setDialog(null)}
        onPick={(task, original) => {
          setDialog(null)
          run(task, { action: 'duplicate', duplicateOfId: original.id })
        }}
      />
      <SnoozeDialog
        task={dialog?.kind === 'snooze' ? dialog.task : null}
        now={now}
        onClose={() => setDialog(null)}
        onPick={(task, at) => {
          setDialog(null)
          run(task, { action: 'snooze', until: at.toISOString() })
        }}
      />
    </div>
  )
}

function DeclineDialog({
  task,
  onClose,
  onDecline
}: {
  task: Task | null
  onClose: () => void
  onDecline: (task: Task, reason: string) => void
}): React.JSX.Element {
  const [reason, setReason] = useState('')
  const submit = (): void => {
    if (!task) return
    onDecline(task, reason.trim())
    setReason('')
  }
  return (
    <Dialog
      open={!!task}
      onOpenChange={(open) => {
        if (!open) {
          setReason('')
          onClose()
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Decline</DialogTitle>
          <DialogDescription className="truncate">{task?.title}</DialogDescription>
        </DialogHeader>
        <Textarea
          autoFocus
          data-testid="triage-decline-reason"
          placeholder="Why (optional, kept in the task's history)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" data-testid="triage-decline-confirm" onClick={submit}>
            Decline
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DuplicateDialog({
  task,
  tasks,
  projectById,
  onClose,
  onPick
}: {
  task: Task | null
  tasks: readonly Task[]
  projectById: ReadonlyMap<string, Project>
  onClose: () => void
  onPick: (task: Task, original: Task) => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const q = query.trim().toLowerCase()
  // The task's own project first (a duplicate is usually there), then the rest.
  const candidates = task
    ? tasks
        .filter(
          (t) =>
            t.id !== task.id &&
            !t.archived_at &&
            !t.is_temporary &&
            (!q || t.title.toLowerCase().includes(q) || t.id.startsWith(q))
        )
        .sort(
          (a, b) =>
            Number(b.project_id === task.project_id) - Number(a.project_id === task.project_id) ||
            timeOf(b.created_at) - timeOf(a.created_at)
        )
        .slice(0, 50)
    : []
  const close = (): void => {
    setQuery('')
    setCursor(0)
    onClose()
  }
  const pick = (original: Task | undefined): void => {
    if (!task || !original) return
    setQuery('')
    setCursor(0)
    onPick(task, original)
  }
  return (
    <Dialog open={!!task} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Mark as duplicate of…</DialogTitle>
          <DialogDescription className="truncate">{task?.title}</DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          data-testid="triage-duplicate-search"
          placeholder="Search tasks"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setCursor(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setCursor((c) => Math.min(candidates.length - 1, c + 1))
            else if (e.key === 'ArrowUp') setCursor((c) => Math.max(0, c - 1))
            else if (e.key === 'Enter') pick(candidates[cursor])
            else return
            e.preventDefault()
          }}
        />
        <div className="max-h-72 overflow-y-auto" role="listbox" aria-label="Tasks">
          {candidates.length === 0 && (
            <div className="px-2 py-3 text-xs text-muted-foreground">No task matches</div>
          )}
          {candidates.map((t, i) => (
            <button
              key={t.id}
              type="button"
              role="option"
              aria-selected={i === cursor}
              data-testid={`triage-duplicate-option-${t.id}`}
              onClick={() => pick(t)}
              onMouseMove={() => setCursor(i)}
              className={cn(
                'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm',
                i === cursor ? 'bg-accent' : 'hover:bg-accent/50'
              )}
            >
              <span className="min-w-0 flex-1 truncate">{t.title}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {projectById.get(t.project_id)?.name}
              </span>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function SnoozeDialog({
  task,
  now,
  onClose,
  onPick
}: {
  task: Task | null
  now: number
  onClose: () => void
  onPick: (task: Task, at: Date) => void
}): React.JSX.Element {
  const [custom, setCustom] = useState('')
  const customAt = custom ? new Date(custom) : null
  const customOk = !!customAt && !Number.isNaN(customAt.getTime()) && customAt.getTime() > now
  return (
    <Dialog
      open={!!task}
      onOpenChange={(open) => {
        if (!open) {
          setCustom('')
          onClose()
        }
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Snooze until…</DialogTitle>
          <DialogDescription className="truncate">{task?.title}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1">
          {triageSnoozeOptions(new Date(now)).map((o) => (
            <Button
              key={o.id}
              variant="ghost"
              className="justify-between"
              data-testid={`triage-snooze-${o.id}`}
              onClick={() => task && onPick(task, o.at)}
            >
              <span>{o.label}</span>
              <span className="text-xs text-muted-foreground">
                {o.at.toLocaleString(undefined, {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit'
                })}
              </span>
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Input
            type="datetime-local"
            data-testid="triage-snooze-custom"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
          <Button disabled={!customOk} onClick={() => task && customAt && onPick(task, customAt)}>
            Snooze
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
