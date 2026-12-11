/**
 * GET /api/agents — every task's main agent that is running now (alive: starting,
 * working, idle, waiting on the user), terminal or chat, with its task: what the Claude app's
 * `agents_list` and `inbox` read. One row per task; scratch terminals and side chats
 * are not agents of the task and are left out. On a hub with login the owner gate cuts
 * the rows to the caller's tasks (`http-owner-policy.ts`).
 *
 * `waitingForYou`: the agent is blocked on the user — a question, a plan, a permission
 * prompt (`awaitingUser` from its hooks, or a pending `waitingOn` permission or
 * elicitation).
 */
import type { Express } from 'express'
import type { RestApiDeps } from '../types'
import { NOT_AVAILABLE_STANDALONE } from '../types'

export interface AgentListRow {
  taskId: string
  taskTitle: string
  taskStatus: string
  projectName: string
  mode: string
  state: string
  waitingForYou: boolean
  /** Background jobs still running (Claude's background shells, monitors, subagents). */
  backgroundJobs: number
  /** ISO time of its last output. */
  lastOutputAt: string | null
}

export function registerAgentsListRoute(app: Express, deps: RestApiDeps): void {
  app.get('/api/agents', async (_req, res) => {
    if (!deps.pty) {
      res.status(501).json({ ok: false, error: NOT_AVAILABLE_STANDALONE })
      return
    }
    try {
      // Terminals, then chats (the hub's mirror of every computer's chat sessions). A
      // paused chat is not running; a dead terminal neither.
      const sessions = [
        ...(await deps.pty.listPtys()),
        ...(deps.chat?.sessions?.() ?? []).map((c) => ({
          ...c,
          tabId: c.sessionId.slice(c.taskId.length + 1)
        }))
      ].filter((s) => s.state !== 'dead' && s.state !== 'hibernated')
      if (sessions.length === 0) {
        res.json({ ok: true, data: [] })
        return
      }
      const marks = sessions.map(() => '?').join(', ')
      const tasks = await deps.db.all<{
        tab_id: string
        task_id: string
        title: string
        status: string
        project_name: string
      }>(
        `SELECT tt.id AS tab_id, t.id AS task_id, t.title, t.status, p.name AS project_name
           FROM terminal_tabs tt
           JOIN tasks t ON t.id = tt.task_id
           JOIN projects p ON p.id = t.project_id
          WHERE tt.is_main = 1 AND t.deleted_at IS NULL AND tt.id IN (${marks})`,
        sessions.map((s) => s.tabId)
      )
      const byTab = new Map(tasks.map((t) => [`${t.task_id}:${t.tab_id}`, t]))
      const rows: AgentListRow[] = []
      for (const s of sessions) {
        const task = byTab.get(`${s.taskId}:${s.tabId}`)
        if (!task) continue
        rows.push({
          taskId: task.task_id,
          taskTitle: task.title,
          taskStatus: task.status,
          projectName: task.project_name,
          mode: s.mode,
          state: s.state,
          waitingForYou:
            s.awaitingUser === true ||
            Boolean(s.waitingOn?.permission) ||
            Boolean(s.waitingOn?.elicitation),
          backgroundJobs: s.backgroundJobs ?? 0,
          lastOutputAt: s.lastOutputTime ? new Date(s.lastOutputTime).toISOString() : null
        })
      }
      rows.sort((a, b) => Number(b.waitingForYou) - Number(a.waitingForYou))
      res.json({ ok: true, data: rows })
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}
