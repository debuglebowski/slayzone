import type { Express } from 'express'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'

/**
 * GET /api/tasks/:id/progress — read a task's progress (`task_progress`, 0-100).
 * Read complement of the CLI's `slay tasks progress` writer (which PATCHes
 * `/api/tasks/:id` with `{ taskProgress }`).
 */
export function registerTaskProgressRoute(app: Express, deps: RestApiDeps): void {
  app.get('/api/tasks/:id/progress', async (req, res) => {
    try {
      const resolved = await resolveByIdPrefix<{ id: string; task_progress: number }>(
        deps.db,
        'tasks',
        req.params.id,
        'Task',
        'id, task_progress'
      )
      if (isResolveFailure(resolved)) {
        res.status(resolved.status).json({ ok: false, error: resolved.error })
        return
      }
      res.json({
        ok: true,
        data: { id: resolved.row.id, task_progress: resolved.row.task_progress }
      })
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}
