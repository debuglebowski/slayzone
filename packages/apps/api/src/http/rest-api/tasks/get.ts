import type { Express } from 'express'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'
import { getRuntimeAdapters } from '@slayzone/task/server'
import { respondFrameTooLarge } from '../computer-frame-limit'
import { formatEstimate, parseEstimateScale } from '@slayzone/projects-contracts'

/**
 * GET /api/tasks/:id — single-task detail.
 * Mirrors `slay tasks view` (cli/src/commands/tasks/view.ts): id-prefix
 * addressing, full task row + project_name + project_path, tag names
 * (sort_order, name), dependency blockers and blocking (id + title each).
 */
export function registerGetTaskRoute(app: Express, deps: RestApiDeps): void {
  app.get('/api/tasks/:id', async (req, res) => {
    try {
      const db = deps.db
      const resolved = await resolveByIdPrefix<{ id: string }>(
        db,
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

      // `project_path` is here for `slay tasks update --worktree-path`: deriving
      // which repo owns a worktree needs the project's folder, and the CLI must
      // not read the hub's DB file to get it (that is exactly what broke against a
      // hub on another machine). It is the folder on the computer this task's work
      // runs on — where its worktrees are.
      const row = await db.get<Record<string, unknown>>(
        `SELECT t.*, p.name AS project_name, p.estimate_scale AS project_estimate_scale
         FROM tasks t JOIN projects p ON t.project_id = p.id
         WHERE t.id = ?`,
        [taskId]
      )
      if (!row) {
        res.status(404).json({ ok: false, error: `Task not found: ${req.params.id}` })
        return
      }
      // The task's paths live on its computer (§9 Phase 7d): only whether they are set.
      const { project_estimate_scale, ...task } = row
      // The task size estimate as the project's scale shows it (a t-shirt size); null
      // without one.
      task.task_size_estimate_label =
        formatEstimate(
          parseEstimateScale(project_estimate_scale),
          (row.task_size_estimate as number | null) ?? null
        ) || null
      task.has_worktree = Boolean(row.has_worktree)
      task.has_base_dir = Boolean(row.has_base_dir)
      task.project_path = await getRuntimeAdapters().projectRootForTask(
        db,
        taskId,
        task.project_id as string
      )

      const tags = (
        await db.all<{ name: string }>(
          `SELECT tg.name FROM tags tg JOIN task_tags tt ON tg.id = tt.tag_id
           WHERE tt.task_id = ? ORDER BY tg.sort_order, tg.name`,
          [taskId]
        )
      ).map((r) => r.name)

      const blockers = await db.all<{ id: string; title: string }>(
        `SELECT t.id, t.title FROM tasks t JOIN task_dependencies td ON t.id = td.task_id
         WHERE td.blocks_task_id = ?`,
        [taskId]
      )
      const blocking = await db.all<{ id: string; title: string }>(
        `SELECT t.id, t.title FROM tasks t JOIN task_dependencies td ON t.id = td.blocks_task_id
         WHERE td.task_id = ?`,
        [taskId]
      )

      res.json({ ok: true, data: { ...task, tags, blockers, blocking } })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}
