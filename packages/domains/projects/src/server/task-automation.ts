import type { SlayzoneDb } from '@slayzone/platform'
import {
  autoMoveTarget,
  isTerminalStatus,
  parseColumnsConfig,
  type TaskAutomationConfig
} from '@slayzone/projects-contracts'

/**
 * A project's task automation (`TaskAutomationConfig`, Project settings › General): the
 * hub moves a task as its agents change state.
 *
 * - "When Agent starts working" (`on_terminal_active`): a REAL turn of an agent of the
 *   task (the caller's gate: user input, or an agent that reports only real turns) moves
 *   it, from the "Move from" columns (`autoMoveTarget`). A spawn or resume settle, or
 *   opening a task, is no turn. A turn's running edge can come before its input mark (a
 *   chat's first message: the CLI's own turn-started beats the outbox's), so a turn whose
 *   start was not seen as real moves at its end instead — never one whose start already
 *   moved it (the user may have moved the task since).
 * - "When Agent becomes idle" (`on_terminal_idle`): `running → idle` moves it. It wins
 *   over the late move above.
 *
 * Never out of Done or Canceled: an explicit close wins.
 */
export interface TaskAutomation {
  onStateChange(
    sessionId: string,
    newState: string,
    oldState: string,
    /** A real turn (the hub's gate: `hasSessionUserInput` or `reportsOnlyRealTurns`). */
    realTurn: boolean
  ): Promise<void>
}

export function createTaskAutomation(deps: {
  db: SlayzoneDb
  /**
   * Moves the task: the hub's one task update (`updateOrCompleteTaskOp` — history,
   * board push, integration push; a completed column is a mark done, its agents
   * stopped and its tab closed). Injected: projects cannot depend on the task domain.
   */
  setStatus: (taskId: string, status: string) => Promise<unknown>
}): TaskAutomation {
  /** Sessions whose current turn started as a real one (its start had its say). */
  const realStart = new Set<string>()

  async function move(taskId: string, which: 'active' | 'idle'): Promise<'moved' | 'none'> {
    const task = await deps.db.get<{ id: string; status: string; project_id: string }>(
      'SELECT id, status, project_id FROM tasks WHERE id = ?',
      [taskId]
    )
    if (!task) return 'none'
    const project = await deps.db.get<{
      task_automation_config: string | null
      columns_config: string | null
    }>('SELECT task_automation_config, columns_config FROM projects WHERE id = ?', [
      task.project_id
    ])
    if (!project?.task_automation_config) return 'none'
    const config = JSON.parse(project.task_automation_config) as TaskAutomationConfig
    const columns = parseColumnsConfig(project.columns_config)
    let target: string | null
    if (which === 'active') target = autoMoveTarget(config, task.status, columns)
    else {
      target = config.on_terminal_idle
      if (target && (target === task.status || isTerminalStatus(task.status, columns)))
        target = null
    }
    if (!target) return 'none'
    await deps.setStatus(task.id, target)
    return 'moved'
  }

  /** Whether the project moves tasks when their agent becomes idle. */
  async function hasIdleMove(taskId: string): Promise<boolean> {
    const row = await deps.db.get<{ task_automation_config: string | null }>(
      `SELECT p.task_automation_config FROM tasks t JOIN projects p ON p.id = t.project_id
        WHERE t.id = ?`,
      [taskId]
    )
    if (!row?.task_automation_config) return false
    return !!(JSON.parse(row.task_automation_config) as TaskAutomationConfig).on_terminal_idle
  }

  return {
    async onStateChange(sessionId, newState, oldState, realTurn) {
      const taskId = sessionId.split(':')[0]
      if (!taskId) return
      try {
        if (newState === 'running') {
          if (!realTurn) {
            realStart.delete(sessionId)
            return
          }
          realStart.add(sessionId)
          await move(taskId, 'active')
          return
        }
        const working = oldState === 'running' || oldState === 'background'
        const turnEnded = working && (newState === 'idle' || newState === 'error')
        const startWasReal = realStart.delete(sessionId)
        if (!turnEnded) return
        if (oldState === 'running' && newState === 'idle' && (await hasIdleMove(taskId))) {
          await move(taskId, 'idle')
          return
        }
        if (realTurn && !startWasReal) await move(taskId, 'active')
      } catch {
        /* best-effort: a bad config or a gone task moves nothing */
      }
    }
  }
}
