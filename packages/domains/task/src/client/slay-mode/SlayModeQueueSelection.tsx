import { useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useTabStore, type WaitingTask, type SlayModeConfirmAction } from '@slayzone/tabs-state'
import {
  canAcknowledge,
  mainAgentSessionId,
  statusStage,
  type Task
} from '@slayzone/task-contracts'
import { formatSnoozeAt } from '@slayzone/task-contracts/snooze-time'
import { useStableCallback } from '@slayzone/ui'
import { useTerminalStateStore } from '@slayzone/terminal'
import { getFirstCompletedStatus } from '@slayzone/projects-contracts'
import { confirmTaskCompletion, isLinkable, type CompletionGate } from '../completeOpenSubtasks'
import { BlockedCommentDialog } from '../BlockedCommentDialog'
import { QueueTaskPicker, type QueueShortcut } from './QueueTaskPicker'
import { QueueFieldDialog } from './QueueFieldDialog'
import { SnoozeDialog } from '../SnoozeDialog'
import { logSlayModeBatch, undoSlayMode } from './slayModeHistory'
import { getSlayModeState, setSlayModeState } from './slayModeStore'
import { showSlayModeToast } from './slayModeToast'
import { snoozeQueueTasks, applyQueueAction, type QueueWrite } from './queueTaskActions'
import type { SlayModeBoard } from './useSlayModeData'
import { ACTION_KEYS } from './slayModePage'
import { SlayModeTaskActions } from './SlayModeTaskActions'
import { SlayModeTip } from './SlayModeTip'

type Queue = readonly WaitingTask<Task>[]
const taskCount = (n: number): string => `${n} ${n === 1 ? 'task' : 'tasks'}`

/** The queue and picker share IDs. Reordering never changes membership, and a task
 * that leaves and later rejoins is a new arrival, even while choosing a time. */
export function useQueueSelection(
  queue: Queue,
  onNotNow: (ids: string[]) => void,
  board: SlayModeBoard,
  confirm: (action: SlayModeConfirmAction, tasks: Task[]) => Promise<boolean>
) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [dialog, setDialog] = useState<
    'picker' | Exclude<QueueShortcut, 'not-now' | 'done' | 'acknowledge'> | null
  >(null)
  const [busy, setBusy] = useState(false)
  const anchor = useRef<string | null>(null)
  const chosen = queue.filter(({ task }) => selected.has(task.id)).map((w) => w.task)
  if (chosen.length !== selected.size) setSelected(new Set(chosen.map((t) => t.id)))
  if (dialog && (!queue.length || (dialog !== 'picker' && !chosen.length))) setDialog(null)

  function clear(): void {
    anchor.current = null
    setSelected(new Set())
    setDialog(null)
  }
  function toggle(id: string, range = false): void {
    if (busy) return
    const next = new Set(selected)
    const start = range && selected.size ? queue.findIndex((w) => w.task.id === anchor.current) : -1
    if (start >= 0) {
      const end = queue.findIndex((w) => w.task.id === id)
      for (const w of queue.slice(Math.min(start, end), Math.max(start, end) + 1))
        next.add(w.task.id)
    } else {
      if (!next.delete(id)) next.add(id)
      anchor.current = id
    }
    setSelected(next)
  }
  function target(id?: string): ReadonlySet<string> {
    return id && !selected.has(id) ? new Set([id]) : selected
  }

  const stillWaiting = useStableCallback((ids: ReadonlySet<string>) =>
    queue.filter((w) => ids.has(w.task.id)).map((w) => w.task)
  )
  async function write(
    ids: ReadonlySet<string>,
    action: QueueWrite | { kind: 'snooze'; until: string }
  ): Promise<void> {
    const { session } = getSlayModeState()
    const tasks = stillWaiting(ids)
    if (!tasks.length || tasks.length !== ids.size) return
    const columns = (task: Task) =>
      board.projects.find((p) => p.id === task.project_id)?.columns_config
    if (action.kind === 'acknowledge') {
      const states = useTerminalStateStore.getState().byId
      if (
        tasks.some(
          (t) =>
            !canAcknowledge(t, states[mainAgentSessionId(t)], statusStage(t.status, columns(t)))
        )
      )
        return showSlayModeToast('Some selected tasks cannot be acknowledged')
      if (!(await confirm('acknowledge', tasks))) return
    }
    let gate: CompletionGate | undefined
    if (action.kind === 'done') {
      gate = await confirmTaskCompletion(
        tasks.map((t) => ({
          taskId: t.id,
          title: t.title,
          columns: columns(t),
          pinned: t.pinned,
          pinOrder: t.pin_order,
          status: action.status ?? getFirstCompletedStatus(columns(t)) ?? 'done',
          linkable: isLinkable(t)
        })),
        { confirm: () => confirm('done', tasks) }
      )
      if (!gate.proceed) return
    }
    const before = getSlayModeState()
    if (session?.id !== before.session?.id) return
    const current = stillWaiting(ids)
    if (current.length !== ids.size)
      return showSlayModeToast('The queue changed. Check your selection and try again.')
    const { currentId, touchedId } = before
    const touched = action.kind !== 'edit' && currentId && ids.has(currentId)
    if (touched) setSlayModeState({ touchedId: currentId })
    const openTabs = gate
      ? useTabStore
          .getState()
          .tabs.flatMap((t) => (t.type === 'task' && ids.has(t.taskId) ? [t.taskId] : []))
      : []
    const changes = await (action.kind === 'snooze'
      ? snoozeQueueTasks(current, action.until)
      : applyQueueAction(current, action, board)
    ).catch(() => [])
    const landed = new Set(changes.map((c) => c.taskId))
    const failed = current.length - landed.size
    const now = getSlayModeState()
    if (
      touched &&
      !landed.has(currentId) &&
      now.currentId === currentId &&
      now.touchedId === currentId &&
      now.session?.id === session?.id
    )
      setSlayModeState({ touchedId })
    if (gate && landed.size) {
      // Only run linked cleanup for a fully completed batch.
      const extra = !failed ? await gate.afterComplete() : null
      if (extra || openTabs.length)
        changes[0].extra = {
          completedIds: extra?.completedIds,
          undo: async () => {
            await extra?.undo()
            for (const id of openTabs)
              if (landed.has(id)) useTabStore.getState().openTaskInBackground(id)
          },
          redo: async () => {
            await extra?.redo()
          }
        }
    }
    if (session?.id !== getSlayModeState().session?.id) return
    setSelected((previous) => new Set([...previous].filter((id) => !landed.has(id))))
    if (!landed.size)
      return showSlayModeToast(`Couldn't update ${taskCount(failed)}`, { error: true })
    const changed = changes.filter((c) => c.extra || Object.keys(c.after).length > 0)
    const entryId = logSlayModeBatch(changed, session?.id)
    const verb = {
      snooze: 'Snoozed',
      block: 'Blocked',
      done: 'Marked done',
      acknowledge: 'Acknowledged',
      edit: 'Updated'
    }[action.kind]
    const when =
      action.kind === 'snooze' ? ` until ${formatSnoozeAt(new Date(action.until), new Date())}` : ''
    showSlayModeToast(
      `${verb} ${taskCount(landed.size)}${when}${failed ? ` · ${failed} failed` : ''}`,
      {
        error: failed > 0,
        undo: entryId ? () => void undoSlayMode(entryId) : undefined
      }
    )
  }
  function submit(action: QueueWrite | { kind: 'snooze'; until: string }, ids = selected): void {
    if (busy || !ids.size) return
    setDialog(null)
    anchor.current = null
    setBusy(true)
    void write(ids, action)
      .catch(() => showSlayModeToast("Couldn't update selected tasks", { error: true }))
      .finally(() => setBusy(false))
  }
  function select(ids: ReadonlySet<string>, action?: QueueShortcut): void {
    if (busy) return
    anchor.current = null
    setSelected(ids)
    if (!action || !ids.size) return setDialog(null)
    if (action === 'not-now') {
      onNotNow(stillWaiting(ids).map((t) => t.id))
      return clear()
    }
    if (action === 'acknowledge' || action === 'done') return submit({ kind: action }, ids)
    setDialog(action)
  }
  return {
    selected,
    busy,
    toggle,
    clear,
    select,
    submit,
    dialog,
    chosen,
    run: (action: QueueShortcut, id?: string) => select(target(id), action),
    description: chosen.length === 1 ? chosen[0].title || 'Untitled' : taskCount(chosen.length),
    openPicker: () => {
      if (!busy && queue.length) setDialog('picker')
    },
    close: () => setDialog(null)
  }
}

type Selection = ReturnType<typeof useQueueSelection>
export type QueueSelection = Pick<
  Selection,
  'selected' | 'busy' | 'toggle' | 'clear' | 'run' | 'openPicker'
>

/** Keep the scope of shortcuts visible even when the queue panel is hidden. */
export function QueueSelectionActions({
  selection
}: {
  selection: QueueSelection
}): React.JSX.Element {
  return (
    <div className="flex items-center gap-1 text-xs">
      <SlayModeTip tip="Select queue tasks" keys="V">
        <button
          type="button"
          className="rounded px-1.5 py-1 font-medium hover:bg-accent"
          disabled={selection.busy}
          onClick={selection.openPicker}
        >
          {selection.selected.size} selected
        </button>
      </SlayModeTip>
      <SlayModeTaskActions
        available={new Set(selection.busy ? [] : Object.values(ACTION_KEYS))}
        blocked={false}
        onRun={selection.run}
        testIdPrefix="slay-mode-selection"
      />
      <SlayModeTip tip="Clear selection" keys="Esc">
        <button
          type="button"
          className="rounded p-1.5 hover:bg-accent"
          aria-label="Clear selection"
          onClick={selection.clear}
        >
          <X className="size-3.5" />
        </button>
      </SlayModeTip>
    </div>
  )
}

export function QueueSelectionDialogs({
  queue,
  board,
  selection
}: {
  queue: Queue
  board: SlayModeBoard
  selection: Selection
}): React.JSX.Element | null {
  const { dialog, close, submit, selected, chosen, description } = selection
  const onOpenChange = (open: boolean): void => {
    if (!open) close()
  }
  if (dialog === 'picker')
    return (
      <QueueTaskPicker
        queue={queue}
        projects={board.projects}
        initial={selected}
        onCancel={close}
        onSelect={selection.select}
      />
    )
  if (!dialog || !chosen.length) return null
  if (dialog === 'snooze')
    return (
      <SnoozeDialog
        open
        description={description}
        onOpenChange={onOpenChange}
        onSnooze={(until) => submit({ kind: 'snooze', until })}
      />
    )
  if (dialog === 'block')
    return (
      <BlockedCommentDialog
        open
        subject={description}
        initialComment={null}
        onOpenChange={onOpenChange}
        onSubmit={(comment) => submit({ kind: 'block', comment })}
      />
    )
  return (
    <QueueFieldDialog
      key={dialog}
      field={dialog}
      tasks={chosen}
      board={board}
      onCancel={close}
      onSubmit={submit}
    />
  )
}
