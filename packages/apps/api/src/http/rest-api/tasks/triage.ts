import type { Express } from 'express'
import { InvalidTaskUpdateError, triageTaskOp, TRIAGE_TASK_NOT_FOUND } from '@slayzone/task/server'
import { TriageInputSchema } from '@slayzone/task-contracts'
import type { RestApiDeps } from '../types'
import { NOOP_TASK_BUS } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'
import { respondFrameTooLarge } from '../computer-frame-limit'

/**
 * POST /api/tasks/:id/triage — one triage action (CLI `slay tasks triage`):
 * `{ action: 'accept' }`, `{ action: 'decline', reason? }`,
 * `{ action: 'duplicate', duplicateOf }`, `{ action: 'snooze', until }`.
 *
 * `:id` and `duplicateOf` are full ids OR unique id prefixes (shared
 * `resolveByIdPrefix`, the CLI's semantics). The hub decides where each action puts
 * the task (`triageTaskOp`: the project's default / canceled column), so the CLI never
 * reads a project's columns. 400: not in triage, a bad action, a snooze in the past;
 * 404: no such task (or original).
 */
export function registerTriageTaskRoute(app: Express, deps: RestApiDeps): void {
  app.post('/api/tasks/:id/triage', async (req, res) => {
    const body = { ...((req.body ?? {}) as Record<string, unknown>) }
    try {
      const resolved = await resolveByIdPrefix<{ id: string }>(
        deps.db,
        'tasks',
        req.params.id,
        'Task',
        'id',
        { where: 'deleted_at IS NULL' }
      )
      if (isResolveFailure(resolved)) {
        res.status(resolved.status).json({ ok: false, error: resolved.error })
        return
      }
      if (typeof body.duplicateOf === 'string') {
        const original = await resolveByIdPrefix<{ id: string }>(
          deps.db,
          'tasks',
          body.duplicateOf,
          'Task',
          'id',
          { where: 'deleted_at IS NULL' }
        )
        if (isResolveFailure(original)) {
          res.status(original.status).json({ ok: false, error: original.error })
          return
        }
        body.duplicateOfId = original.row.id
      }
      delete body.duplicateOf
      const parsed = TriageInputSchema.safeParse({ ...body, id: resolved.row.id })
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: parsed.error.issues[0]?.message ?? 'Bad request' })
        return
      }
      const task = await triageTaskOp(deps.db, parsed.data, {
        ipcMain: deps.taskBus ?? NOOP_TASK_BUS,
        onMutation: deps.notifyRenderer
      })
      res.json({ ok: true, data: task })
    } catch (err) {
      if (err instanceof InvalidTaskUpdateError) {
        res.status(400).json({ ok: false, error: err.message })
        return
      }
      if ((err as { code?: string })?.code === TRIAGE_TASK_NOT_FOUND) {
        res.status(404).json({ ok: false, error: (err as Error).message })
        return
      }
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}
