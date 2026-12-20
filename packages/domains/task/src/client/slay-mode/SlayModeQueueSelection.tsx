import { useRef, useState } from 'react'
import { AlarmClock, ListEnd, X } from 'lucide-react'
import type { WaitingTask } from '@slayzone/tabs-state'
import type { Task } from '@slayzone/task-contracts'
import { formatSnoozeAt } from '@slayzone/task-contracts/snooze-time'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@slayzone/ui'
import { SnoozeDialog } from '../SnoozeDialog'
import { logSlayModeSnooze, undoSlayMode } from './slayModeHistory'
import { getSlayModeState, setSlayModeState } from './slayModeStore'
import { showSlayModeToast } from './slayModeToast'
import { snoozeQueueTasks } from './taskWake'
import type { SlayModeBoard } from './useSlayModeData'
import { SlayModeTip } from './SlayModeTip'

type Queue = readonly WaitingTask<Task>[]
const taskCount = (n: number): string => `${n} ${n === 1 ? 'task' : 'tasks'}`

/** The queue and picker share IDs. Reordering never changes membership, and a task
 * that leaves and later rejoins is a new arrival, even while choosing a time. */
export function useQueueSelection(queue: Queue, onNotNow: (ids: string[]) => void) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [dialog, setDialog] = useState<'picker' | 'snooze' | null>(null)
  const [busy, setBusy] = useState(false)
  const anchor = useRef<string | null>(null)
  const chosen = queue.filter(({ task }) => selected.has(task.id)).map((w) => w.task)
  if (chosen.length !== selected.size) setSelected(new Set(chosen.map((t) => t.id)))
  if (dialog && (!queue.length || (dialog === 'snooze' && !chosen.length))) setDialog(null)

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
  function toggleAll(): void {
    anchor.current = null
    setSelected(new Set(selected.size === queue.length ? [] : queue.map((w) => w.task.id)))
  }
  // Right-clicking outside a selection only acts on the clicked task.
  function snooze(id?: string): void {
    if (busy || (!id && !selected.size)) return
    if (id && !selected.has(id)) {
      anchor.current = id
      setSelected(new Set([id]))
    }
    setDialog('snooze')
  }
  function notNow(id?: string): void {
    if (busy || (!id && !selected.size)) return
    onNotNow(id && !selected.has(id) ? [id] : chosen.map((t) => t.id))
    clear()
  }
  async function submit(until: string): Promise<void> {
    if (busy || !chosen.length) return
    const { session, currentId, touchedId } = getSlayModeState()
    const touched = currentId && selected.has(currentId)
    if (touched) setSlayModeState({ touchedId: currentId })
    anchor.current = null
    setBusy(true)
    const changes = await snoozeQueueTasks(chosen, until).catch(() => [])
    const landed = new Set(changes.map((c) => c.taskId))
    setBusy(false)
    setSelected((ids) => new Set([...ids].filter((id) => !landed.has(id))))
    const now = getSlayModeState()
    if (session?.id !== now.session?.id) return
    if (
      touched &&
      !landed.has(currentId) &&
      now.currentId === currentId &&
      now.touchedId === currentId
    )
      setSlayModeState({ touchedId })
    const failed = chosen.length - landed.size
    if (!landed.size)
      return showSlayModeToast(`Couldn't snooze ${taskCount(failed)}`, { error: true })
    const entryId = logSlayModeSnooze(changes, session?.id)
    const when = formatSnoozeAt(new Date(until), new Date())
    showSlayModeToast(
      `Snoozed ${taskCount(landed.size)} until ${when}${failed ? ` · ${failed} failed` : ''}`,
      {
        error: failed > 0,
        undo: entryId ? () => void undoSlayMode(entryId) : undefined
      }
    )
  }
  return {
    selected,
    busy,
    toggle,
    clear,
    snooze,
    notNow,
    toggleAll,
    submit,
    dialog,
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
  'selected' | 'busy' | 'toggle' | 'clear' | 'snooze' | 'notNow' | 'openPicker'
>

/** Keep the scope of H and N visible even when the queue panel is hidden. */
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
      <SlayModeTip tip="Snooze selected tasks" keys="H">
        <button
          type="button"
          className="rounded bg-muted-foreground/10 p-1.5 hover:bg-accent"
          aria-label="Snooze selected tasks"
          disabled={selection.busy}
          onClick={() => selection.snooze()}
        >
          <AlarmClock className="size-3.5" />
        </button>
      </SlayModeTip>
      <SlayModeTip tip="Set selected tasks aside" keys="N">
        <button
          type="button"
          className="rounded bg-muted-foreground/10 p-1.5 hover:bg-accent"
          aria-label="Set selected tasks aside"
          disabled={selection.busy}
          onClick={() => selection.notNow()}
        >
          <ListEnd className="size-3.5" />
        </button>
      </SlayModeTip>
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
  projects,
  selection
}: {
  queue: Queue
  projects: SlayModeBoard['projects']
  selection: Selection
}): React.JSX.Element | null {
  if (selection.dialog === 'snooze')
    return (
      <SnoozeDialog
        open
        description={selection.description}
        onOpenChange={(open) => {
          if (!open) selection.close()
        }}
        onSnooze={selection.submit}
      />
    )
  if (selection.dialog !== 'picker') return null
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) selection.close()
      }}
    >
      <DialogContent
        instant
        className="gap-0 overflow-hidden p-0 sm:max-w-lg"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          const dialog = e.currentTarget as HTMLElement
          dialog.querySelector('input')?.focus()
        }}
        onKeyDown={(e) => {
          const key = e.key.toLowerCase()
          if (e.altKey || e.nativeEvent.isComposing) return
          if (e.metaKey || e.ctrlKey) {
            if (key !== 'a' || e.shiftKey) return
            e.preventDefault()
            if (!e.repeat && selection.selected.size !== queue.length) selection.toggleAll()
          } else if (key === 'h' || key === 'n') {
            e.preventDefault()
            if (key === 'h') selection.snooze()
            else selection.notNow()
          } else if (key === 'arrowup' || key === 'arrowdown' || key === 'j' || key === 'k') {
            e.preventDefault()
            const rows = Array.from(e.currentTarget.querySelectorAll('input'))
            const index = rows.indexOf(e.target as HTMLInputElement)
            const step = key === 'arrowup' || key === 'k' ? -1 : 1
            rows[Math.max(0, Math.min(rows.length - 1, index + step))]?.focus()
          }
        }}
      >
        <div className="border-b px-5 py-4">
          <DialogTitle>Select queue tasks</DialogTitle>
          <DialogDescription className="mt-1 text-xs">
            ↑ ↓ to move · Space to toggle · H to snooze · N for Not now
          </DialogDescription>
        </div>
        <div className="max-h-[55vh] overflow-y-auto p-2">
          {queue.map(({ task }) => {
            const project = projects.find((p) => p.id === task.project_id)
            return (
              <label
                key={task.id}
                className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-accent/50 focus-within:bg-accent"
              >
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-primary"
                  checked={selection.selected.has(task.id)}
                  onKeyDown={(e) => {
                    if (e.key !== ' ') return
                    e.preventDefault()
                    if (!e.repeat) selection.toggle(task.id)
                  }}
                  onChange={() => selection.toggle(task.id)}
                />
                <span className="min-w-0 flex-1 truncate">{task.title || 'Untitled'}</span>
                {project && (
                  <span className="max-w-36 truncate text-xs text-muted-foreground">
                    {project.name}
                  </span>
                )}
              </label>
            )
          })}
        </div>
        <div className="flex items-center gap-2 border-t px-4 py-3">
          <Button
            size="sm"
            variant="ghost"
            onClick={selection.toggleAll}
            title="Select all (⌘/Ctrl+A)"
          >
            {selection.selected.size === queue.length ? 'Clear all' : 'Select all'}
          </Button>
          <span className="flex-1 text-xs text-muted-foreground" aria-live="polite">
            {selection.selected.size} selected
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={!selection.selected.size}
            onClick={() => selection.notNow()}
          >
            Not now
          </Button>
          <Button size="sm" disabled={!selection.selected.size} onClick={() => selection.snooze()}>
            <AlarmClock className="size-3.5" />
            Snooze…
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
