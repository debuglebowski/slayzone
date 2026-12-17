import type { Express } from 'express'
import { ControlError, controlledBy, controllerOf, setController } from '@slayzone/task/server'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'

/**
 * Who controls a task (docs/plans/spaces-and-views.md, phase 4), for `slay tasks update
 * --controlled-by`. Under /api/tasks so the hub's CLI relay lets computer-run agents
 * through. An orchestrator waits for the tasks it controls with `slay agent wait
 * --controlled` (`/api/agent/:id/controlled/wait`).
 *
 * - GET /api/tasks/:id/controller → `{ controllerId, controls }` (the tasks it controls)
 * - PUT /api/tasks/:id/controller `{ controllerId: string | null }` (id or prefix; null clears)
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
      deps.notifyRenderer({ taskIds: [task.row.id], kinds: ['controls'] })
      res.json({ ok: true, data: { controllerId: link?.controllerId ?? null } })
    } catch (err) {
      if (err instanceof ControlError) {
        res.status(err.status).json({ ok: false, error: err.message })
        return
      }
      res.status(500).json({ ok: false, error: error(err) })
    }
  })
}
