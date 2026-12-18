import { TRPCError } from '@trpc/server'
import type { SlayzoneDb } from '@slayzone/platform'
import { tabsEvents } from '@slayzone/task-terminals/server'
import { taskEvents } from './events'

/** Change the role and mode projection together without moving or restarting either session. */
export async function promoteMainAgent(
  db: SlayzoneDb,
  taskId: string,
  tabId: string
): Promise<void> {
  const [task] = (await db.batchTxn([
    {
      type: 'get',
      sql: `SELECT t.project_id, COALESCE(t.main_agent_tab_id, t.id) AS current_id
            FROM tasks t JOIN projects p ON p.id = t.project_id
            JOIN terminal_tabs tt ON tt.task_id = t.id
            WHERE t.id = ? AND tt.id = ? AND tt.mode <> 'terminal' AND t.deleted_at IS NULL
              AND tt.is_provider_archive = 0 AND tt.id NOT IN (SELECT id FROM chat_threads)
              AND (tt.owner_user_id IS NULL OR tt.owner_user_id = COALESCE(t.created_by_user_id, p.owner_user_id))`,
      params: [taskId, tabId]
    },
    {
      type: 'run',
      sql: `UPDATE tasks
            SET main_agent_tab_id = ?, agent_id = (
              SELECT mode FROM terminal_tabs WHERE id = ? AND task_id = tasks.id
            ), agent_state_at = NULL, current_turn_time_estimate_at = NULL,
              next_turn_time_estimate_minutes = NULL, updated_at = datetime('now')
            WHERE id = ? AND deleted_at IS NULL AND COALESCE(main_agent_tab_id, id) <> ?
              AND EXISTS (
                SELECT 1 FROM terminal_tabs tt JOIN projects p ON p.id = tasks.project_id
                WHERE tt.task_id = tasks.id AND tt.id = ? AND tt.mode <> 'terminal'
                  AND tt.is_provider_archive = 0 AND tt.id NOT IN (SELECT id FROM chat_threads)
                  AND (tt.owner_user_id IS NULL OR tt.owner_user_id = COALESCE(tasks.created_by_user_id, p.owner_user_id))
              )`,
      params: [tabId, tabId, taskId, tabId, tabId]
    },
    {
      type: 'run',
      sql: `UPDATE terminal_tabs SET is_main = (id = ?)
            WHERE task_id = ? AND (is_main = 1 OR id = ?)
              AND EXISTS (SELECT 1 FROM tasks WHERE id = ? AND main_agent_tab_id = ?)`,
      params: [tabId, taskId, tabId, taskId, tabId]
    }
  ])) as [{ project_id: string; current_id: string } | undefined]
  if (!task) throw new TRPCError({ code: 'NOT_FOUND', message: 'Agent tab not found' })
  if (task.current_id === tabId) return
  taskEvents.emit('task:main-agent-changed', { taskId, tabId, projectId: task.project_id })
  tabsEvents.emit('tabs:changed', { taskId })
  taskEvents.emit('task:updated', { taskId, projectId: task.project_id })
}
