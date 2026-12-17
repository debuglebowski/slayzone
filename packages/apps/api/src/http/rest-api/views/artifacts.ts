import type { Express, Request, Response } from 'express'
import {
  AmbiguousViewError,
  ensureViewArtifactOwner,
  findViewArtifactOwner,
  getArtifactStorage,
  listViewsOf,
  resolveViewRef,
  ViewBeingDeletedError,
  type ViewSummary
} from '@slayzone/task-artifacts/server'
import type { RestApiDeps } from '../types'
import { isResolveFailure, queryString, resolveByIdPrefix } from '../resolve'
import { restPrincipalOf } from '../principal'
import { getArtifactsDataRoot } from '../artifacts/shared'
import { createOwnedArtifactFromStream } from '../artifacts/content'
import { respondFrameTooLarge } from '../computer-frame-limit'

/**
 * Views and their artifacts for the CLI (`slay views …`, docs/plans/spaces-and-views.md,
 * phase 2): views own artifacts like tasks do, and an agent (an orchestrator writing a
 * daily brief) manages them.
 *
 * - GET  /api/views                              the caller's views
 * - GET  /api/views/:view/artifacts              a view's folders + artifacts
 * - POST /api/views/:view/artifacts?title=[&folderId=&renderMode=]   create (raw body)
 * - POST /api/views/:view/artifact-folders       { name, parentId? }
 *
 * A view is the CALLER's: `:view` is looked up among their own views only (their
 * `viewState`; the hub's one operator's on a hub without login), by id, name or a
 * unique prefix of either. Everything else about a view's artifacts goes through the
 * artifact-id routes (`/api/artifacts/:id/…`): a view's artifact is an artifact.
 */

/** The caller's user: theirs on a hub with login, null (the hub's operator) without. */
const callerOf = (req: Request): string | null => restPrincipalOf(req)?.userId ?? null

/** The caller's view `ref`, or null after answering 404 / 400 (also artifact search). */
export async function callerView(
  deps: RestApiDeps,
  req: Request,
  res: Response,
  ref: string
): Promise<ViewSummary | null> {
  const views = await listViewsOf(deps.db, callerOf(req))
  try {
    const view = resolveViewRef(views, ref)
    if (view) return view
    res.status(404).json({ ok: false, error: `View not found: ${ref}` })
  } catch (err) {
    if (!(err instanceof AmbiguousViewError)) throw err
    res.status(400).json({ ok: false, error: err.message })
  }
  return null
}

/** The view's owner id, made on first use; null after answering 409 (being deleted). */
async function ownerFor(
  deps: RestApiDeps,
  req: Request,
  res: Response,
  view: ViewSummary
): Promise<string | null> {
  try {
    return await ensureViewArtifactOwner(deps.db, callerOf(req), view.id)
  } catch (err) {
    if (!(err instanceof ViewBeingDeletedError)) throw err
    res.status(409).json({ ok: false, error: err.message })
    return null
  }
}

const viewOf = (v: ViewSummary) => ({ id: v.id, name: v.name })

export function registerViewRoutes(app: Express, deps: RestApiDeps): void {
  app.get('/api/views', async (req, res) => {
    try {
      const views = await listViewsOf(deps.db, callerOf(req))
      res.json({
        ok: true,
        data: views.map((v) => ({
          id: v.id,
          name: v.name,
          icon: v.icon,
          projectIds: v.projectIds,
          // Its one project, or null (all, or several): what CLIs before multi-project read.
          scope: v.projectIds.length === 1 ? v.projectIds[0] : null,
          artifactCount: v.artifactCount
        }))
      })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  // Same rows and order as `GET /api/tasks/:id/artifacts` (the store's lists).
  app.get('/api/views/:view/artifacts', async (req, res) => {
    try {
      const view = await callerView(deps, req, res, req.params.view)
      if (!view) return
      const owner = await findViewArtifactOwner(deps.db, callerOf(req), view.id)
      const storage = getArtifactStorage(getArtifactsDataRoot())
      res.json({
        ok: true,
        data: {
          view: viewOf(view),
          folders: owner ? await storage.listFoldersByTask(deps.db, owner.id) : [],
          artifacts: owner ? await storage.listArtifactsByTask(deps.db, owner.id) : []
        }
      })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  // The body IS the bytes (binary-safe), as `POST /api/artifacts` with a raw body.
  app.post('/api/views/:view/artifacts', async (req, res) => {
    const title = queryString(req.query.title)
    if (!title || !title.trim()) {
      req.resume()
      res.status(400).json({ ok: false, error: 'title required' })
      return
    }
    try {
      const view = await callerView(deps, req, res, req.params.view)
      const ownerId = view ? await ownerFor(deps, req, res, view) : null
      if (!view || !ownerId) {
        req.resume()
        return
      }
      await createOwnedArtifactFromStream(req, res, deps, {
        ownerId,
        title,
        folderOf: { ownerId, label: `view ${view.name}` }
      })
    } catch (err) {
      req.resume()
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.post('/api/views/:view/artifact-folders', async (req, res) => {
    const body = (req.body ?? {}) as { name?: unknown; parentId?: unknown }
    if (typeof body.name !== 'string' || !body.name.trim()) {
      res.status(400).json({ ok: false, error: 'name required' })
      return
    }
    try {
      const view = await callerView(deps, req, res, req.params.view)
      if (!view) return
      const ownerId = await ownerFor(deps, req, res, view)
      if (!ownerId) return
      let parentId: string | null = null
      if (typeof body.parentId === 'string' && body.parentId && body.parentId !== 'root') {
        const parent = await resolveByIdPrefix<{ id: string; task_id: string }>(
          deps.db,
          'artifact_folders',
          body.parentId,
          'Folder',
          'id, task_id'
        )
        if (isResolveFailure(parent)) {
          res.status(parent.status).json({ ok: false, error: parent.error })
          return
        }
        if (parent.row.task_id !== ownerId) {
          res.status(400).json({ ok: false, error: `Folder is not in view ${view.name}` })
          return
        }
        parentId = parent.row.id
      }
      const folder = await getArtifactStorage(getArtifactsDataRoot()).createFolder(deps.db, {
        taskId: ownerId,
        name: body.name,
        parentId
      })
      if (!folder) {
        res.status(500).json({ ok: false, error: 'Failed to create folder' })
        return
      }
      deps.notifyRenderer({ taskIds: [ownerId], kinds: ['artifacts'] })
      res.json({ ok: true, data: folder })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}
