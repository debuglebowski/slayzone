/**
 * The Triage dialogs, shared by the Triage view (`@slayzone/tasks` triage) and SuperSlay's
 * Triage mode: Decline (an optional reason, kept in the task's history) and Mark as
 * duplicate (pick the original). Snooze is `SnoozeDialog`.
 */
import { useState } from 'react'
import type { Project } from '@slayzone/projects-contracts'
import { timeOf, type Task } from '@slayzone/task-contracts'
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
  Textarea
} from '@slayzone/ui'

export function DeclineDialog({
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

export function DuplicateDialog({
  task,
  tasks,
  projectById,
  onClose,
  onPick
}: {
  task: Task | null
  tasks: readonly Task[]
  projectById: ReadonlyMap<string, Pick<Project, 'name'>>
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
