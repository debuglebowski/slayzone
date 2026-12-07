/**
 * A task's duplicate links (`tasks.duplicate_of_id`, set by triage "Mark duplicate"):
 * on a duplicate, the task it duplicates; on an original, the tasks marked duplicates
 * of it. A click opens the task. Nothing when there are no links.
 *
 * @module task/client/DuplicateLinksCard
 */
import { Copy } from 'lucide-react'
import { useTabStore } from '@slayzone/tabs-state'
import { duplicateLinks, type Task } from '@slayzone/task-contracts'
import { useBoardTasksAndProjects } from './useBoardTasks'

function TaskLink({ task }: { task: Task }): React.JSX.Element {
  return (
    <button
      type="button"
      data-testid={`duplicate-link-${task.id}`}
      title={task.title}
      onClick={() => useTabStore.getState().openTask(task.id)}
      className="flex w-full min-w-0 items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2 py-1 text-left text-xs text-foreground hover:border-muted-foreground"
    >
      <Copy aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      <span className="truncate">{task.title}</span>
    </button>
  )
}

export function DuplicateLinksCard({ task }: { task: Task }): React.JSX.Element | null {
  const board = useBoardTasksAndProjects({ enabled: true })
  const { originalId, original, duplicates } = duplicateLinks(task, board?.tasks ?? [])
  if (!originalId && duplicates.length === 0) return null
  return (
    <div className="space-y-2" data-testid="duplicate-links">
      {originalId && (
        <div>
          <span className="mb-1 block text-sm text-muted-foreground">Duplicate of</span>
          {original ? (
            <TaskLink task={original} />
          ) : (
            <p data-testid="duplicate-missing" className="text-xs text-muted-foreground">
              A task not on this board ({originalId.slice(0, 8)})
            </p>
          )}
        </div>
      )}
      {duplicates.length > 0 && (
        <div>
          <span className="mb-1 block text-sm text-muted-foreground">Duplicates</span>
          <div className="space-y-1">
            {duplicates.map((d) => (
              <TaskLink key={d.id} task={d} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
