import type { Express } from 'express'
import { z } from 'zod'
import { InvalidTaskUpdateError, updateTaskOp } from '@slayzone/task/server'
import {
  resolveSnoozeWatchState,
  SNOOZE_WATCH_LIMIT,
  type SnoozeWakeOn
} from '@slayzone/task-contracts'
import { parseColumnsConfig } from '@slayzone/projects-contracts'
import type { RestApiDeps } from '../types'
import { NOOP_TASK_BUS } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'
import { respondFrameTooLarge } from '../computer-frame-limit'

/**
 * POST   /api/tasks/:id/snooze — snooze a task (CLI `slay tasks snooze`):
 *   `{ until?, wait?: [{ task, state }], match? }`. `until` is an ISO time; `wait` the
 *   tasks to wait for, each an id or unique id prefix with a state as typed
 *   (`resolveSnoozeWatchState`: stopped / needs-you / running, a column of that task's
 *   project, a category, or `agent:` / `status:` / `category:` …); `match` `all`
 *   (default) or `any`. With both, the task wakes at whichever comes first.
 * DELETE /api/tasks/:id/snooze — unsnooze: the task wakes now.
 *
 * Both answer `{ ok, data: task }`. 400: nothing to snooze until, a time in the past, a
 * state no kind reads, a condition already met; 404: no such task.
 */
const bodySchema = z.object({
  until: z.string().optional(),
  wait: z
    .array(z.object({ task: z.string().min(1), state: z.string().min(1) }))
    .max(SNOOZE_WATCH_LIMIT)
    .optional(),
  match: z.enum(['all', 'any']).optional()
})

type Failure = { status: number; error: string }

export function registerSnoozeTaskRoutes(app: Express, deps: RestApiDeps): void {
  const resolveTask = (prefix: string) =>
    resolveByIdPrefix<{ id: string; project_id: string }>(
      deps.db,
      'tasks',
      prefix,
      'Task',
      'id, project_id',
      { where: 'deleted_at IS NULL' }
    )

  /** The condition `wait` names, resolved; or why not. */
  async function wakeOnOf(
    wait: Array<{ task: string; state: string }>,
    match: 'all' | 'any'
  ): Promise<SnoozeWakeOn | Failure> {
    const watches: SnoozeWakeOn['watches'] = []
    for (const { task, state: typed } of wait) {
      const watched = await resolveTask(task)
      if (isResolveFailure(watched)) return { status: watched.status, error: watched.error }
      const project = await deps.db.get<{ columns_config: string | null }>(
        'SELECT columns_config FROM projects WHERE id = ?',
        [watched.row.project_id]
      )
      const state = resolveSnoozeWatchState(
        typed,
        parseColumnsConfig(project?.columns_config ?? null)
      )
      if (!state)
        return {
          status: 400,
          error: `Unknown state "${typed}" for task ${task}: use stopped, needs-you, running, a column of its project, or a category (completed, canceled, …).`
        }
      watches.push({ taskId: watched.row.id, state })
    }
    return { match, watches }
  }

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
    const { until, wait, match } = parsed.data
    if (!until && !wait?.length) {
      res.status(400).json({ ok: false, error: 'Snooze until a time, other tasks, or both.' })
      return
    }
    const at = until ? Date.parse(until) : null
    if (at !== null && (Number.isNaN(at) || at <= Date.now())) {
      res.status(400).json({ ok: false, error: `Not a time ahead: "${until}".` })
      return
    }
    const target = await resolveTask(req.params.id)
    if (isResolveFailure(target)) {
      res.status(target.status).json({ ok: false, error: target.error })
      return
    }
    const wakeOn = wait?.length ? await wakeOnOf(wait, match ?? 'all') : null
    if (wakeOn && 'error' in wakeOn) {
      res.status(wakeOn.status).json({ ok: false, error: wakeOn.error })
      return
    }
    await respond(res, () =>
      updateTaskOp(
        deps.db,
        {
          id: target.row.id,
          snoozedUntil: at === null ? null : new Date(at).toISOString(),
          snoozeWakeOn: wakeOn
        },
        opDeps()
      )
    )
  })

  app.delete('/api/tasks/:id/snooze', async (req, res) => {
    const target = await resolveTask(req.params.id)
    if (isResolveFailure(target)) {
      res.status(target.status).json({ ok: false, error: target.error })
      return
    }
    await respond(res, () =>
      updateTaskOp(deps.db, { id: target.row.id, snoozedUntil: null }, opDeps())
    )
  })
}
