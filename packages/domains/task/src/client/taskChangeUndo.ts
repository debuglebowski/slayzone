import { getHubIdForTask } from '@slayzone/transport/client'
import { toast } from '@slayzone/ui'
import { replayTaskChange, type TaskChange } from './slay-mode/taskChange'
import { boardTaskUndo } from './taskUndo'
import { getClientForTask } from './trpc'

/**
 * A task page's own action (its header's Back to Todo) as one step of the app's undo
 * log (`boardTaskUndo`), offered on a toast: Undo writes the task's values back while it
 * still holds what the action wrote (`replayTaskChange`). Slay Mode logs its actions in
 * its own session instead (`logSlayModeChange`).
 */
export function offerTaskChangeUndo(change: TaskChange, label: string): string {
  const replay = replayTaskChange(getClientForTask(change.taskId), change)
  const id = boardTaskUndo.push({
    label,
    tasks: [{ taskId: change.taskId, hubId: getHubIdForTask(change.taskId) }],
    undo: () => replay('undo'),
    redo: () => replay('redo')
  })
  toast(label, { action: { label: 'Undo', onClick: () => void boardTaskUndo.undo(id) } })
  return id
}
