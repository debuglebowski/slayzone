import type { Express } from 'express'
import { reportInput, type ReportAuthor } from '@slayzone/task-contracts'
import { CALLER_HEADER } from '@slayzone/task-contracts/caller'
import { addReport, readTaskReports, ReportError } from '@slayzone/task/server'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'
import { sendToTaskAgent } from '../agent'

/**
 * Agent reports — `slay report` (cli/src/commands/report.ts). Nested under the task so
 * the hub's CLI relay lets computer-run agents through (apps/hub/src/cli-relay.ts).
 *
 * - GET  /api/tasks/:id/reports[?type=ask][&open=1] → `{ reports, headline, asks, todos }`
 *   (`open=1`: only asks still waiting for an answer)
 * - POST /api/tasks/:id/reports  `ReportInput` (+ `author`) → `{ report, delivered }`
 *   An answer is also delivered into the asking agent's live session.
 */

function authorOf(body: { author?: unknown }, caller: string | undefined): ReportAuthor {
  const a = body.author as { type?: unknown; id?: unknown } | undefined
  if (a && (a.type === 'agent' || a.type === 'user' || a.type === 'hook'))
    return { type: a.type, id: typeof a.id === 'string' && a.id ? a.id : null }
  return { type: caller === 'agent' ? 'agent' : 'user', id: null }
}

export function registerTaskReportRoutes(app: Express, deps: RestApiDeps): void {
  app.get('/api/tasks/:id/reports', async (req, res) => {
    try {
      const task = await resolveByIdPrefix<{ id: string }>(
        deps.db,
        'tasks',
        req.params.id,
        'Task',
        'id'
      )
      if (isResolveFailure(task)) {
        res.status(task.status).json({ ok: false, error: task.error })
        return
      }
      const data = await readTaskReports(deps.db, task.row.id)
      const type = typeof req.query.type === 'string' && req.query.type ? req.query.type : null
      const open = req.query.open === '1' || req.query.open === 'true'
      res.json({
        ok: true,
        data: {
          ...data,
          reports: type ? data.reports.filter((r) => r.type === type) : data.reports,
          asks: open ? data.asks.filter((a) => !a.answer) : data.asks
        }
      })
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      })
    }
  })

  app.post('/api/tasks/:id/reports', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>
    const parsed = reportInput.safeParse(body)
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        error: parsed.error.issues.map((i) => i.message).join('; ')
      })
      return
    }
    try {
      const task = await resolveByIdPrefix<{ id: string }>(
        deps.db,
        'tasks',
        req.params.id,
        'Task',
        'id'
      )
      if (isResolveFailure(task)) {
        res.status(task.status).json({ ok: false, error: task.error })
        return
      }
      const taskId = task.row.id
      const added = await addReport(
        deps.db,
        taskId,
        parsed.data,
        authorOf(body, req.get(CALLER_HEADER) ?? undefined)
      )
      deps.notifyRenderer({ taskIds: [taskId] })
      let delivered = false
      let deliveryError: string | null = null
      if (added.answered) {
        try {
          await sendToTaskAgent(deps, taskId, added.answered.message, { startIfCold: false })
          delivered = true
        } catch (err) {
          deliveryError = err instanceof Error ? err.message : String(err)
        }
      }
      res.json({
        ok: true,
        data: { report: added.report, delivered, deliveryError }
      })
    } catch (err) {
      if (err instanceof ReportError) {
        res.status(err.status).json({ ok: false, error: err.message })
        return
      }
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      })
    }
  })
}
