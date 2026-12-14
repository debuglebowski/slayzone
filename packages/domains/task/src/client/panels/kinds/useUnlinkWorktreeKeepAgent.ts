import { useStableCallback } from '@slayzone/ui'
import { useTaskPageContext } from '../TaskPageContext'

/**
 * A folder move's Unlink: unlink the task's worktree and nothing else (deletes no
 * folder, restarts nothing). The agent, still running in the old folder while it
 * waits to move, stays there: its folder is the task's folder again, which cancels
 * the move. Undefined while the task has no worktree.
 */
export function useUnlinkWorktreeKeepAgent(): (() => Promise<void>) | undefined {
  const { task, updateTaskAndNotify, agent } = useTaskPageContext()
  const unlink = useStableCallback(() =>
    updateTaskAndNotify({ id: task.id, worktreePath: null, worktreeParentBranch: null }).then(
      () => undefined
    )
  )
  return agent.worktreePath ? unlink : undefined
}
