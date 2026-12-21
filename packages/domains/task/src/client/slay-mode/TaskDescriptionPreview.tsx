import { RichTextEditor } from '@slayzone/editor'
import { normalizeDescription, type Task } from '@slayzone/task-contracts'
import { useTaskFullRow } from '../useTaskFullRow'

/**
 * A task's description, read-only, from its full row (`task.get` on its hub): the board's
 * rows are card rows, which leave the description out (`TASK_CARD_OMITTED_FIELDS`).
 * Triage and Refine mode show the task this way, not its page.
 */
export function TaskDescriptionPreview({
  task,
  testId
}: {
  task: Task
  testId: string
}): React.JSX.Element {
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
      testId={testId}
    />
  )
}
