import type { Express } from 'express'
import { completeTasksOp, CompletionRefusedError } from '@slayzone/task/server'
import { LinkedActionRefusedError, type CompletionLinkedInput } from '@slayzone/task-contracts'
import type { RestApiDeps } from '../types'
import { NOOP_TASK_BUS } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'
import { completionDeps } from './_agent-guard'
import { respondFrameTooLarge } from '../computer-frame-limit'

/**
 * POST /api/tasks/:id/done — mark a task done (CLI `slay tasks done [--no-close]`), via
 * `completeTasksOp`, the one path every "mark done" takes.
 *
 * WHY THIS IS A SEPARATE ROUTE FROM `PATCH /api/tasks/:id { status }`
 *
 * They express different things. PATCH's `status` is a NAME the caller chose,
 * resolved as an alias against the project's columns (`resolveStatusId`: id →
 * label → slug). Done is an INTENT with no name: "whichever column this project
 * treats as completed". The hub answers it with `getDoneStatus`, which reads the
 * column CATEGORY (`completed`) rather than matching text.
 *
 * The two are not interchangeable. A project whose completed column is `closed`
 * has no column named/labelled/slugged "done", so `resolveStatusId('done', …)`
 * returns null and PATCH would 400 — while the done intent still has an
 * unambiguous answer (`closed`). Having the CLI send a concrete status would put
 * the category lookup back in the CLI, which is precisely the misplaced logic
 * this route removes: it used to `openDb()` the hub's SQLite file to read
 * `projects.columns_config`, so `slay tasks done` could not work against a hub on
 * another machine.
 *
 * `:id` is a full id OR a unique id prefix (shared `resolveByIdPrefix`, same
 * 404/400 messages as the CLI reported).
 *
 * The task's UI tab closes, as every "mark done" closes it; `{ close: false }` (CLI
 * `--no-close`) keeps it. The close goes over the injected menu bus — the same channel
 * `POST /api/close-task/:id` uses — with the resolved FULL id, the only one that names
 * the right tab. The response reports whether a
 * close was actually dispatched (`closed`), so a host with no UI to close (the
 * standalone hub: no `menu`, no `legacyBroadcast`) is reported honestly instead of
 * silently claiming success.
 *
 * `linked` (CLI `--remove-worktree` / `--keep-worktree`, `--close-pr` / `--merge-pr` /
 * `--keep-pr`, `--discard-changes`): what to do with the task's worktree and PR
 * (complete-links.ts). Unset choices take the user's saved default under its safety
 * rules. A choice that cannot be carried out (a dirty worktree without
 * `discardChanges`, merging a draft) is 409 `linked_refused`, nothing written; a PR gh
 * fails to close/merge is 409 `linked_pr_failed`, nothing written.
 *
 * `{ force: true }` (CLI `--force`) skips the mid-reply guard: without it a task
 * with an agent mid-reply — the caller's own included — is refused with 409
 * (`CompletionRefusedError`), since completion stops every agent.
 */
export function registerDoneTaskRoute(app: Express, deps: RestApiDeps): void {
  app.post('/api/tasks/:id/done', async (req, res) => {
    const body = (req.body ?? {}) as { close?: unknown; force?: unknown; linked?: unknown }
    const linked = parseLinked(body.linked)
    if (linked instanceof Error) {
      res.status(400).json({ ok: false, error: linked.message })
      return
    }
    try {
      const resolved = await resolveByIdPrefix<{ id: string; title: string; project_id: string }>(
        deps.db,
        'tasks',
        req.params.id,
        'Task',
        'id, title, project_id'
      )
      if (isResolveFailure(resolved)) {
        res.status(resolved.status).json({ ok: false, error: resolved.error })
        return
      }
      const task = resolved.row
      let result: Awaited<ReturnType<typeof completeTasksOp>>
      try {
        // The one "mark done" path (`completeTasksOp`): the project's done status, the
        // mid-reply guard, agents stopped, the tab closed (unless `close: false`).
        result = await completeTasksOp(
          deps.db,
          { ids: [task.id], force: body.force === true, close: body.close !== false, linked },
          {
            ...completionDeps(deps),
            completionLinks: deps.completionLinks,
            ipcMain: deps.taskBus ?? NOOP_TASK_BUS,
            onMutation: deps.notifyRenderer
          }
        )
      } catch (err) {
        if (respondFrameTooLarge(res, err)) return
        if (err instanceof CompletionRefusedError) {
          res.status(409).json({
            ok: false,
            code: 'agent_mid_reply',
            error: `${err.message} Re-run with --force to complete anyway.`
          })
          return
        }
        if (err instanceof LinkedActionRefusedError) {
          res.status(409).json({ ok: false, code: 'linked_refused', error: err.message })
          return
        }
        if (err instanceof Error && err.name === 'LinkedPrFailedError') {
          res.status(409).json({ ok: false, code: 'linked_pr_failed', error: err.message })
          return
        }
        throw err
      }
      const updated = result.tasks[0]
      res.json({
        ok: true,
        data: {
          id: task.id,
          title: updated.title,
          status: updated.status,
          closed: result.closed,
          linked: result.linked?.[0]
        }
      })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}

const WORKTREE = new Set(['remove', 'keep', 'default'])
const PR = new Set(['keep', 'close', 'merge', 'default'])
const STRATEGY = new Set(['squash', 'merge', 'rebase'])

/** The body's `linked`, checked; absent: undefined (Done as before). */
function parseLinked(raw: unknown): CompletionLinkedInput | undefined | Error {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object') return new Error('linked must be an object')
  const l = raw as Record<string, unknown>
  if (l.worktree !== undefined && !WORKTREE.has(l.worktree as string))
    return new Error('linked.worktree must be remove, keep or default')
  if (l.pr !== undefined && !PR.has(l.pr as string))
    return new Error('linked.pr must be keep, close, merge or default')
  if (l.mergeStrategy !== undefined && !STRATEGY.has(l.mergeStrategy as string))
    return new Error('linked.mergeStrategy must be squash, merge or rebase')
  return {
    worktree: l.worktree as CompletionLinkedInput['worktree'],
    pr: l.pr as CompletionLinkedInput['pr'],
    mergeStrategy: l.mergeStrategy as CompletionLinkedInput['mergeStrategy'],
    discardChanges: l.discardChanges === true
  }
}
