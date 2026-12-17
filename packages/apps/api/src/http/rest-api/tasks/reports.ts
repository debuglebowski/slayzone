import type { Express } from 'express'
import { reportInput, type ReportAuthor } from '@slayzone/task-contracts'
import { CALLER_HEADER } from '@slayzone/task-contracts/caller'
import { addReport, readTaskReports, ReportError } from '@slayzone/task/server'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'

/**
 * Agent reports — `slay report note` / `list` (cli/src/commands/report.ts). Nested under
 * the task so the hub's CLI relay lets computer-run agents through
 * (apps/hub/src/cli-relay.ts).
 *
 * - GET  /api/tasks/:id/reports[?type=note] → `{ reports, headline, todos }`
 * - POST /api/tasks/:id/reports  `ReportInput` (+ `author`) → `{ report, delivered: false }`
 *   An agent or the user writes a `note`; anything else is refused (400) with what to do
 *   instead (`checkReportInput`), so an older CLI's `slay report done|ask|…` says it.
 *   A hook's `reply` / `todo` arrive over the computer relay, not here.
 */

function authorOf(body: { author?: unknown }, caller: string | undefined): ReportAuthor {
  const a = body.author as { type?: unknown; id?: unknown } | undefined
  // `hook` is the computer relay's author, never a REST caller's.
  if (a && (a.type === 'agent' || a.type === 'user'))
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
      res.json({
        ok: true,
        data: {
          ...data,
          reports: type ? data.reports.filter((r) => r.type === type) : data.reports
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
      const report = await addReport(
        deps.db,
        taskId,
        parsed.data,
        authorOf(body, req.get(CALLER_HEADER) ?? undefined)
      )
      deps.notifyRenderer({ taskIds: [taskId], kinds: ['reports'] })
      // `delivered` stays for older CLIs, which print it for an answer.
      res.json({ ok: true, data: { report, delivered: false, deliveryError: null } })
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
