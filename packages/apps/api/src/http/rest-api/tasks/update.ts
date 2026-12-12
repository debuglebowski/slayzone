import type { Express } from 'express'
import { TRPCError } from '@trpc/server'
import { updateTaskInputSchema, type Task, type UpdateTaskInput } from '@slayzone/task-contracts'
import {
  getTaskOp,
  InvalidTaskUpdateError,
  switchMainAgentMode,
  TaskFoldersUnavailableError,
  ProjectNotFoundError,
  updateOrCompleteTaskOp,
  updateTaskOp
} from '@slayzone/task/server'
import { isTerminalStatus, parseColumnsConfig, resolveStatusId } from '@slayzone/projects-contracts'
import type { RestApiDeps } from '../types'
import { NOOP_TASK_BUS } from '../types'
import { isResolveFailure, resolveByIdPrefix, resolveProjectRef } from '../resolve'
import { resolveAgentIdAlias } from '../../agent-id-alias'
import { respondComputerRefusal } from '../computer-refusal'
import { completionDeps, refuseCompletionWhileMidReply } from './_agent-guard'
import { respondFrameTooLarge } from '../computer-frame-limit'
import { applyAssigneeRef } from './assignee-ref'
import { applyTaskSizeEstimateRef } from './estimate-ref'

/**
 * PATCH /api/tasks/:id — update a task (CLI `slay tasks update`, plus the
 * narrower `slay tasks done` / `slay tasks progress` writers).
 *
 * Everything the CLI used to read the hub's SQLite file for now happens here, so
 * the CLI works against a hub on another machine:
 *
 * - `:id` is a full id OR a unique id prefix (shared `resolveByIdPrefix`). This
 *   replaces the old Zod `uuid()` guard on the raw param — a non-uuid `:id` is
 *   just a prefix that matches nothing (404), which is what the CLI reported.
 * - `status` accepts a column id, label, or slug and is resolved against THIS
 *   task's project columns; an unresolvable one is a 400 rather than the silent
 *   coercion-to-default `updateTask` would otherwise apply.
 * - `parentId` accepts an id prefix too, and reports failures as `Parent task
 *   not found` / `Ambiguous parent id prefix` so the operator can tell which
 *   argument was at fault. `null` still detaches (never read as a prefix).
 * - `appendDescription` appends to the STORED description (read here, inside the
 *   request, instead of the CLI pre-reading it) — the CLI's
 *   `--append-description`. Mutually exclusive with `description`.
 *
 * - `agentId` (`slay tasks update --agent`) is an agent SWITCH, not a field
 *   write: `switchMainAgentMode` stops the live main agent and clears every
 *   conversation id, exactly as the desktop's agent picker (`task.switchMode`).
 *   Unknown/disabled agent = 400. Runs after the other fields validate.
 *   `terminalMode` is accepted as its deprecated old name (`resolveAgentIdAlias`).
 *
 * - A `status` in a terminal category (completed/canceled) stops every agent of
 *   the task, so it is refused with 409 while one is mid-reply unless `force`
 *   (CLI `--force`) — the same guard as `POST /api/tasks/:id/done`.
 *
 * `appendDescription` is resolved to a concrete `description` before the domain
 * schema parses, so the strict `updateTaskInputSchema` stays free of
 * CLI-shaped fields.
 */
export function registerUpdateTaskRoute(app: Express, deps: RestApiDeps): void {
  app.patch('/api/tasks/:id', async (req, res) => {
    const body = { ...((req.body ?? {}) as Record<string, unknown>) }
    const force = body.force === true
    delete body.force

    const alias = resolveAgentIdAlias(body)
    if (!alias.ok) {
      res.status(400).json({ ok: false, error: alias.error })
      return
    }

    // CLI parity: the two description writers contradict each other.
    if (body.description !== undefined && body.appendDescription !== undefined) {
      res
        .status(400)
        .json({ ok: false, error: 'Cannot use both --description and --append-description.' })
      return
    }

    try {
      const resolved = await resolveByIdPrefix<{
        id: string
        project_id: string
        description: string | null
      }>(deps.db, 'tasks', req.params.id, 'Task', 'id, project_id, description')
      if (isResolveFailure(resolved)) {
        res.status(resolved.status).json({ ok: false, error: resolved.error })
        return
      }
      const task = resolved.row
      body.id = task.id
      const assigneeFailure = await applyAssigneeRef(body)
      if (assigneeFailure) {
        res.status(assigneeFailure.status).json({ ok: false, error: assigneeFailure.error })
        return
      }
      if (typeof body.project === 'string') {
        const project = await resolveProjectRef(deps.db, body.project)
        if (isResolveFailure(project)) {
          res.status(project.status).json({ ok: false, error: project.error })
          return
        }
        body.projectId = project.row.id
        delete body.project
      }

      if (typeof body.status === 'string') {
        // With a project change the status belongs to the project the task moves to.
        const statusProjectId =
          typeof body.projectId === 'string' ? body.projectId : task.project_id
        const row = await deps.db.get<{ columns_config: string | null }>(
          `SELECT columns_config FROM projects WHERE id = ? LIMIT 1`,
          [statusProjectId]
        )
        const columns = parseColumnsConfig(row?.columns_config)
        const statusId = resolveStatusId(body.status, columns)
        if (!statusId) {
          res.status(400).json({
            ok: false,
            error: `Unknown status "${body.status}" for this task's project.`
          })
          return
        }
        if (
          isTerminalStatus(statusId, columns) &&
          (await refuseCompletionWhileMidReply(deps, res, task.id, force))
        ) {
          return
        }
        body.status = statusId
      }

      // With a project change the estimate is on the scale of the project it moves to.
      const estimateFailure = await applyTaskSizeEstimateRef(
        deps.db,
        body,
        typeof body.projectId === 'string' ? body.projectId : task.project_id
      )
      if (estimateFailure) {
        res.status(estimateFailure.status).json({ ok: false, error: estimateFailure.error })
        return
      }

      // A string parent is an id prefix; null detaches and must pass through.
      if (typeof body.parentId === 'string') {
        const parent = await resolveByIdPrefix<{ id: string }>(
          deps.db,
          'tasks',
          body.parentId,
          'Parent task',
          'id',
          { ambiguousLabel: 'parent id prefix' }
        )
        if (isResolveFailure(parent)) {
          res.status(parent.status).json({ ok: false, error: parent.error })
          return
        }
        body.parentId = parent.row.id
      }

      if (typeof body.appendDescription === 'string') {
        body.description = (task.description ?? '') + '\n' + body.appendDescription
        delete body.appendDescription
      }

      const mode = body.agentId
      delete body.agentId
      if (mode !== undefined && typeof mode !== 'string') {
        res.status(400).json({ ok: false, error: 'agentId must be a string' })
        return
      }

      const parsed = updateTaskInputSchema.safeParse(body)
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: parsed.error.message })
        return
      }

      const opDeps = { ipcMain: deps.taskBus ?? NOOP_TASK_BUS, onMutation: deps.notifyRenderer }
      const update = (input: UpdateTaskInput): Promise<Task | null> =>
        updateTaskOp(deps.db, input, opDeps)

      let updated: Task | null = null
      if (mode !== undefined) {
        try {
          updated = await switchMainAgentMode(
            deps.db,
            { taskId: task.id, mode },
            { getTask: (id) => getTaskOp(deps.db, id), update }
          )
        } catch (err) {
          if (respondFrameTooLarge(res, err)) return
          if (
            err instanceof TRPCError &&
            (err.code === 'BAD_REQUEST' || err.code === 'NOT_FOUND')
          ) {
            res
              .status(err.code === 'BAD_REQUEST' ? 400 : 404)
              .json({ ok: false, error: err.message })
            return
          }
          throw err
        }
      }
      // Fields besides the id (and the agent, already applied).
      if (Object.keys(parsed.data).length > 1) {
        // Into a completed column: the "mark done" path (tab closed too). Already
        // guarded above (every terminal status), so forced here.
        updated = await updateOrCompleteTaskOp(
          deps.db,
          parsed.data as UpdateTaskInput,
          { ...opDeps, ...completionDeps(deps) },
          { force: true }
        )
      }
      if (!updated) {
        res.status(404).json({ ok: false, error: `Task not found: ${req.params.id}` })
        return
      }
      res.json({ ok: true, data: updated })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      // The computer refused the folder by its own policy (B3): 409, its message.
      if (respondComputerRefusal(res, err)) return
      // A path no connected computer can take now (§9 7e): the caller can fix it.
      // A projectId this hub has no project for, or an update breaking a task
      // invariant (e.g. a relative path): the caller's mistake.
      const status =
        err instanceof TaskFoldersUnavailableError
          ? 409
          : err instanceof ProjectNotFoundError || err instanceof InvalidTaskUpdateError
            ? 400
            : 500
      res
        .status(status)
        .json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}
