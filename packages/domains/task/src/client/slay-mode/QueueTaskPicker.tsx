import { useRef, useState } from 'react'
import { Search } from 'lucide-react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  matchesShortcut,
  useShortcutStore
} from '@slayzone/ui'
import type { WaitingTask } from '@slayzone/tabs-state'
import type { Task } from '@slayzone/task-contracts'
import { ACTION_KEYS, type SlayModePageAction } from './slayModePage'
import type { SlayModeBoard } from './useSlayModeData'

export type QueueShortcut = SlayModePageAction | 'not-now'

/** Draft membership stays local until Select or an action. Search only changes which
 * rows are shown. Tasks leaving the live queue drop out of the draft permanently. */
export function QueueTaskPicker({
  queue,
  projects,
  initial,
  onSelect,
  onCancel
}: {
  queue: readonly WaitingTask<Task>[]
  projects: SlayModeBoard['projects']
  initial: ReadonlySet<string>
  onSelect: (ids: ReadonlySet<string>, action?: QueueShortcut) => void
  onCancel: () => void
}): React.JSX.Element {
  const [picked, setPicked] = useState(initial)
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const names = new Map(projects.map((p) => [p.id, p.name]))
  const live = queue.filter(({ task }) => picked.has(task.id))
  if (live.length !== picked.size) setPicked(new Set(live.map((w) => w.task.id)))
  const terms = query.toLowerCase().trim().split(/\s+/)
  const rows = queue.filter(({ task }) => {
    const text = `${task.title || 'Untitled'} ${names.get(task.project_id) ?? ''}`.toLowerCase()
    return terms.every((term) => text.includes(term))
  })
  const visibleCount = rows.filter(({ task }) => picked.has(task.id)).length
  const all = rows.length > 0 && visibleCount === rows.length
  const hidden = picked.size - visibleCount

  function toggle(id: string): void {
    const next = new Set(picked)
    if (!next.delete(id)) next.add(id)
    setPicked(next)
  }
  function selectVisible(select: boolean): void {
    const next = new Set(picked)
    for (const { task } of rows) {
      if (select) next.add(task.id)
      else next.delete(task.id)
    }
    setPicked(next)
  }
  function onKey(e: React.KeyboardEvent): void {
    if (e.nativeEvent.isComposing) return
    const key = e.key.toLowerCase()
    const editing = e.target === search.current
    if (
      !editing &&
      matchesShortcut(e.nativeEvent, useShortcutStore.getState().getKeys('complete-close-tab'))
    ) {
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat && picked.size) onSelect(picked, 'done')
      return
    }
    if (e.altKey) return
    const modified = e.metaKey || e.ctrlKey
    if ((modified && key === 'f') || (!modified && !editing && key === '/')) {
      e.preventDefault()
      search.current?.focus()
      search.current?.select()
      return
    }
    if (modified) {
      if (!editing && !e.shiftKey && key === 'a') {
        e.preventDefault()
        selectVisible(true)
      }
      return
    }
    const down = key === 'arrowdown' || (editing ? key === 'enter' : key === 'j')
    const up = key === 'arrowup' || (!editing && key === 'k')
    if (down || up) {
      e.preventDefault()
      const inputs = Array.from(list.current?.querySelectorAll('input') ?? [])
      const index = inputs.indexOf(e.target as HTMLInputElement)
      const next = index < 0 ? (up ? inputs.length - 1 : 0) : index + (up ? -1 : 1)
      inputs[Math.max(0, Math.min(inputs.length - 1, next))]?.focus()
      return
    }
    if (editing || (e.target instanceof HTMLButtonElement && key === 'enter')) return
    if (key === 'enter') {
      e.preventDefault()
      onSelect(picked)
      return
    }
    const action = key === 'n' ? 'not-now' : ACTION_KEYS[key]
    if (action && picked.size) {
      e.preventDefault()
      if (!e.repeat) onSelect(picked, action)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
    >
      <DialogContent
        instant
        showCloseButton={false}
        className="flex h-[min(76vh,44rem)] w-[calc(100%-2rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          list.current?.querySelector('input')?.focus()
        }}
        onKeyDown={onKey}
      >
        <div className="shrink-0 border-b px-6 pt-5 pb-4">
          <DialogTitle>Select queue tasks</DialogTitle>
          <DialogDescription className="mt-1.5 text-sm">
            Check tasks and choose Select to return to the queue. Task shortcuts work here too,
            including H to snooze, B to block, and D to mark done.
          </DialogDescription>
          <div className="relative mt-4">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={search}
              type="search"
              aria-label="Search tasks or projects"
              placeholder="Search tasks or projects…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                if (list.current) list.current.scrollTop = 0
              }}
              className="h-10 pl-9"
            />
          </div>
        </div>
        <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-2">
          {rows.length === 0 && (
            <p className="py-12 text-center text-sm text-muted-foreground">No matching tasks</p>
          )}
          {rows.map(({ task }) => {
            const project = names.get(task.project_id)
            return (
              <label
                key={task.id}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-4 py-2 text-sm hover:bg-accent/50 focus-within:bg-accent"
              >
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-primary"
                  checked={picked.has(task.id)}
                  onKeyDown={(e) => {
                    if (e.key === ' ') {
                      e.preventDefault()
                      if (!e.repeat) toggle(task.id)
                    }
                  }}
                  onChange={() => toggle(task.id)}
                />
                <span className="min-w-0 flex-1 truncate">{task.title || 'Untitled'}</span>
                {project && (
                  <span className="max-w-48 truncate text-xs text-muted-foreground">{project}</span>
                )}
              </label>
            )
          })}
        </div>
        <div className="shrink-0 border-t px-5 pt-3 pb-4">
          <p className="mb-3 text-xs text-muted-foreground">
            / Search · ↑ ↓ Move · Space Toggle · Enter Select · Esc Cancel
          </p>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={!rows.length}
              onClick={() => selectVisible(!all)}
            >
              {query.trim()
                ? all
                  ? 'Clear matches'
                  : 'Select matches'
                : all
                  ? 'Clear all'
                  : 'Select all'}
            </Button>
            <span className="flex-1 text-xs text-muted-foreground" aria-live="polite">
              {picked.size} selected{hidden ? ` · ${hidden} hidden` : ''}
            </span>
            <Button variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button onClick={() => onSelect(picked)}>Select</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
