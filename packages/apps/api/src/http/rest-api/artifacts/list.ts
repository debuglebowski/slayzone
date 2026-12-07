import { getArtifactStorage, listTaskArtifactLinks } from '@slayzone/task-artifacts/server'
import { getArtifactsDataRoot } from './shared'
import type { Express } from 'express'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'
import { respondFrameTooLarge } from '../computer-frame-limit'

/**
 * GET /api/tasks/:id/artifacts — list a task's artifacts + folders.
 * Mirrors `slay tasks artifacts list` (cli/src/commands/tasks/artifacts.ts):
 * task addressed by id prefix; both lists ordered by "order", created_at.
 * Response `{ folders, artifacts, linked }` matches the CLI's `--json` shape; `linked`
 * is other tasks' entries shown in this one (`artifacts.linksByTask`), cut by the owner
 * gate to the entries the caller may access.
 */
export function registerArtifactsListRoute(app: Express, deps: RestApiDeps): void {
  app.get('/api/tasks/:id/artifacts', async (req, res) => {
    try {
      const db = deps.db
      const task = await resolveByIdPrefix<{ id: string }>(db, 'tasks', req.params.id, 'Task', 'id')
      if (isResolveFailure(task)) {
        res.status(task.status).json({ ok: false, error: task.error })
        return
      }
      const artifacts = await db.all<Record<string, unknown> & { id: string }>(
        `SELECT * FROM task_artifacts WHERE task_id = ? ORDER BY "order" ASC, created_at ASC`,
        [task.row.id]
      )
      const folders = await db.all<Record<string, unknown> & { id: string }>(
        `SELECT * FROM artifact_folders WHERE task_id = ? ORDER BY "order" ASC, created_at ASC`,
        [task.row.id]
      )
      const storage = getArtifactStorage(getArtifactsDataRoot())
      const currentArtifacts = await storage.listArtifactsByTask(db, task.row.id),
        currentFolders = await storage.listFoldersByTask(db, task.row.id)
      res.json({
        ok: true,
        data: {
          folders: currentFolders.map((f) => ({
            ...folders.find((r) => r.id === f.id),
            ...f
          })),
          artifacts: currentArtifacts.map((a) => ({
            ...artifacts.find((r) => r.id === a.id),
            ...a
          })),
          linked: await listTaskArtifactLinks(db, storage, task.row.id)
        }
      })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}
