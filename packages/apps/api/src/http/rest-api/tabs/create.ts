import type { Express } from 'express'
import { createTabRow, tabsEvents } from '@slayzone/task-terminals/server'
import type { AgentId } from '@slayzone/terminal-contracts'
import { NOOP_TASK_BUS, type RestApiDeps } from '../types'
import { attachTerminalTabToLayout } from '@slayzone/task/server'
import { restPrincipalOf } from '../principal'

export function registerTabsCreateRoute(app: Express, deps: RestApiDeps): void {
  app.post('/api/tabs/create', async (req, res) => {
    const body = req.body as { taskId?: unknown; mode?: unknown; label?: unknown }
    const taskId = body?.taskId
    if (typeof taskId !== 'string' || !taskId) {
      res.status(400).json({ error: 'taskId required' })
      return
    }
    const row = await deps.db.prepare('SELECT id FROM tasks WHERE id = ?').get(taskId)
    if (!row) {
      res.status(404).json({ error: `Task not found: ${taskId}` })
      return
    }
    const mode = typeof body.mode === 'string' ? (body.mode as AgentId) : undefined
    const label = typeof body.label === 'string' ? body.label : undefined
    const tab = await createTabRow(deps.db, { taskId, mode, label })

    // Open the task tab so its TaskDetailPage mounts (PTY only spawns when
    // TerminalView mounts in the renderer). Also fires for already-open tasks
    // — broadcast is idempotent.
    await attachTerminalTabToLayout(
      deps.db,
      tab.taskId,
      tab,
      restPrincipalOf(req)?.userId ?? null,
      { ipcMain: deps.taskBus ?? NOOP_TASK_BUS, onMutation: deps.notifyRenderer }
    )
    deps.menu?.emit('open-task', { taskId })
    deps.legacyBroadcast?.('app:open-task', taskId) // slice 5: drop legacy send
    // Trigger renderer re-fetch + auto-focus the new group. Dual-emit: legacy
    // IPC broadcast + tRPC tabsEvents (renderer subscribers land in slice 5).
    deps.legacyBroadcast?.('tabs:changed', { taskId, focusTabId: tab.id })
    tabsEvents.emit('tabs:changed', { taskId, focusTabId: tab.id })

    res.json({ tab, sessionId: `${taskId}:${tab.id}` })
  })
}
