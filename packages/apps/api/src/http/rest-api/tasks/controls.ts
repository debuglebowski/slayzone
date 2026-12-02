import type { Express } from 'express'
import {
  ControlError,
  controlledBy,
  controllerOf,
  reportsOfControlled,
  setController
} from '@slayzone/task/server'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'

/**
 * Who controls a task (docs/plans/spaces-and-views.md, phase 4), for `slay tasks update
 * --controlled-by` and `slay report wait --controlled`. Under /api/tasks so the hub's CLI
 * relay lets computer-run agents through.
 *
 * - GET /api/tasks/:id/controller → `{ controllerId, controls }` (the tasks it controls)
 * - PUT /api/tasks/:id/controller `{ controllerId: string | null }` (id or prefix; null clears)
 * - GET /api/tasks/:id/controlled/reports?since=<iso>&wait=<s> → `{ reports, now }`: what
 *   the tasks it controls reported after `since`; with `wait`, holds until one does or
 *   the wait runs out (max 600 s).
 */

const error = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export function registerTaskControlRoutes(app: Express, deps: RestApiDeps): void {
  const taskOf = (ref: string) =>
    resolveByIdPrefix<{ id: string }>(deps.db, 'tasks', ref, 'Task', 'id')

  app.get('/api/tasks/:id/controller', async (req, res) => {
    try {
      const task = await taskOf(req.params.id)
      if (isResolveFailure(task)) {
        res.status(task.status).json({ ok: false, error: task.error })
        return
      }
      res.json({
        ok: true,
        data: {
          controllerId: await controllerOf(deps.db, task.row.id),
          controls: await controlledBy(deps.db, task.row.id)
        }
      })
    } catch (err) {
      res.status(500).json({ ok: false, error: error(err) })
    }
  })

  app.put('/api/tasks/:id/controller', async (req, res) => {
    const raw = (req.body ?? {}) as { controllerId?: unknown }
    if (raw.controllerId !== null && typeof raw.controllerId !== 'string') {
      res.status(400).json({ ok: false, error: 'controllerId must be a task id or null' })
      return
    }
    try {
      const task = await taskOf(req.params.id)
      if (isResolveFailure(task)) {
        res.status(task.status).json({ ok: false, error: task.error })
        return
      }
      let controllerId: string | null = null
      if (typeof raw.controllerId === 'string') {
        const controller = await taskOf(raw.controllerId)
        if (isResolveFailure(controller)) {
          res.status(controller.status).json({ ok: false, error: controller.error })
          return
        }
        controllerId = controller.row.id
      }
      const link = await setController(deps.db, task.row.id, controllerId)
      deps.notifyRenderer({ taskIds: [task.row.id] })
      res.json({ ok: true, data: { controllerId: link?.controllerId ?? null } })
    } catch (err) {
      if (err instanceof ControlError) {
        res.status(err.status).json({ ok: false, error: err.message })
        return
      }
      res.status(500).json({ ok: false, error: error(err) })
    }
  })

  app.get('/api/tasks/:id/controlled/reports', async (req, res) => {
    try {
      const task = await taskOf(req.params.id)
      if (isResolveFailure(task)) {
        res.status(task.status).json({ ok: false, error: task.error })
        return
      }
      const since =
        typeof req.query.since === 'string' && req.query.since ? req.query.since : undefined
      const waitS = Math.min(Math.max(Number(req.query.wait) || 0, 0), 600)
      const deadline = Date.now() + waitS * 1000
      let closed = false
      res.on('close', () => {
        closed = true
      })
      for (;;) {
        const now = new Date().toISOString()
        const reports = await reportsOfControlled(deps.db, task.row.id, since)
        if (reports.length > 0 || Date.now() >= deadline || closed) {
          if (!closed) res.json({ ok: true, data: { reports, now } })
          return
        }
        await new Promise((r) => setTimeout(r, 1000))
      }
    } catch (err) {
      if (!res.headersSent) res.status(500).json({ ok: false, error: error(err) })
    }
  })
}
