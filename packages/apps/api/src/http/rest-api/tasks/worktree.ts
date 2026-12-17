import type { Express } from 'express'
import { createTaskWorktreeOp, TaskWorktreeError } from '@slayzone/task/server'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'

/**
 * POST /api/tasks/:id/worktree `{ branch?, existingBranch? }` — create a worktree for
 * the task and link it (`slay tasks worktree`). Same flow as auto-creation: the
 * task's computer runs git, in the configured worktree base folder, with the
 * project's copy policy and setup script. No body = a new branch named after the task.
 *
 * → `{ taskId, worktreePath, branch, existingBranch, parentBranch, recovered }`.
 * 400 bad input / git refused, 404 unknown task, 409 already has a worktree,
 * 503 no computer connected for the task.
 */
export function registerTaskWorktreeRoute(app: Express, deps: RestApiDeps): void {
  app.post('/api/tasks/:id/worktree', async (req, res) => {
    const body = (req.body ?? {}) as { branch?: unknown; existingBranch?: unknown }
    for (const key of ['branch', 'existingBranch'] as const) {
      if (body[key] !== undefined && typeof body[key] !== 'string') {
        res.status(400).json({ ok: false, error: `${key} must be a string` })
        return
      }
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
      const result = await createTaskWorktreeOp(deps.db, task.row.id, {
        branch: body.branch as string | undefined,
        existingBranch: body.existingBranch as string | undefined
      })
      deps.notifyRenderer({ taskIds: [task.row.id], kinds: ['row'] })
      res.json({ ok: true, data: { taskId: task.row.id, ...result } })
    } catch (err) {
      if (err instanceof TaskWorktreeError) {
        res.status(err.status).json({ ok: false, error: err.message })
        return
      }
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}
