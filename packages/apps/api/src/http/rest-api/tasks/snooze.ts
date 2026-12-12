import type { Express } from 'express'
import { z } from 'zod'
import { InvalidTaskUpdateError, snoozeTasksOp } from '@slayzone/task/server'
import type { RestApiDeps } from '../types'
import { NOOP_TASK_BUS } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'
import { respondFrameTooLarge } from '../computer-frame-limit'

/**
 * POST   /api/tasks/:id/snooze — snooze a task until a time (CLI `slay tasks snooze`):
 *   `{ until }`, an ISO time. Waiting on other tasks is blocking, not snoozing
 *   (`/api/tasks/:id/blockers`): a body with `wait` (an older CLI's) is refused, saying so.
 * DELETE /api/tasks/:id/snooze — unsnooze: the task wakes now.
 *
 * Both answer `{ ok, data: task }`. 400: no time, a time in the past, a `wait`; 404: no
 * such task.
 */
const bodySchema = z.object({ until: z.string().optional(), wait: z.unknown().optional() })

export function registerSnoozeTaskRoutes(app: Express, deps: RestApiDeps): void {
  const resolveTask = (prefix: string) =>
    resolveByIdPrefix<{ id: string }>(deps.db, 'tasks', prefix, 'Task', 'id', {
      where: 'deleted_at IS NULL'
    })

  async function respond(
    res: Parameters<Parameters<Express['post']>[1]>[1],
    run: () => Promise<unknown>
  ): Promise<void> {
    try {
      res.json({ ok: true, data: await run() })
    } catch (err) {
      if (err instanceof InvalidTaskUpdateError) {
        res.status(400).json({ ok: false, error: err.message })
        return
      }
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  const opDeps = () => ({ ipcMain: deps.taskBus ?? NOOP_TASK_BUS, onMutation: deps.notifyRenderer })

  app.post('/api/tasks/:id/snooze', async (req, res) => {
    const parsed = bodySchema.safeParse(req.body ?? {})
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.issues[0]?.message ?? 'Bad request' })
      return
    }
    const { until, wait } = parsed.data
    if (wait !== undefined) {
      res.status(400).json({
        ok: false,
        error:
          'Snooze waits only for a time. To wait on other tasks, block on them: `slay tasks blockers <id> --add <task> [--until <state>] [--any]` (POST /api/tasks/:id/blockers).'
      })
      return
    }
    if (!until) {
      res.status(400).json({ ok: false, error: 'Snooze until when? Give a time.' })
      return
    }
    const at = Date.parse(until)
    if (Number.isNaN(at) || at <= Date.now()) {
      res.status(400).json({ ok: false, error: `Not a time ahead: "${until}".` })
      return
    }
    const target = await resolveTask(req.params.id)
    if (isResolveFailure(target)) {
      res.status(target.status).json({ ok: false, error: target.error })
      return
    }
    // The one Snooze path (`snoozeTasksOp`).
    await respond(res, async () => {
      const [task] = await snoozeTasksOp(
        deps.db,
        { ids: [target.row.id], until: new Date(at).toISOString() },
        opDeps()
      )
      return task
    })
  })

  app.delete('/api/tasks/:id/snooze', async (req, res) => {
    const target = await resolveTask(req.params.id)
    if (isResolveFailure(target)) {
      res.status(target.status).json({ ok: false, error: target.error })
      return
    }
    await respond(res, async () => {
      const [task] = await snoozeTasksOp(deps.db, { ids: [target.row.id], until: null }, opDeps())
      return task
    })
  })
}
