import type { Express } from 'express'
import { readTaskPaths } from '@slayzone/task/server'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'
import { respondFrameTooLarge } from '../computer-frame-limit'

/**
 * GET /api/tasks/:id/paths — the task's worktree and base dir, read from the computer
 * that holds them (§9 Phase 7d: the hub keeps no copy). The same relay as the app's
 * `task.paths`; `GET /api/tasks/:id` carries only whether they are set.
 * → `{ state: 'ok' | 'offline' | 'unanswered', worktree_path, base_dir }`.
 */
export function registerTaskPathsRoute(app: Express, deps: RestApiDeps): void {
  app.get('/api/tasks/:id/paths', async (req, res) => {
    try {
      const resolved = await resolveByIdPrefix<{ id: string }>(
        deps.db,
        'tasks',
        req.params.id,
        'Task',
        'id'
      )
      if (isResolveFailure(resolved)) {
        res.status(resolved.status).json({ ok: false, error: resolved.error })
        return
      }
      const taskId = resolved.row.id
      const paths = (await readTaskPaths([taskId]))[taskId]
      const data =
        paths?.state === 'ok'
          ? { state: 'ok', worktree_path: paths.worktreePath, base_dir: paths.baseDir }
          : {
              state: paths?.state === 'offline' && paths.unanswered ? 'unanswered' : 'offline',
              worktree_path: null,
              base_dir: null
            }
      res.json({ ok: true, data })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}
