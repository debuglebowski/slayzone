import type { Express, Response } from 'express'
import { getArtifactStorage } from '@slayzone/task-artifacts/server'
import type { RenderMode } from '@slayzone/task-contracts'
import type { SlayzoneDb } from '@slayzone/platform'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'
import { getArtifactsDataRoot, resolveArtifactFilePath } from './shared'
import { createArtifactFromStream } from './content'
import { respondFrameTooLarge } from '../computer-frame-limit'

/**
 * Artifact + folder metadata CRUD. Mirrors the metadata half of `slay tasks
 * artifacts` (cli/src/commands/tasks/artifacts.ts), reusing the shared artifact
 * store (@slayzone/task-artifacts/server) — the exact ops behind the app's own artifact
 * flows (worker `namedTxn`s that also place/version the file on disk):
 *
 * - GET    /api/artifacts/:id           single-artifact metadata by id prefix
 * - POST   /api/artifacts               { taskId, title, folderId?, renderMode?, content? }
 * - PATCH  /api/artifacts/:id           { title?, renderMode?, folderId? }  → echoes `folderName`
 * - DELETE /api/artifacts/:id
 * - POST   /api/artifact-folders        { taskId, name, parentId? }
 * - DELETE /api/artifact-folders/:id
 * - PATCH  /api/artifact-folders/:id    { parentId }   → move to another parent / "root", echoes `parentName`
 *
 * The two PATCH routes double as the CLI `mv` / `mvdir` moves: a `folderId` /
 * `parentId` is resolved as an id *prefix* to its full id (parity with the CLI's
 * resolveFolder — 404/400 on miss/ambiguous), `"root"` / `null` promotes to top
 * level, and the target's name is echoed (`folderName` / `parentName`, null for
 * "root") so the CLI can print `-> <name>` without a second round-trip.
 *
 * `POST /api/artifacts` carries TWO body encodings on one path. JSON (below)
 * takes an inline `content` STRING, which is fine for text but corrupts binary —
 * a JS string is utf-8, so a PNG's invalid sequences become U+FFFD. Any other
 * content type means "the body is the raw bytes" and is delegated to
 * `createArtifactFromStream` (artifacts/content.ts), which streams it to a temp
 * file. That is the path `slay tasks artifacts create` uses, so `--copy-from
 * <binary>` and piped binary stdin survive byte-exact.
 *
 * The version-history subcommands (write/append, versions:*) stay CLI-local:
 * they mutate blob-store history with no metadata-only mapping. `path` is served
 * by the `filePath` field on the GET above: the path is the HUB's, so only the hub
 * can compose it, and the CLI compares it against `/health`'s `root` to refuse
 * printing a path that belongs to another machine.
 */

function store() {
  return getArtifactStorage(getArtifactsDataRoot())
}

/** Resolve an artifact-folder id prefix; writes the failure response itself. */
async function resolveFolderPrefix(
  db: SlayzoneDb,
  prefix: string,
  res: Response
): Promise<{ id: string; name: string } | null> {
  const resolved = await resolveByIdPrefix<{ id: string; name: string }>(
    db,
    'artifact_folders',
    prefix,
    'Folder',
    'id, name'
  )
  if (isResolveFailure(resolved)) {
    res.status(resolved.status).json({ ok: false, error: resolved.error })
    return null
  }
  const row = await db.get<{ task_id: string }>('SELECT task_id FROM artifact_folders WHERE id=?', [
    resolved.row.id
  ])
  const folder = row
    ? (await store().listFoldersByTask(db, row.task_id)).find((f) => f.id === resolved.row.id)
    : null
  return folder ? { id: folder.id, name: folder.name } : resolved.row
}

export function registerArtifactsCrudRoutes(app: Express, deps: RestApiDeps): void {
  // GET /api/artifacts/:id — single-artifact metadata by id prefix.
  //
  // Added for `slay tasks artifacts download`: choosing the default output
  // filename and checking export capability both need `title` + `render_mode`
  // for ONE artifact addressed by prefix, and every other route either needed
  // the task id (the by-task listing) or mutated (PATCH). Without this the
  // command had to read the hub's SQLite file, which is exactly what broke
  // against a hub on another machine.
  app.get('/api/artifacts/:id', async (req, res) => {
    try {
      const resolved = await resolveByIdPrefix<Record<string, unknown> & { id: string }>(
        deps.db,
        'task_artifacts',
        req.params.id,
        'Artifact',
        '*',
        // CLI resolveArtifact wording: `Ambiguous artifact id "<prefix>"`.
        { ambiguousLabel: 'artifact id' }
      )
      if (isResolveFailure(resolved)) {
        res.status(resolved.status).json({ ok: false, error: resolved.error })
        return
      }
      // Raw row (SELECT *) — same shape the by-task listing returns, so a caller
      // can treat both interchangeably — plus `filePath`, the artifact's working
      // file on THIS hub's disk.
      //
      // `filePath` is derived here rather than by the caller because only the hub
      // knows its own storage root. `slay tasks artifacts path` used to compose it
      // from a local `SLAYZONE_ROOT`, which was the CLI's last direct database
      // read (it needed the row to expand the id prefix) and silently printed a
      // path from the WRONG machine whenever the hub was remote. It is advertised
      // alongside `root` from `/health` so a caller can tell whether the path
      // refers to its own filesystem.
      const actual = await store().getArtifact(deps.db, resolved.row.id)
      const row = { ...resolved.row, ...actual }
      res.json({
        ok: true,
        data: {
          ...row,
          filePath: actual?.storage
            ? null
            : resolveArtifactFilePath(String(row.task_id), row.id, String(row.title ?? ''))
        }
      })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.post('/api/artifacts', async (req, res) => {
    // Two encodings share this path. A NON-JSON content type means "the body is
    // the raw bytes" — hand it to the streaming create in content.ts, which
    // stages to a temp file so binary input is never utf-8-decoded. JSON keeps
    // the inline-`content`-string form below, unchanged.
    if (!req.is('application/json')) {
      await createArtifactFromStream(req, res, deps)
      return
    }
    const body = (req.body ?? {}) as {
      taskId?: unknown
      title?: unknown
      folderId?: unknown
      renderMode?: unknown
      content?: unknown
    }
    if (typeof body.taskId !== 'string' || !body.taskId) {
      res.status(400).json({ ok: false, error: 'taskId required' })
      return
    }
    if (typeof body.title !== 'string' || !body.title.trim()) {
      res.status(400).json({ ok: false, error: 'title required' })
      return
    }
    try {
      const db = deps.db
      const task = await resolveByIdPrefix<{ id: string }>(db, 'tasks', body.taskId, 'Task', 'id')
      if (isResolveFailure(task)) {
        res.status(task.status).json({ ok: false, error: task.error })
        return
      }
      let folderId: string | null = null
      if (typeof body.folderId === 'string' && body.folderId) {
        const folder = await resolveFolderPrefix(db, body.folderId, res)
        if (!folder) return
        folderId = folder.id
      }
      const artifact = await store().createArtifact(db, {
        taskId: task.row.id,
        title: body.title,
        folderId,
        renderMode:
          typeof body.renderMode === 'string' ? (body.renderMode as RenderMode) : undefined,
        content: typeof body.content === 'string' ? body.content : undefined
      })
      if (!artifact) {
        res.status(500).json({ ok: false, error: 'Failed to create artifact' })
        return
      }
      deps.notifyRenderer({ taskIds: [artifact.task_id], kinds: ['artifacts'] })
      res.json({ ok: true, data: artifact })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.patch('/api/artifacts/:id', async (req, res) => {
    const body = (req.body ?? {}) as {
      title?: unknown
      renderMode?: unknown
      folderId?: unknown
    }
    if (body.title === undefined && body.renderMode === undefined && body.folderId === undefined) {
      res
        .status(400)
        .json({ ok: false, error: 'Provide at least one of title, renderMode, folderId' })
      return
    }
    try {
      const db = deps.db
      const resolved = await resolveByIdPrefix<{ id: string }>(
        db,
        'task_artifacts',
        req.params.id,
        'Artifact',
        'id'
      )
      if (isResolveFailure(resolved)) {
        res.status(resolved.status).json({ ok: false, error: resolved.error })
        return
      }
      const input: Parameters<ReturnType<typeof store>['updateArtifact']>[1] = {
        id: resolved.row.id
      }
      if (typeof body.title === 'string') input.title = body.title
      if (body.renderMode !== undefined) {
        input.renderMode =
          typeof body.renderMode === 'string' ? (body.renderMode as RenderMode) : null
      }
      // Move target (CLI `mv`): resolve a folder id *prefix* to its full id
      // ("root"/empty/null → top level). `folderName` is echoed so the CLI can
      // render `-> <name>` without a second lookup.
      let folderName: string | null = null
      if (body.folderId !== undefined) {
        if (typeof body.folderId === 'string' && body.folderId && body.folderId !== 'root') {
          const folder = await resolveFolderPrefix(db, body.folderId, res)
          if (!folder) return
          input.folderId = folder.id
          folderName = folder.name
        } else {
          input.folderId = null
        }
      }
      const artifact = await store().updateArtifact(db, input)
      if (!artifact) {
        res.status(404).json({ ok: false, error: `Artifact not found: ${req.params.id}` })
        return
      }
      deps.notifyRenderer({ taskIds: [artifact.task_id], kinds: ['artifacts'] })
      // Echo the RAW row, not the parsed `TaskArtifact`. `slay tasks artifacts
      // update --json` printed its own `SELECT *` verbatim, and `parseArtifact`
      // drops any column it does not model (today: the vestigial pre-render_mode
      // `type`), which would silently shrink that output. Falls back to the
      // parsed row only if the re-read somehow misses.
      const raw = await db.get<Record<string, unknown>>(
        'SELECT * FROM task_artifacts WHERE id = ?',
        [resolved.row.id]
      )
      res.json({ ok: true, data: { ...(raw ?? {}), ...artifact, folderName } })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.delete('/api/artifacts/:id', async (req, res) => {
    try {
      const db = deps.db
      const resolved = await resolveByIdPrefix<{ id: string; title: string }>(
        db,
        'task_artifacts',
        req.params.id,
        'Artifact',
        'id, title',
        // CLI resolveArtifact wording: `Ambiguous artifact id "<prefix>"`.
        { ambiguousLabel: 'artifact id' }
      )
      if (isResolveFailure(resolved)) {
        res.status(resolved.status).json({ ok: false, error: resolved.error })
        return
      }
      const actual = await store().getArtifact(db, resolved.row.id)
      const ok = await store().deleteArtifact(db, resolved.row.id)
      if (!ok) {
        res.status(404).json({ ok: false, error: `Artifact not found: ${req.params.id}` })
        return
      }
      deps.notifyRenderer(actual ? { taskIds: [actual.task_id], kinds: ['artifacts'] } : undefined)
      res.json({
        ok: true,
        data: { id: resolved.row.id, title: actual?.title ?? resolved.row.title }
      })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  // POST /api/artifacts/move — move entries to another task, keeping ids,
  // versions and `artifact:<id>` links (CLI `move-to-task`). Ids are prefixes.
  // `all` moves every top-level entry of `sourceTaskId`. Retrying a partly
  // applied move completes it.
  app.post('/api/artifacts/move', async (req, res) => {
    const body = (req.body ?? {}) as {
      destTaskId?: unknown
      sourceTaskId?: unknown
      artifactIds?: unknown
      folderIds?: unknown
      /** Artifact or folder ids: each resolves as an artifact first, else a folder. */
      entryIds?: unknown
      destFolderId?: unknown
      all?: unknown
    }
    const strings = (v: unknown) =>
      Array.isArray(v) && v.every((x) => typeof x === 'string' && x) ? (v as string[]) : null
    const artifactPrefixes = body.artifactIds === undefined ? [] : strings(body.artifactIds)
    const folderPrefixes = body.folderIds === undefined ? [] : strings(body.folderIds)
    const entryPrefixes = body.entryIds === undefined ? [] : strings(body.entryIds)
    if (
      typeof body.destTaskId !== 'string' ||
      !body.destTaskId ||
      !artifactPrefixes ||
      !folderPrefixes ||
      !entryPrefixes
    ) {
      res.status(400).json({ ok: false, error: 'destTaskId and id arrays required' })
      return
    }
    if (
      body.all === true
        ? typeof body.sourceTaskId !== 'string'
        : artifactPrefixes.length + folderPrefixes.length + entryPrefixes.length === 0
    ) {
      res.status(400).json({ ok: false, error: 'Name entries to move, or all with sourceTaskId' })
      return
    }
    try {
      const db = deps.db
      const dest = await resolveByIdPrefix<{ id: string; title: string }>(
        db,
        'tasks',
        body.destTaskId,
        'Task',
        'id, title'
      )
      if (isResolveFailure(dest)) {
        res.status(dest.status).json({ ok: false, error: dest.error })
        return
      }
      const artifactIds: string[] = [],
        folderIds: string[] = []
      for (const prefix of artifactPrefixes) {
        const r = await resolveByIdPrefix<{ id: string }>(
          db,
          'task_artifacts',
          prefix,
          'Artifact',
          'id',
          { ambiguousLabel: 'artifact id' }
        )
        if (isResolveFailure(r)) {
          res.status(r.status).json({ ok: false, error: r.error })
          return
        }
        artifactIds.push(r.row.id)
      }
      for (const prefix of folderPrefixes) {
        const f = await resolveFolderPrefix(db, prefix, res)
        if (!f) return
        folderIds.push(f.id)
      }
      for (const prefix of entryPrefixes) {
        const a = await resolveByIdPrefix<{ id: string }>(
          db,
          'task_artifacts',
          prefix,
          'Artifact',
          'id',
          {
            ambiguousLabel: 'artifact id'
          }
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
      let sourceTaskId: string | undefined
      if (typeof body.sourceTaskId === 'string' && body.sourceTaskId) {
        const src = await resolveByIdPrefix<{ id: string }>(
          db,
          'tasks',
          body.sourceTaskId,
          'Task',
          'id'
        )
        if (isResolveFailure(src)) {
          res.status(src.status).json({ ok: false, error: src.error })
          return
        }
        sourceTaskId = src.row.id
      } else {
        const owners = await db.all<{ task_id: string }>(
          `SELECT task_id FROM task_artifacts WHERE id IN (SELECT value FROM json_each(?))
           UNION SELECT task_id FROM artifact_folders WHERE id IN (SELECT value FROM json_each(?))`,
          [JSON.stringify(artifactIds), JSON.stringify(folderIds)]
        )
        if (owners.length !== 1) {
          res.status(400).json({
            ok: false,
            error: 'Entries to move must come from one task; pass sourceTaskId'
          })
          return
        }
        sourceTaskId = owners[0].task_id
      }
      if (body.all === true) {
        const s = store()
        for (const f of await s.listFoldersByTask(db, sourceTaskId))
          if (!f.parent_id) folderIds.push(f.id)
        for (const a of await s.listArtifactsByTask(db, sourceTaskId))
          if (!a.folder_id) artifactIds.push(a.id)
      }
      let destFolderId: string | null = null
      if (
        typeof body.destFolderId === 'string' &&
        body.destFolderId &&
        body.destFolderId !== 'root'
      ) {
        const folder = await resolveFolderPrefix(db, body.destFolderId, res)
        if (!folder) return
        destFolderId = folder.id
      }
      const result = await store().moveArtifacts(db, {
        artifactIds,
        folderIds,
        sourceTaskId,
        destTaskId: dest.row.id,
        destFolderId
      })
      // The source task's row loses a moved active artifact (`active_artifact_id`).
      deps.notifyRenderer({
        taskIds: [...new Set([sourceTaskId, dest.row.id])],
        kinds: ['artifacts', 'row']
      })
      res.json({
        ok: true,
        data: { ...result, destTaskId: dest.row.id, destTaskTitle: dest.row.title }
      })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.post('/api/artifact-folders', async (req, res) => {
    const body = (req.body ?? {}) as { taskId?: unknown; name?: unknown; parentId?: unknown }
    if (typeof body.taskId !== 'string' || !body.taskId) {
      res.status(400).json({ ok: false, error: 'taskId required' })
      return
    }
    if (typeof body.name !== 'string' || !body.name.trim()) {
      res.status(400).json({ ok: false, error: 'name required' })
      return
    }
    try {
      const db = deps.db
      const task = await resolveByIdPrefix<{ id: string }>(db, 'tasks', body.taskId, 'Task', 'id')
      if (isResolveFailure(task)) {
        res.status(task.status).json({ ok: false, error: task.error })
        return
      }
      let parentId: string | null = null
      if (typeof body.parentId === 'string' && body.parentId) {
        const parent = await resolveFolderPrefix(db, body.parentId, res)
        if (!parent) return
        parentId = parent.id
      }
      const folder = await store().createFolder(db, {
        taskId: task.row.id,
        name: body.name,
        parentId
      })
      if (!folder) {
        res.status(500).json({ ok: false, error: 'Failed to create folder' })
        return
      }
      deps.notifyRenderer({ taskIds: [task.row.id], kinds: ['artifacts'] })
      res.json({ ok: true, data: folder })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.delete('/api/artifact-folders/:id', async (req, res) => {
    try {
      const db = deps.db
      const folder = await resolveFolderPrefix(db, req.params.id, res)
      if (!folder) return
      const folderTask = await db.get<{ task_id: string }>(
        'SELECT task_id FROM artifact_folders WHERE id = ?',
        [folder.id]
      )
      const ok = await store().deleteFolder(db, folder.id)
      if (!ok) {
        res.status(404).json({ ok: false, error: `Folder not found: ${req.params.id}` })
        return
      }
      deps.notifyRenderer(
        folderTask ? { taskIds: [folderTask.task_id], kinds: ['artifacts'] } : undefined
      )
      res.json({ ok: true, data: { id: folder.id, name: folder.name } })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  // Move a folder to another parent (or "root"). Body: { parentId: string|null }.
  // A null / "root" parentId promotes to top level. Guards against moving a
  // folder into its own descendant (CLI `mvdir` parity).
  app.patch('/api/artifact-folders/:id', async (req, res) => {
    const body = (req.body ?? {}) as { parentId?: unknown }
    if (!('parentId' in body)) {
      res.status(400).json({ ok: false, error: 'parentId required (string id or null for root)' })
      return
    }
    try {
      const db = deps.db
      const folder = await resolveFolderPrefix(db, req.params.id, res)
      if (!folder) return

      let targetParentId: string | null = null
      let parentName: string | null = null
      if (typeof body.parentId === 'string' && body.parentId && body.parentId !== 'root') {
        const parent = await resolveFolderPrefix(db, body.parentId, res)
        if (!parent) return
        targetParentId = parent.id
        parentName = parent.name
        // Cycle check: walk ancestors of the target — reject if source appears.
        let cur: string | null = targetParentId
        while (cur) {
          if (cur === folder.id) {
            res.status(400).json({ ok: false, error: 'Cannot move folder into its own descendant' })
            return
          }
          const row: { parent_id: string | null } | undefined = await db.get<{
            parent_id: string | null
          }>(`SELECT parent_id FROM artifact_folders WHERE id = ?`, [cur])
          cur = row?.parent_id ?? null
        }
      }

      const updated = await store().updateFolder(db, { id: folder.id, parentId: targetParentId })
      if (!updated) {
        res.status(404).json({ ok: false, error: `Folder not found: ${req.params.id}` })
        return
      }
      deps.notifyRenderer({ taskIds: [updated.task_id], kinds: ['artifacts'] })
      // `parentName` (null for "root") echoed so the CLI can print `-> <name>`.
      res.json({ ok: true, data: { ...updated, parentName } })
    } catch (err) {
      if (respondFrameTooLarge(res, err)) return
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}
