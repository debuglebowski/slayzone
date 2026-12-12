import type { Express } from 'express'
import { setTasksBlockedOp, updateTaskOp } from '@slayzone/task/server'
import type { RestApiDeps } from '../types'
import { NOOP_TASK_BUS } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'

/**
 * Manual "blocked waiting" flag on a task (the `is_blocked` / `blocked_comment`
 * columns — distinct from dependency blockers). Mirrors `slay tasks blocked`
 * (cli/src/commands/tasks/blocked.ts):
 *
 * - GET  /api/tasks/:id/blocked                      → current state + dep blockers
 * - POST /api/tasks/:id/blocked  { on: true }        → set blocked
 *                                { off: true }       → clear blocked + comment
 *                                { toggle: true }    → flip
 *                                { comment: string } → set blocked + comment
 *                                { comment: null }   → clear comment only
 *                                { until: ISO }      → set blocked, lifting then
 *                                { until: null }     → clear that time only
 *   (`until` goes with any of the others; the hub's waker lifts the block at that
 *   time, `blocker-wake.ts`. Unblocking clears it.)
 *
 * Both respond with `{ is_blocked, blocked_comment, blocked_until, blockers }` (CLI parity),
 * where `blockers` is the dependency-based blocker list shown for context.
 */

interface BlockedRow {
  id: string
  is_blocked: number
  blocked_comment: string | null
}

async function readState(
  db: RestApiDeps['db'],
  taskId: string
): Promise<{
  is_blocked: boolean
  blocked_comment: string | null
  blocked_until: string | null
  blockers: unknown[]
}> {
  const updated = await db.get<{
    is_blocked: number
    blocked_comment: string | null
    blocked_until: string | null
  }>(`SELECT is_blocked, blocked_comment, blocked_until FROM tasks WHERE id = ?`, [taskId])
  const blockers = await db.all(
    `SELECT t.id, t.title FROM tasks t JOIN task_dependencies td ON t.id = td.task_id
     WHERE td.blocks_task_id = ?`,
    [taskId]
  )
  return {
    is_blocked: Boolean(updated?.is_blocked),
    blocked_comment: updated?.blocked_comment ?? null,
    blocked_until: updated?.blocked_until ?? null,
    blockers
  }
}

export function registerTaskBlockedRoutes(app: Express, deps: RestApiDeps): void {
  app.get('/api/tasks/:id/blocked', async (req, res) => {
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
      res.json({ ok: true, data: await readState(deps.db, task.row.id) })
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.post('/api/tasks/:id/blocked', async (req, res) => {
    const body = (req.body ?? {}) as {
      on?: unknown
      off?: unknown
      toggle?: unknown
      comment?: unknown
      until?: unknown
    }
    const hasComment = 'comment' in body
    if (body.comment !== undefined && body.comment !== null && typeof body.comment !== 'string') {
      res.status(400).json({ ok: false, error: 'comment must be a string or null' })
      return
    }
    const hasUntil = 'until' in body && body.until !== undefined
    const untilMs = typeof body.until === 'string' ? Date.parse(body.until) : Number.NaN
    if (hasUntil && body.until !== null && !Number.isFinite(untilMs)) {
      res.status(400).json({ ok: false, error: 'until must be a time (ISO) or null' })
      return
    }
    try {
      const db = deps.db
      const resolved = await resolveByIdPrefix<BlockedRow>(
        db,
        'tasks',
        req.params.id,
        'Task',
        'id, is_blocked, blocked_comment'
      )
      if (isResolveFailure(resolved)) {
        res.status(resolved.status).json({ ok: false, error: resolved.error })
        return
      }
      const task = resolved.row
      const opDeps = { ipcMain: deps.taskBus ?? NOOP_TASK_BUS, onMutation: deps.notifyRenderer }
      const ids = [task.id]
      // The one Blocked path (`setTasksBlockedOp`): blocking acknowledges, unblocking asks
      // for you again and drops the note and the time (`updateTask`'s rules).
      const until = hasUntil
        ? body.until === null
          ? null
          : new Date(untilMs).toISOString()
        : undefined
      const unblock = body.off === true || (body.toggle === true && Boolean(task.is_blocked))
      const block =
        !unblock &&
        (body.on === true ||
          body.toggle === true ||
          typeof body.comment === 'string' ||
          (hasUntil && body.until !== null))
      if (unblock) await setTasksBlockedOp(db, { ids, blocked: false }, opDeps)
      else if (block)
        await setTasksBlockedOp(
          db,
          {
            ids,
            blocked: true,
            ...(typeof body.comment === 'string' ? { comment: body.comment } : {}),
            ...(until ? { until } : {})
          },
          opDeps
        )
      // Not a block: only the note (--no-comment) or the time (--no-until) goes.
      const clear = {
        ...(!unblock && hasComment && body.comment === null ? { blockedComment: null } : {}),
        ...(!unblock && until === null ? { blockedUntil: null } : {})
      }
      if (Object.keys(clear).length > 0) await updateTaskOp(db, { id: task.id, ...clear }, opDeps)

      res.json({ ok: true, data: await readState(db, task.id) })
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}
