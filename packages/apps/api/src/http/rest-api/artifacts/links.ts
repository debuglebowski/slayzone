import type { Express, Response } from 'express'
import type { SlayzoneDb } from '@slayzone/platform'
import {
  ArtifactLinkRefusedError,
  linkArtifactEntries,
  listArtifactLinkRows,
  unlinkArtifactEntries
} from '@slayzone/task-artifacts/server'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'
import { respondFrameTooLarge } from '../computer-frame-limit'

/**
 * Artifact links (task-artifacts `links.ts`): another task's entries shown in a task's
 * artifacts. Mirrors `slay tasks artifacts link` / `unlink`.
 *
 * - POST /api/artifacts/link    { taskId, entryIds }  each id prefix: an artifact, else a folder
 * - POST /api/artifacts/unlink  { taskId, entryIds }  each id prefix: a link of the task, or
 *                                                      the artifact / folder it shows
 *
 * The task's list (`GET /api/tasks/:id/artifacts`) carries its links as `linked`.
 */

const strings = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x)
    ? (v as string[])
    : null

/** The task named by prefix; null after answering its failure. */
async function resolveTask(
  db: SlayzoneDb,
  prefix: string,
  res: Response
): Promise<{ id: string; title: string } | null> {
  const task = await resolveByIdPrefix<{ id: string; title: string }>(
    db,
    'tasks',
    prefix,
    'Task',
    'id, title'
  )
  if (isResolveFailure(task)) {
    res.status(task.status).json({ ok: false, error: task.error })
    return null
  }
  return task.row
}

export function registerArtifactLinkRoutes(app: Express, deps: RestApiDeps): void {
  app.post('/api/artifacts/link', async (req, res) => {
    const body = (req.body ?? {}) as { taskId?: unknown; entryIds?: unknown }
    const prefixes = strings(body.entryIds)
    if (typeof body.taskId !== 'string' || !body.taskId || !prefixes) {
      res.status(400).json({ ok: false, error: 'taskId and entryIds required' })
      return
    }
    try {
      const db = deps.db
      const task = await resolveTask(db, body.taskId, res)
      if (!task) return
      const artifactIds: string[] = [],
        folderIds: string[] = []
      for (const prefix of prefixes) {
        const a = await resolveByIdPrefix<{ id: string }>(
          db,
          'task_artifacts',
          prefix,
          'Artifact',
          'id',
          { ambiguousLabel: 'artifact id' }
        )
        if (!isResolveFailure(a)) {
          artifactIds.push(a.row.id)
          continue
        }
        if (a.status !== 404) {
          res.status(a.status).json({ ok: false, error: a.error })
          return
        }
        const f = await resolveByIdPrefix<{ id: string }>(
          db,
          'artifact_folders',
          prefix,
          'Artifact or folder',
          'id'
        )
        if (isResolveFailure(f)) {
          res.status(f.status).json({ ok: false, error: f.error })
          return
        }
        folderIds.push(f.row.id)
      }
      const result = await linkArtifactEntries(db, task.id, { artifactIds, folderIds })
      if (result.linked > 0) deps.notifyRenderer({ taskIds: [task.id], kinds: ['artifacts'] })
      res.json({ ok: true, data: { ...result, taskId: task.id, taskTitle: task.title } })
    } catch (err) {
      if (err instanceof ArtifactLinkRefusedError) {
        res.status(400).json({ ok: false, error: err.message })
        return
      }
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.post('/api/artifacts/unlink', async (req, res) => {
    const body = (req.body ?? {}) as { taskId?: unknown; entryIds?: unknown }
    const prefixes = strings(body.entryIds)
    if (typeof body.taskId !== 'string' || !body.taskId || !prefixes) {
      res.status(400).json({ ok: false, error: 'taskId and entryIds required' })
      return
    }
    try {
      const db = deps.db
      const task = await resolveTask(db, body.taskId, res)
      if (!task) return
      // Among the task's own links only (the task is the caller's: checked by the gate).
      const links = await listArtifactLinkRows(db, task.id)
      const linkIds: string[] = []
      for (const prefix of prefixes) {
        const matches = links.filter((l) =>
          [l.id, l.artifact_id, l.folder_id].some((id) => id?.startsWith(prefix))
        )
        if (matches.length === 0) {
          res.status(404).json({ ok: false, error: `No link in this task matches: ${prefix}` })
          return
        }
        if (matches.length > 1) {
          res.status(400).json({
            ok: false,
            error: `Ambiguous link "${prefix}". Matches: ${matches.map((l) => (l.artifact_id ?? l.folder_id)!.slice(0, 8)).join(', ')}`
          })
          return
        }
        linkIds.push(matches[0].id)
      }
      const result = await unlinkArtifactEntries(db, task.id, { linkIds })
      if (result.unlinked > 0) deps.notifyRenderer({ taskIds: [task.id], kinds: ['artifacts'] })
      res.json({ ok: true, data: { ...result, taskId: task.id, taskTitle: task.title } })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}
