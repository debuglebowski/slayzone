/**
 * Slay Mode's Refine mode (F): picking what to start next among tasks that already have a
 * place — Todo, then Backlog, by priority (`refineTasks`), one at a time. Move up (U) puts
 * a task one column up (Backlog → Todo → In progress), Snooze (H) hides it until later,
 * Not now (N) walks it last this session, Done (D) marks it done. Each goes to Slay
 * Mode's history: Z undoes it, ⇧Z redoes. J / K move, O opens the task in its tab, F or
 * Esc go back to the queue.
 *
 * It opens on F, or by itself once every task is running or slain (`auto`), and closes
 * again as a task waits on you. The task is shown read-only, as Triage mode does: its
 * page (and agent) is not opened here.
 */
import { useEffect, useState } from 'react'
import { AlarmClock, ArrowUp, CircleCheck, ListEnd, Sparkles } from 'lucide-react'
import { notNowLast, priorityOptions, refineMoveUp, type Task } from '@slayzone/task-contracts'
import { getColumnById } from '@slayzone/workflow'
import { Button, cn, isModalDialogOpen, isTextEntryElement } from '@slayzone/ui'
import { somethingAbove } from '../keysAbove'
import { SnoozeDialog } from '../SnoozeDialog'
import { Key } from './SlayModeKeysDialog'
import { logSlayModeBatch, redoSlayMode, undoSlayMode } from './slayModeHistory'
import { getSlayModeState, setSlayModeState, useSlayMode } from './slayModeStore'
import { writeSlayModeTasks, type SlayModeTaskWrite } from './slayModeTaskWrites'
import { showSlayModeToast, slayModeChangeText, slayModeToastTitle } from './slayModeToast'
import { TaskDescriptionPreview } from './TaskDescriptionPreview'
import { TaskHubScope } from './TaskHubScope'
import type { SlayModeBoard } from './useSlayModeData'

const priorityLabel = (p: number): string =>
  priorityOptions.find((o) => o.value === p)?.label ?? `P${p}`

export function SlayModeRefine({
  tasks,
  board,
  auto,
  confirm,
  onOpen,
  onExit
}: {
  /** What Refine walks, in order (`SlayModeData.refine`). */
  tasks: readonly Task[]
  board: SlayModeBoard
  /** Opened by itself (every task running or slain): the header says so. */
  auto: boolean
  /** Slay Mode's confirm (Settings › Slay Mode › Confirm): Done asks through it. */
  confirm: (action: 'done', tasks: Task[]) => Promise<boolean>
  /** Open a task in its tab. */
  onOpen: (taskId: string) => void
  /** Back to the queue. */
  onExit: () => void
}): React.JSX.Element {
  const notNow = useSlayMode((s) => s.refineNotNow)
  const walk = notNowLast(tasks, notNow)
  const [pickedId, setPickedId] = useState<string | null>(null)
  const [snoozing, setSnoozing] = useState<Task | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const index = walk.findIndex((t) => t.id === pickedId)
  const current = index >= 0 ? walk[index] : (walk[0] ?? null)
  const at = Math.max(0, index)
  const currentId = current?.id ?? null
  useEffect(() => {
    setSlayModeState({ refineId: currentId })
    return () => setSlayModeState({ refineId: null })
  }, [currentId])

  const columnsOf = (task: Task) =>
    board.projects.find((p) => p.id === task.project_id)?.columns_config
  const project = current ? board.projects.find((p) => p.id === current.project_id) : undefined
  const up = current ? refineMoveUp(current.status, columnsOf(current)) : null

  const pickAt = (i: number): void => {
    const t = walk[Math.max(0, Math.min(walk.length - 1, i))]
    if (t) setPickedId(t.id)
  }
  /** The one to show once `task` leaves the walk. */
  const nextAfter = (task: Task): string | null => {
    const i = walk.findIndex((t) => t.id === task.id)
    return (walk[i + 1] ?? walk[i - 1] ?? null)?.id ?? null
  }

  const run = (task: Task, action: SlayModeTaskWrite): void => {
    if (busy) return
    const sessionId = getSlayModeState().session?.id
    const next = nextAfter(task)
    setBusy(task.id)
    writeSlayModeTasks([task], action, {
      board,
      confirmDone: () => confirm('done', [task])
    })
      .then((result) => {
        if (!result) return
        const change = result.changes[0]
        if (!change) return showSlayModeToast("Couldn't update the task", { error: true })
        setPickedId(next)
        const entryId = logSlayModeBatch(result.changes, sessionId)
        showSlayModeToast(slayModeChangeText(change, task.title, new Date()), {
          undo: entryId ? () => void undoSlayMode(entryId) : undefined
        })
      })
      .catch((err: unknown) =>
        showSlayModeToast(
          `Couldn't update the task: ${err instanceof Error ? err.message : String(err)}`,
          { error: true }
        )
      )
      .finally(() => setBusy(null))
  }

  const moveUp = (task: Task): void => {
    const target = refineMoveUp(task.status, columnsOf(task))
    if (target)
      run(task, { kind: 'edit', field: 'status', value: target.status, label: target.label })
  }
  const setAside = (task: Task): void => {
    setPickedId(nextAfter(task))
    setSlayModeState({
      refineNotNow: [...getSlayModeState().refineNotNow.filter((id) => id !== task.id), task.id]
    })
    showSlayModeToast(`Not now: ${slayModeToastTitle(task.title)} comes last`)
  }

  // Slay Mode's own keys stand aside in Refine mode (`SlayModeView`): these are its keys.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (snoozing || somethingAbove(e) || isModalDialogOpen(e)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target instanceof Element ? e.target : null
      if (target && isTextEntryElement(target)) return
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const keys: Record<string, () => void> = {
        j: () => pickAt(at + 1),
        ArrowDown: () => pickAt(at + 1),
        k: () => pickAt(at - 1),
        ArrowUp: () => pickAt(at - 1),
        z: () => void (e.shiftKey ? redoSlayMode() : undoSlayMode()),
        f: onExit,
        Escape: onExit,
        o: () => current && onOpen(current.id),
        u: () => current && moveUp(current),
        h: () => current && !busy && setSnoozing(current),
        n: () => current && setAside(current),
        d: () => current && run(current, { kind: 'done' })
      }
      if (e.shiftKey && k !== 'z') return
      if (!Object.hasOwn(keys, k)) return
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) keys[k]()
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  })

  const actions: {
    key: string
    label: string
    testId: string
    icon: typeof ArrowUp
    act: (task: Task) => void
    off?: boolean
  }[] = [
    {
      key: 'U',
      label: up ? `To ${up.label}` : 'Move up',
      testId: 'slay-mode-refine-up',
      icon: ArrowUp,
      act: moveUp,
      off: !up
    },
    {
      key: 'H',
      label: 'Snooze',
      testId: 'slay-mode-refine-snooze',
      icon: AlarmClock,
      act: setSnoozing
    },
    {
      key: 'N',
      label: 'Not now',
      testId: 'slay-mode-refine-not-now',
      icon: ListEnd,
      act: setAside
    },
    {
      key: 'D',
      label: 'Done',
      testId: 'slay-mode-refine-done',
      icon: CircleCheck,
      act: (task) => run(task, { kind: 'done' })
    }
  ]

  return (
    <div
      data-testid="slay-mode-refine"
      data-auto={auto ? '' : undefined}
      className="absolute inset-0 z-10 flex flex-col items-center overflow-hidden bg-sidebar px-6 pt-2 pb-6"
    >
      <div className="flex w-full max-w-3xl min-h-0 flex-1 flex-col gap-3">
        <div className="flex shrink-0 items-center gap-2 text-sm">
          <Sparkles className="size-4 text-muted-foreground" />
          <span className="font-medium">Refine</span>
          <span
            data-testid="slay-mode-refine-count"
            className="rounded-full bg-muted px-1.5 text-[10px] leading-4 font-semibold tabular-nums text-muted-foreground"
          >
            {walk.length}
          </span>
          {current && walk.length > 1 && (
            <span className="text-xs tabular-nums text-muted-foreground">
              {at + 1} of {walk.length}
            </span>
          )}
          {auto && (
            <span className="text-xs text-muted-foreground">
              · every task is running or slain: what next?
            </span>
          )}
          <span className="flex-1" />
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            data-testid="slay-mode-refine-exit"
            onClick={onExit}
          >
            Back to the queue
            <Key k="F" />
          </Button>
        </div>
        {!current ? (
          <div
            data-testid="slay-mode-refine-empty"
            className="flex flex-1 flex-col items-center justify-center gap-2 text-center"
          >
            <Sparkles className="size-6 text-muted-foreground" />
            <div className="text-base font-semibold text-foreground">Nothing to refine</div>
            <div className="text-sm text-muted-foreground">No task waits in Todo or Backlog.</div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col justify-center">
            <div
              data-testid="slay-mode-refine-task"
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
                  <span>
                    {getColumnById(current.status, columnsOf(current))?.label ?? current.status}
                  </span>
                  <span aria-hidden>·</span>
                  <span>{priorityLabel(current.priority)}</span>
                </div>
                <div
                  data-testid="slay-mode-refine-title"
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
                  <TaskDescriptionPreview
                    key={current.id}
                    task={current}
                    testId="slay-mode-refine-description"
                  />
                </TaskHubScope>
              </div>
              <div className="flex shrink-0 items-center gap-2 border-t border-border px-4 py-3">
                {actions.map(({ key, label, testId, icon: Icon, act, off }, i) => (
                  <Button
                    key={key}
                    variant={i === 0 ? 'default' : 'outline'}
                    size="sm"
                    className="gap-1.5"
                    data-testid={testId}
                    disabled={off || busy === current.id}
                    onClick={() => act(current)}
                  >
                    <Icon className="size-3.5" />
                    {label}
                    <Key k={key} />
                  </Button>
                ))}
                <span className="flex-1" />
                <span className="text-xs text-muted-foreground">J K move · O open · Z undo</span>
              </div>
            </div>
          </div>
        )}
      </div>
      <SnoozeDialog
        open={snoozing !== null}
        onOpenChange={(open) => {
          if (!open) setSnoozing(null)
        }}
        description={snoozing?.title}
        onSnooze={(until) => {
          const task = snoozing
          setSnoozing(null)
          if (task) run(task, { kind: 'snooze', until })
        }}
      />
    </div>
  )
}
