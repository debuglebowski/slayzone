/**
 * Slay Mode's Triage mode (I): the tasks in triage, not yet accepted, one at a time,
 * newest first (`triageTasks`), with the Triage view's actions: Accept (A, to the
 * project's default column, which it names), Decline (D), Mark duplicate (M), Snooze
 * (H, as on Slay Mode). Z undoes the last one, J / K move, O opens the task in its tab,
 * I or Esc go back to the queue. (The queue shows new tasks in triage too, each with
 * In progress / Todo / Backlog: `SlayModeTriageTaskActions`.)
 *
 * The task is shown read-only (title, project, age, description): a task in triage is not
 * work yet, so its page (and agent) is not opened here. What an action does is the
 * hub's (`task.triage`), sent through `actions`, which the app injects.
 */
import { useEffect, useState } from 'react'
import { AlarmClock, Check, Copy, Inbox, Undo2, X } from 'lucide-react'
import { RichTextEditor } from '@slayzone/editor'
import type { Project } from '@slayzone/projects-contracts'
import {
  normalizeDescription,
  triageAge,
  type Task,
  type TriageRequest
} from '@slayzone/task-contracts'
import { Button, cn, isModalDialogOpen, isTextEntryElement, useNow } from '@slayzone/ui'
import { getColumnById, getDefaultStatus } from '@slayzone/workflow'
import { somethingAbove } from '../keysAbove'
import { SnoozeDialog } from '../SnoozeDialog'
import { DeclineDialog, DuplicateDialog } from '../TriageDialogs'
import { useTaskFullRow } from '../useTaskFullRow'
import { Key } from './SlayModeKeysDialog'
import { setSlayModeState } from './slayModeStore'
import { TaskHubScope } from './TaskHubScope'

/** What Triage mode does to a task, on its hub (the app's `useTriageAction` / `useTriageUndo`). */
export interface SlayModeTriageActions {
  /**
   * Do `request` to `task` on its hub: the task as it landed; undefined when the hub
   * can't (too old, it said so). Rejects when the hub refused (Triage mode says so).
   * `quiet`: no toast of its own (Slay Mode's queue toasts it).
   */
  triage: (
    task: Task,
    request: TriageRequest,
    options?: { quiet?: boolean }
  ) => Promise<Task | undefined>
  /** Put a triaged task back as it was before (status, snooze, duplicate link). */
  undo: (task: Task) => Promise<void>
}

type Dialog = { kind: 'decline' | 'duplicate' | 'snooze'; task: Task } | null

/**
 * The task's description, from its full row (`task.get` on its hub): the board's rows
 * are card rows, which leave the description out (`TASK_CARD_OMITTED_FIELDS`).
 */
function TriageDescription({ task }: { task: Task }): React.JSX.Element {
  const full = useTaskFullRow(task.id, undefined)
  if (!full) return <div className="px-3 py-2 text-sm text-muted-foreground">Loading…</div>
  if (!full.description)
    return <div className="px-3 py-2 text-sm text-muted-foreground">No description</div>
  return (
    <RichTextEditor
      value={normalizeDescription(full.description, full.description_format)}
      onChange={() => undefined}
      readOnly
      variant="inline"
      testId="slay-mode-triage-description"
    />
  )
}

const ACTIONS: {
  key: string
  label: string
  testId: string
  icon: typeof Check
  kind: 'accept' | Exclude<NonNullable<Dialog>['kind'], never>
}[] = [
  { key: 'A', label: 'Accept', testId: 'slay-mode-triage-accept', icon: Check, kind: 'accept' },
  { key: 'D', label: 'Decline', testId: 'slay-mode-triage-decline', icon: X, kind: 'decline' },
  {
    key: 'M',
    label: 'Duplicate',
    testId: 'slay-mode-triage-duplicate',
    icon: Copy,
    kind: 'duplicate'
  },
  { key: 'H', label: 'Snooze', testId: 'slay-mode-triage-snooze', icon: AlarmClock, kind: 'snooze' }
]

export function SlayModeTriage({
  inbox,
  tasks,
  projects,
  actions,
  onOpen,
  onExit
}: {
  /** The Inbox, in order (`SlayModeData.inbox`). */
  inbox: readonly Task[]
  /** Every task (Mark duplicate picks the original among them). */
  tasks: readonly Task[]
  projects: readonly Pick<Project, 'id' | 'name' | 'color' | 'columns_config'>[]
  actions: SlayModeTriageActions
  /** Open a task in its tab. */
  onOpen: (taskId: string) => void
  /** Back to the queue. */
  onExit: () => void
}): React.JSX.Element {
  const now = useNow(60_000)
  const projectById = new Map(projects.map((p) => [p.id, p]))
  const [pickedId, setPickedId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // What Z puts back: each task as it was before its action, the last on top.
  const [done, setDone] = useState<Task[]>([])
  const index = inbox.findIndex((t) => t.id === pickedId)
  const current = index >= 0 ? inbox[index] : (inbox[0] ?? null)
  const at = Math.max(0, index)
  // The task shown, for what acts on "the task Slay Mode shows" (⌘⇧N's project).
  const currentId = current?.id ?? null
  useEffect(() => {
    setSlayModeState({ triageId: currentId })
    return () => setSlayModeState({ triageId: null })
  }, [currentId])

  const pickAt = (i: number): void => {
    const t = inbox[Math.max(0, Math.min(inbox.length - 1, i))]
    if (t) setPickedId(t.id)
  }

  const run = (task: Task, request: TriageRequest): void => {
    // The next one shows once this one leaves the Inbox (a snooze leaves it too).
    const i = inbox.findIndex((t) => t.id === task.id)
    const next = inbox[i + 1] ?? inbox[i - 1] ?? null
    setBusy(task.id)
    setError(null)
    actions
      .triage(task, request)
      .then(() => {
        setDone((d) => [...d, task])
        setPickedId(next?.id ?? null)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setBusy(null))
  }

  const undo = (): void => {
    const task = done.at(-1)
    if (!task) return
    setDone((d) => d.slice(0, -1))
    setError(null)
    actions
      .undo(task)
      .then(() => setPickedId(task.id))
      .catch((err: unknown) =>
        setError(`Could not undo: ${err instanceof Error ? err.message : String(err)}`)
      )
  }

  const act = (task: Task, kind: (typeof ACTIONS)[number]['kind']): void => {
    if (busy) return
    if (kind === 'accept') run(task, { action: 'accept' })
    else setDialog({ kind, task })
  }

  // Slay Mode's own keys stand aside in Triage mode (`SlayModeView`): these are its keys.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (dialog || somethingAbove(e) || isModalDialogOpen(e)) return
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const target = e.target instanceof Element ? e.target : null
      if (target && isTextEntryElement(target)) return
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const keys: Record<string, () => void> = {
        j: () => pickAt(at + 1),
        ArrowDown: () => pickAt(at + 1),
        k: () => pickAt(at - 1),
        ArrowUp: () => pickAt(at - 1),
        z: undo,
        i: onExit,
        Escape: onExit,
        o: () => current && onOpen(current.id),
        a: () => current && act(current, 'accept'),
        d: () => current && act(current, 'decline'),
        m: () => current && act(current, 'duplicate'),
        h: () => current && act(current, 'snooze')
      }
      if (!Object.hasOwn(keys, k)) return
      e.preventDefault()
      e.stopPropagation()
      keys[k]()
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  })

  const project = current ? projectById.get(current.project_id) : undefined
  // Accept names where it puts the task: its project's default column.
  const acceptTo = getDefaultStatus(project?.columns_config)
  const acceptLabel = `Accept to ${getColumnById(acceptTo, project?.columns_config)?.label ?? acceptTo}`
  const snoozeTask = dialog?.kind === 'snooze' ? dialog.task : null

  return (
    <div
      data-testid="slay-mode-triage"
      className="absolute inset-0 z-10 flex flex-col items-center overflow-hidden bg-sidebar px-6 pt-2 pb-6"
    >
      <div className="flex w-full max-w-3xl min-h-0 flex-1 flex-col gap-3">
        <div className="flex shrink-0 items-center gap-2 text-sm">
          <Inbox className="size-4 text-muted-foreground" />
          <span className="font-medium">Triage</span>
          <span
            data-testid="slay-mode-triage-count"
            className="rounded-full bg-muted px-1.5 text-[10px] leading-4 font-semibold tabular-nums text-muted-foreground"
          >
            {inbox.length}
          </span>
          {current && inbox.length > 1 && (
            <span className="text-xs tabular-nums text-muted-foreground">
              {at + 1} of {inbox.length}
            </span>
          )}
          <span className="flex-1" />
          {done.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1.5 text-xs"
              data-testid="slay-mode-triage-undo"
              onClick={undo}
            >
              <Undo2 className="size-3.5" />
              Undo
              <Key k="Z" />
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            data-testid="slay-mode-triage-exit"
            onClick={onExit}
          >
            Back to the queue
            <Key k="I" />
          </Button>
        </div>
        {error && (
          <div
            role="alert"
            data-testid="slay-mode-triage-error"
            className="shrink-0 rounded-md bg-destructive/10 px-3 py-1.5 text-xs text-destructive"
          >
            {error}
          </div>
        )}
        {!current ? (
          <div
            data-testid="slay-mode-triage-empty"
            className="flex flex-1 flex-col items-center justify-center gap-2 text-center"
          >
            <Inbox className="size-6 text-muted-foreground" />
            <div className="text-base font-semibold text-foreground">Inbox clear</div>
            <div className="text-sm text-muted-foreground">
              Every new task is accepted, declined or snoozed.
            </div>
          </div>
        ) : (
          // The card is as tall as what it holds, centered; a long description scrolls.
          <div className="flex min-h-0 flex-1 flex-col justify-center">
            <div
              data-testid="slay-mode-triage-task"
              data-task-id={current.id}
              className={cn(
                'flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-surface-0',
                busy === current.id && 'opacity-60'
              )}
            >
              <div className="flex shrink-0 flex-col gap-1.5 border-b border-border px-5 pt-4 pb-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  {project && (
                    <>
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: project.color }}
                        aria-hidden
                      />
                      <span className="truncate">{project.name}</span>
                      <span aria-hidden>·</span>
                    </>
                  )}
                  <span className="tabular-nums" title={current.created_at}>
                    New {triageAge(current.created_at, now)}
                  </span>
                </div>
                <div
                  data-testid="slay-mode-triage-title"
                  className="text-lg leading-snug font-semibold text-foreground"
                >
                  {current.title}
                </div>
              </div>
              <div className="min-h-0 overflow-y-auto px-2 py-2">
                <TaskHubScope
                  taskId={current.id}
                  fallback={<div className="px-3 py-2 text-sm text-muted-foreground">Loading…</div>}
                >
                  <TriageDescription key={current.id} task={current} />
                </TaskHubScope>
              </div>
              <div className="flex shrink-0 items-center gap-2 border-t border-border px-4 py-3">
                {ACTIONS.map(({ key, label, testId, icon: Icon, kind }) => (
                  <Button
                    aria-label={kind === 'accept' ? acceptLabel : label}
                    key={key}
                    variant={kind === 'accept' ? 'default' : 'outline'}
                    size="sm"
                    className="gap-1.5"
                    data-testid={testId}
                    disabled={busy === current.id}
                    onClick={() => act(current, kind)}
                  >
                    <Icon className="size-3.5" />
                    {kind === 'accept' ? acceptLabel : label}
                    <Key k={key} />
                  </Button>
                ))}
                <span className="flex-1" />
                <span className="text-xs text-muted-foreground">J K move · O open</span>
              </div>
            </div>
          </div>
        )}
      </div>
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
        open={snoozeTask !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
        description={snoozeTask?.title}
        onSnooze={(until) => {
          setDialog(null)
          if (snoozeTask) run(snoozeTask, { action: 'snooze', until })
        }}
      />
    </div>
  )
}
