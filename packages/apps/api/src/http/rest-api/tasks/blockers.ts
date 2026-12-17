import type { Express, Response } from 'express'
import type { SlayzoneDb } from '@slayzone/platform'
import {
  InvalidTaskUpdateError,
  isTaskBlocked,
  settleBlockAttention,
  writeBlockerLinks
} from '@slayzone/task/server'
import { resolveSnoozeWatchState, type SnoozeWatchState } from '@slayzone/task-contracts'
import { parseColumnsConfig } from '@slayzone/projects-contracts'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'

/**
 * Dependency blockers for a task ("which tasks block :id").
 * Mirrors `slay tasks blockers` (cli/src/commands/tasks/blockers.ts):
 *
 * - GET    /api/tasks/:id/blockers            → current blockers
 * - POST   /api/tasks/:id/blockers  { add: string[] } | { set: string[] }, optional
 *                                    { until: string } — what the added links wait for,
 *                                    { match: 'all' | 'any' } — unblocked once all got
 *                                    there, or the first one
 * - DELETE /api/tasks/:id/blockers  { remove: string[] } | { clear: true }
 *
 * Blocker refs are id prefixes; self-blocking is rejected. A link waits for its
 * blocker to reach a state (`until`: a column of the blocker's project, a category, or
 * stopped / needs-you / running for its agent; default done) and clears itself then
 * (`blocker-wait.ts` in @slayzone/task-contracts). Writes respond with the resulting
 * blocker list (CLI parity: each with `wait_state`, `met_at`) and ping the renderer.
 */

const BLOCKERS_SQL = `SELECT t.id, t.project_id, t.title, t.status, t.priority, p.name AS project_name, t.created_at,
          td.wait_state, td.met_at,
          (SELECT blocker_match FROM tasks WHERE id = td.blocks_task_id) AS blocker_match
   FROM tasks t JOIN task_dependencies td ON t.id = td.task_id
   JOIN projects p ON t.project_id = p.id
   WHERE td.blocks_task_id = ?`

type BlockerRefsResult = { ids: string[] } | { handled: true }

/** Resolve blocker id prefixes; writes the error response itself on failure. */
async function resolveBlockerRefs(
  db: SlayzoneDb,
  taskId: string,
  refs: unknown,
  res: Response
): Promise<BlockerRefsResult> {
  if (!Array.isArray(refs) || refs.length === 0 || refs.some((r) => typeof r !== 'string')) {
    res.status(400).json({ ok: false, error: 'Expected a non-empty array of task id prefixes' })
    return { handled: true }
  }
  const ids: string[] = []
  for (const ref of refs as string[]) {
    const resolved = await resolveByIdPrefix<{ id: string }>(db, 'tasks', ref, 'Task', 'id')
    if (isResolveFailure(resolved)) {
      res.status(resolved.status).json({ ok: false, error: resolved.error })
      return { handled: true }
    }
    if (resolved.row.id === taskId) {
      res.status(400).json({ ok: false, error: 'A task cannot block itself.' })
      return { handled: true }
    }
    ids.push(resolved.row.id)
  }
  return { ids }
}

export function registerTaskBlockersRoutes(app: Express, deps: RestApiDeps): void {
  app.get('/api/tasks/:id/blockers', async (req, res) => {
    try {
      const db = deps.db
      const task = await resolveByIdPrefix<{ id: string }>(db, 'tasks', req.params.id, 'Task', 'id')
      if (isResolveFailure(task)) {
        res.status(task.status).json({ ok: false, error: task.error })
        return
      }
      const blockers = await db.all(BLOCKERS_SQL, [task.row.id])
      res.json({ ok: true, data: blockers })
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.post('/api/tasks/:id/blockers', async (req, res) => {
    const body = (req.body ?? {}) as {
      add?: unknown
      set?: unknown
      until?: unknown
      match?: unknown
    }
    if (body.match !== undefined && body.match !== 'all' && body.match !== 'any') {
      res.status(400).json({ ok: false, error: 'match must be all or any' })
      return
    }
    if ((body.add === undefined) === (body.set === undefined)) {
      res.status(400).json({ ok: false, error: 'Provide exactly one of add, set' })
      return
    }
    if (body.until !== undefined && (typeof body.until !== 'string' || !body.until.trim())) {
      res.status(400).json({ ok: false, error: 'until must be a state' })
      return
    }
    try {
      const db = deps.db
      const task = await resolveByIdPrefix<{ id: string }>(db, 'tasks', req.params.id, 'Task', 'id')
      if (isResolveFailure(task)) {
        res.status(task.status).json({ ok: false, error: task.error })
        return
      }
      const taskId = task.row.id

      const resolved = await resolveBlockerRefs(db, taskId, body.set ?? body.add, res)
      if ('handled' in resolved) return

      // What each link waits for, read against its blocker's project.
      const links: Array<{ blockerTaskId: string; state?: SnoozeWatchState }> = []
      for (const blockerTaskId of resolved.ids) {
        if (typeof body.until !== 'string') {
          links.push({ blockerTaskId })
          continue
        }
        const project = await db.get<{ columns_config: string | null }>(
          'SELECT p.columns_config FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ?',
          [blockerTaskId]
        )
        const state = resolveSnoozeWatchState(
          body.until,
          parseColumnsConfig(project?.columns_config ?? null)
        )
        if (!state) {
          res.status(400).json({
            ok: false,
            error: `Unknown state "${body.until}" for task ${blockerTaskId.slice(0, 8)}: use stopped, needs-you, running, a column of its project, or a category (completed, canceled, …).`
          })
          return
        }
        links.push({ blockerTaskId, state })
      }
      let changed: string[]
      try {
        changed = await writeBlockerLinks(
          db,
          taskId,
          links,
          body.set !== undefined ? 'set' : 'add',
          Date.now(),
          { match: body.match as 'all' | 'any' | undefined }
        )
      } catch (err) {
        if (!(err instanceof InvalidTaskUpdateError)) throw err
        res.status(400).json({ ok: false, error: err.message })
        return
      }

      // The blocked task's row and every blocker that gained or lost it.
      deps.notifyRenderer({ taskIds: changed, kinds: ['row'] })
      const blockers = await db.all(BLOCKERS_SQL, [taskId])
      res.json({ ok: true, data: blockers })
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.delete('/api/tasks/:id/blockers', async (req, res) => {
    const body = (req.body ?? {}) as { remove?: unknown; clear?: unknown }
    const clear = body.clear === true
    if ((body.remove === undefined) === !clear) {
      res.status(400).json({ ok: false, error: 'Provide exactly one of remove, clear' })
      return
    }
    try {
      const db = deps.db
      const task = await resolveByIdPrefix<{ id: string }>(db, 'tasks', req.params.id, 'Task', 'id')
      if (isResolveFailure(task)) {
        res.status(task.status).json({ ok: false, error: task.error })
        return
      }
      const taskId = task.row.id
      const before = await blockerIdsOf(db, taskId)
      const wasBlocked = await isTaskBlocked(db, taskId)

      if (clear) {
        await db.run(`DELETE FROM task_dependencies WHERE blocks_task_id = ?`, [taskId])
      } else {
        const resolved = await resolveBlockerRefs(db, taskId, body.remove, res)
        if ('handled' in resolved) return
        await db.batchTxn(
          resolved.ids.map((bid) => ({
            type: 'run' as const,
            sql: `DELETE FROM task_dependencies WHERE task_id = ? AND blocks_task_id = ?`,
            params: [bid, taskId]
          }))
        )
      }

      // Its last block gone: it asks for you again (`block-attention.ts`).
      await settleBlockAttention(db, taskId, wasBlocked)
      // The blocked task's row and every blocker it had.
      deps.notifyRenderer({ taskIds: [...new Set([taskId, ...before])], kinds: ['row'] })
      const blockers = await db.all(BLOCKERS_SQL, [taskId])
      res.json({ ok: true, data: blockers })
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}

/** The tasks blocking `taskId` now. */
async function blockerIdsOf(db: SlayzoneDb, taskId: string): Promise<string[]> {
  const rows = await db.all<{ task_id: string }>(
    'SELECT task_id FROM task_dependencies WHERE blocks_task_id = ?',
    [taskId]
  )
  return rows.map((r) => r.task_id)
}
