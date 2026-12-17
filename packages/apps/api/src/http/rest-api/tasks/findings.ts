import type { Express, Response } from 'express'
import type { TaskFinding } from '@slayzone/task-contracts'
import {
  FindingError,
  listFindings,
  moveFindingToWorktree,
  setFindingsState
} from '@slayzone/task/server'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'

/**
 * Task findings — `slay tasks findings` (cli/src/commands/tasks/findings.ts): what the
 * task's agents did outside SlayZone (`@slayzone/task-contracts` findings.ts). Nested
 * under the task so the hub's CLI relay lets computer-run agents through. A finding id
 * may be a unique prefix of one of the task's findings.
 *
 * - GET  /api/tasks/:id/findings[?all=1] → `TaskFinding[]` (pending only unless `all`)
 * - POST /api/tasks/:id/findings/dismiss  `{ ids }` → `{ ids }`: never suggested again
 * - POST /api/tasks/:id/findings/resolve  `{ ids }` → `{ ids }`: handled
 * - POST /api/tasks/:id/findings/:findingId/move  `{ files? }` → `{ worktreePath,
 *   carryUndone }`: a branch switch's Move to task worktree (`files`: the uncommitted
 *   files that go along)
 *
 * Linking a PR, an issue or a worktree is the task's own update (`slay tasks update
 * --pr / --issue / --worktree-path`), which resolves the finding by itself.
 */

function fail(res: Response, err: unknown): void {
  if (err instanceof FindingError) {
    res.status(err.status).json({ ok: false, error: err.message })
    return
  }
  // A git step's own message (a move refused by git) is the caller's to read.
  res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
}

/** The full ids of `refs` (ids or unique prefixes) among the task's findings. */
function resolveFindingIds(findings: readonly TaskFinding[], refs: readonly string[]): string[] {
  return refs.map((ref) => {
    const exact = findings.find((f) => f.id === ref)
    if (exact) return exact.id
    const matches = findings.filter((f) => f.id.startsWith(ref))
    if (matches.length === 1) return matches[0].id
    throw new FindingError(
      matches.length ? 400 : 404,
      matches.length ? `Finding id ${ref} is ambiguous` : `No finding ${ref} on this task`
    )
  })
}

const stringList = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length > 0 && v.length <= 100 && v.every((x) => typeof x === 'string')
    ? (v as string[])
    : null

export function registerTaskFindingRoutes(app: Express, deps: RestApiDeps): void {
  const taskOf = async (res: Response, idParam: string): Promise<string | null> => {
    const task = await resolveByIdPrefix<{ id: string }>(deps.db, 'tasks', idParam, 'Task', 'id')
    if (isResolveFailure(task)) {
      res.status(task.status).json({ ok: false, error: task.error })
      return null
    }
    return task.row.id
  }

  app.get('/api/tasks/:id/findings', async (req, res) => {
    try {
      const taskId = await taskOf(res, req.params.id)
      if (!taskId) return
      const all = req.query.all === '1' || req.query.all === 'true'
      res.json({ ok: true, data: await listFindings(deps.db, taskId, { pendingOnly: !all }) })
    } catch (err) {
      fail(res, err)
    }
  })

  for (const [verb, state] of [
    ['dismiss', 'dismissed'],
    ['resolve', 'resolved']
  ] as const) {
    app.post(`/api/tasks/:id/findings/${verb}`, async (req, res) => {
      const refs = stringList((req.body ?? {}).ids)
      if (!refs) {
        res.status(400).json({ ok: false, error: 'ids must be a list of finding ids' })
        return
      }
      try {
        const taskId = await taskOf(res, req.params.id)
        if (!taskId) return
        const ids = resolveFindingIds(await listFindings(deps.db, taskId), refs)
        await setFindingsState(deps.db, taskId, ids, state)
        deps.notifyRenderer({ taskIds: [taskId], kinds: ['findings'] })
        res.json({ ok: true, data: { ids } })
      } catch (err) {
        fail(res, err)
      }
    })
  }

  app.post('/api/tasks/:id/findings/:findingId/move', async (req, res) => {
    const body = (req.body ?? {}) as { files?: unknown }
    const files =
      body.files === undefined
        ? []
        : Array.isArray(body.files) &&
            body.files.length <= 5000 &&
            body.files.every((f) => typeof f === 'string')
          ? (body.files as string[])
          : null
    if (!files) {
      res.status(400).json({ ok: false, error: 'files must be a list of paths' })
      return
    }
    try {
      const taskId = await taskOf(res, req.params.id)
      if (!taskId) return
      const [id] = resolveFindingIds(await listFindings(deps.db, taskId), [req.params.findingId])
      res.json({ ok: true, data: await moveFindingToWorktree(deps.db, taskId, id, files) })
    } catch (err) {
      fail(res, err)
    }
  })
}
