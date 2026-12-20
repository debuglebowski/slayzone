import { existsSync, realpathSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { z } from 'zod'
import { observable } from '@trpc/server/observable'
import {
  assertHubLocalExecEnabled,
  hubProcessesEnabled
} from '@slayzone/platform/hub-switch-refusal'
import { artifactWatcherEvents } from '@slayzone/task/server'
import type {
  CreateArtifactInput,
  UpdateArtifactInput,
  CreateArtifactFolderInput,
  UpdateArtifactFolderInput,
  RenderMode
} from '@slayzone/task-contracts'
import type { SlayzoneDb } from '@slayzone/platform'
import { router, publicProcedure, hubLocalProcedure } from '@slayzone/trpc-server'
import { type ArtifactStore } from './artifact-store'
import { getArtifactStorage } from './artifact-storage'
import { signalTasksChanged } from './artifacts-router-deps'
import { listZipBytes, listZipFile } from './zip-listing'
import { ensureViewArtifactOwner, eraseViewArtifacts, ViewBeingDeletedError } from './view-owners'
import { CHAT_UPLOAD_PART_BYTES, type ChatUploadPart } from '../shared/chat-upload'
import type { ArchiveListing } from '../shared/types'
import {
  ArtifactLinkRefusedError,
  linkArtifactEntries,
  listTaskArtifactLinks,
  unlinkArtifactEntries
} from './links'

/** The largest piece `readBytesChunk` serves (bytes before base64): the shared cap. */
export const ARTIFACT_CHUNK_MAX = ARTIFACT_CHUNK_MAX_BYTES
import { TRPCError } from '@trpc/server'
import { ARTIFACT_CHUNK_MAX_BYTES } from '@slayzone/task-artifacts/download-plan'
import {
  clearMoveStaging,
  missingMoveFiles,
  moveFilesManifest,
  MoveFilesRefusedError,
  readMoveFile,
  writeMoveFile
} from './move-files'

// Mirrors the 27 `db:artifacts:*` + 6 `db:artifactFolders:*` IPC handlers
// (task/src/main/handlers.ts) plus the `artifacts:content-changed` broadcast. The
// CRUD/version/folder/upload store is electron-free (@slayzone/task/server) and shared
// with the IPC handlers (coexistence until slice 5). Downloads and exports are NOT
// here: the client reads content/bytes and saves on its own device (useArtifacts).
//
// Every input is validated here (round-8 P1): an unchecked input reached the store
// whole, and `create` forwarded a `sourcePath` nobody's policy checked — the hub read
// any file on its own disk for any user. Unknown keys are stripped, so only what a
// schema names reaches the store; the paths the hub reads (`upload`, `pasteFiles`,
// `uploadDir`) are each owner-checked as `ownedPath` / `pathTree` (owner-policy.ts).
const renderMode = z.enum([
  'markdown',
  'code',
  'html-preview',
  'svg-preview',
  'mermaid-preview',
  'image',
  'pdf',
  'video',
  'audio',
  'diff',
  'archive',
  'font'
]) satisfies z.ZodType<RenderMode>
const createArtifactInput = z.object({
  taskId: z.string(),
  title: z.string(),
  folderId: z.string().nullable().optional(),
  renderMode: renderMode.optional(),
  content: z.string().optional(),
  language: z.string().nullable().optional()
}) satisfies z.ZodType<CreateArtifactInput>
const updateArtifactInput = z.object({
  id: z.string(),
  title: z.string().optional(),
  folderId: z.string().nullable().optional(),
  renderMode: renderMode.nullable().optional(),
  viewMode: z.string().nullable().optional(),
  readabilityOverride: z.enum(['compact', 'normal']).nullable().optional(),
  widthOverride: z.enum(['narrow', 'wide']).nullable().optional(),
  zoomPct: z.number().nullable().optional(),
  htmlThemeOverride: z.enum(['light', 'dark']).nullable().optional(),
  content: z.string().optional(),
  language: z.string().nullable().optional(),
  mutateVersion: z.boolean().optional()
}) satisfies z.ZodType<UpdateArtifactInput & { mutateVersion?: boolean }>
const reorderInput = z.union([
  z.array(z.string()),
  z.object({ folderId: z.string().nullable(), artifactIds: z.array(z.string()) })
])
const uploadInput = z.object({
  taskId: z.string(),
  sourcePath: z.string().min(1),
  title: z.string().optional()
})
const uploadBlobInput = z.object({
  taskId: z.string(),
  title: z.string(),
  bytes: z.custom<Uint8Array>((v) => v instanceof Uint8Array, 'bytes must be binary'),
  folderId: z.string().nullable().optional(),
  chatTabId: z.string().optional(),
  operationId: z.string().optional()
})
const chatUploadPart = z
  .object({
    taskId: z.string().min(1).max(200),
    chatTabId: z.string().min(1).max(200),
    title: z.string().min(1).max(512),
    operationId: z.string().min(1).max(180),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    size: z.number().int().positive(),
    offset: z.number().int().nonnegative(),
    bytes: uploadBlobInput.shape.bytes
  })
  .strict()
  .refine(
    ({ bytes, offset, size }) =>
      bytes.length > 0 && bytes.length <= CHAT_UPLOAD_PART_BYTES && offset + bytes.length <= size,
    'Invalid upload range'
  ) satisfies z.ZodType<ChatUploadPart>
const pasteFilesInput = z.object({
  sourcePaths: z.array(z.string().min(1)),
  destTaskId: z.string(),
  destFolderId: z.string().nullable()
})
const uploadDirInput = z.object({
  taskId: z.string(),
  dirPath: z.string().min(1),
  parentFolderId: z.string().nullable()
})
const createFolderInput = z.object({
  taskId: z.string(),
  name: z.string(),
  parentId: z.string().nullable().optional()
}) satisfies z.ZodType<CreateArtifactFolderInput>
const updateFolderInput = z.object({
  id: z.string(),
  name: z.string().optional(),
  parentId: z.string().nullable().optional()
}) satisfies z.ZodType<UpdateArtifactFolderInput>
const versionRef = z.union([z.number(), z.string()])

const store = getArtifactStorage

/** Largest artifact `readBase64` sends (a font is a few MiB; CJK families reach ~20). */
export const READ_BASE64_MAX_BYTES = 32 * 1024 * 1024

/**
 * The hub's own working file for an artifact, or null when it has none here: an
 * artifact a computer holds (`storage`) arrives as bytes only.
 */
async function hubFileOf(s: ArtifactStore, db: SlayzoneDb, id: string): Promise<string | null> {
  const artifact = await s.getArtifact(db, id)
  if (!artifact || ('storage' in artifact && artifact.storage)) return null
  const path = await s.getArtifactPath(db, id)
  return path && existsSync(path) ? path : null
}

/** A zip artifact's entries; null for an unknown artifact. */
async function listArchive(
  s: ArtifactStore,
  db: SlayzoneDb,
  id: string
): Promise<ArchiveListing | null> {
  if (!(await s.getArtifact(db, id))) return null
  const path = await hubFileOf(s, db, id)
  return path ? listZipFile(path) : listZipBytes(await s.readArtifactBytes(db, id))
}

/** A small binary artifact's current bytes, base64; null for an unknown artifact. */
async function readBase64(s: ArtifactStore, db: SlayzoneDb, id: string): Promise<string | null> {
  if (!(await s.getArtifact(db, id))) return null
  const tooLarge = (size: number) =>
    new TRPCError({
      code: 'PAYLOAD_TOO_LARGE',
      message: `Artifact is ${size} bytes; at most ${READ_BASE64_MAX_BYTES} can be read inline.`
    })
  const path = await hubFileOf(s, db, id)
  // Refuse a large file on the hub's disk before reading any of it.
  if (path) {
    const { size } = statSync(path)
    if (size > READ_BASE64_MAX_BYTES) throw tooLarge(size)
  }
  const bytes = await s.readArtifactBytes(db, id)
  if (bytes.byteLength > READ_BASE64_MAX_BYTES) throw tooLarge(bytes.byteLength)
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

// Every write tells the other clients when it changed what `getByTask` or
// `foldersGetByTask` answers for a task — `notify.onTasksChanged` naming that task,
// the signal clients already refresh those per-task queries on (a dedicated
// artifacts stream would duplicate its scoping, coalescing and owner filtering).
// A write that leaves both lists as they were (the editor's content autosave: the
// working copy is not in them) says nothing; the file watcher's `onContentChanged`
// covers content.

/** The tasks that own these rows. */
async function taskIdsOf(
  db: SlayzoneDb,
  table: 'task_artifacts' | 'artifact_folders',
  ids: readonly string[]
): Promise<string[]> {
  if (ids.length === 0) return []
  const rows = await db.all<{ task_id: string }>(
    `SELECT DISTINCT task_id FROM ${table} WHERE id IN (${ids.map(() => '?').join(', ')})`,
    [...ids]
  )
  return rows.map((r) => r.task_id)
}

const folderRow = (db: SlayzoneDb, id: string) =>
  db.get<Record<string, unknown> & { task_id: string }>(
    'SELECT * FROM artifact_folders WHERE id = ?',
    [id]
  )

/** Run a write to one artifact; signal its task when the row `getByTask` lists for it changed. */
async function changingArtifact<T>(
  s: ArtifactStore,
  db: SlayzoneDb,
  artifactId: string,
  write: () => Promise<T>
): Promise<T> {
  const before = await s.getArtifact(db, artifactId)
  const result = await write()
  const after = await s.getArtifact(db, artifactId)
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    signalTasksChanged([before?.task_id, after?.task_id])
  }
  return result
}

/** Run a write to one folder; signal its task when the folder's row changed. */
async function changingFolder<T>(
  db: SlayzoneDb,
  folderId: string,
  write: () => Promise<T>
): Promise<T> {
  const before = await folderRow(db, folderId)
  const result = await write()
  const after = await folderRow(db, folderId)
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    signalTasksChanged([before?.task_id, after?.task_id])
  }
  return result
}

/** Run a write that creates artifacts / folders; signal the tasks it created them in. */
async function creating<T>(
  write: () => Promise<T>,
  tasksOf: (result: T) => Iterable<string | null | undefined>
): Promise<T> {
  const result = await write()
  signalTasksChanged(tasksOf(result))
  return result
}

const realOrResolved = (p: string): string => {
  try {
    return realpathSync.native(p)
  } catch {
    return resolve(p)
  }
}

/**
 * `upload`, `uploadDir` and `pasteFiles` copy a path the CLIENT names off the hub's
 * own disk (T-107). The owner gate has decided the path is the caller's; on a hub with
 * processes switched off (T-06) that is not enough, because such a hub holds no
 * project files: the path is a file on the client's machine the hub cannot read, or
 * one of the hub's own. `upload` and `uploadDir` are `hubLocalProcedure`s (refused
 * outright); a paste may still copy hub storage — another artifact's file under
 * `<data root>/artifacts/`, which is how copy/paste and duplicate work — and nothing
 * else, before anything is read.
 */
function assertPasteSourcesAreHubStorage(dataRoot: string, sources: unknown): void {
  if (hubProcessesEnabled()) return
  const artifacts = realOrResolved(join(dataRoot, 'artifacts')) + sep
  for (const src of Array.isArray(sources) ? sources : []) {
    if (typeof src !== 'string' || !realOrResolved(src).startsWith(artifacts))
      assertHubLocalExecEnabled({ op: 'artifacts.pasteFiles' })
  }
}

// ── a move between hubs: the artifacts' bytes (move-files.ts) ──
const moveFileRef = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('blob'), hash: z.string().regex(/^[0-9a-f]{64}$/) }),
  z.object({ kind: z.literal('file'), taskId: z.string().min(1), path: z.string().min(1) }),
  z.object({
    kind: z.literal('project-icon'),
    projectId: z.string().min(1),
    name: z.string().min(1)
  })
])
const moveFileEntry = z.object({
  ref: moveFileRef,
  size: z.number().int().min(0),
  hash: z.string().regex(/^[0-9a-f]{64}$/)
})
/** A link the hub refuses (unknown entry, a view's, the task's own): the caller's to fix. */
async function linking<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof ArtifactLinkRefusedError)
      throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err })
    throw err
  }
}

/** A move's file step asked of the wrong hub, or out of order: the app's to fix. */
async function moveFiles<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof MoveFilesRefusedError)
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err })
    throw err
  }
}

export const artifactsRouter = router({
  // --- Moving tasks to another hub: copying their artifact files ---
  /** Source: every file the move's tasks own here (blobs and working copies). */
  moveManifest: publicProcedure
    .input(z.object({ moveId: z.string().min(1) }))
    .query(({ ctx, input }) =>
      moveFiles(() => moveFilesManifest(ctx.db, ctx.dataRoot, input.moveId))
    ),
  /** Source: one chunk of such a file, base64. */
  moveRead: publicProcedure
    .input(
      z.object({
        moveId: z.string().min(1),
        ref: moveFileRef,
        offset: z.number().int().min(0),
        length: z.number().int().min(1)
      })
    )
    .query(({ ctx, input }) => moveFiles(() => readMoveFile(ctx.db, ctx.dataRoot, input))),
  /** Target: the files still to copy, each with where its copy stands. */
  moveMissing: publicProcedure
    .input(z.object({ moveId: z.string().min(1), entries: z.array(moveFileEntry) }))
    .mutation(({ ctx, input }) => moveFiles(() => missingMoveFiles(ctx.db, ctx.dataRoot, input))),
  /** Target: write one chunk; the last one (`complete`) checks the file and places it. */
  moveWrite: publicProcedure
    .input(
      z.object({
        moveId: z.string().min(1),
        ref: moveFileRef,
        offset: z.number().int().min(0),
        data: z.string(),
        complete: z.object({ size: z.number().int().min(0), hash: z.string() }).optional()
      })
    )
    .mutation(({ ctx, input }) => moveFiles(() => writeMoveFile(ctx.db, ctx.dataRoot, input))),
  /** Target: drop the move's partial copies (after the step, or a canceled move). */
  moveClearStaging: publicProcedure
    .input(z.object({ moveId: z.string().min(1) }))
    .mutation(({ ctx, input }) => {
      clearMoveStaging(ctx.dataRoot, input.moveId)
    }),

  // --- Artifact CRUD / read ---
  getByTask: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .query(({ ctx, input }) => store(ctx.dataRoot).listArtifactsByTask(ctx.db, input.taskId)),

  get: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(({ ctx, input }) => store(ctx.dataRoot).getArtifact(ctx.db, input.id)),

  /** A reference's artifact: by whole id or short prefix (one row names it, two are ambiguous). */
  resolveRef: publicProcedure
    .input(z.object({ ref: z.string().regex(/^[0-9a-fA-F][0-9a-fA-F-]{5,35}$/) }))
    .query(({ ctx, input }) =>
      store(ctx.dataRoot).resolveArtifactRef(ctx.db, input.ref.toLowerCase())
    ),

  create: publicProcedure.input(createArtifactInput).mutation(({ ctx, input }) =>
    creating(
      () => store(ctx.dataRoot).createArtifact(ctx.db, input),
      (a) => [a?.task_id]
    )
  ),

  update: publicProcedure.input(updateArtifactInput).mutation(({ ctx, input }) => {
    const s = store(ctx.dataRoot)
    return changingArtifact(s, ctx.db, input.id, () => s.updateArtifact(ctx.db, input))
  }),

  delete: publicProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) => {
    const s = store(ctx.dataRoot)
    return changingArtifact(s, ctx.db, input.id, () => s.deleteArtifact(ctx.db, input.id))
  }),

  reorder: publicProcedure.input(reorderInput).mutation(async ({ ctx, input }) => {
    const ids = Array.isArray(input) ? input : input.artifactIds
    const taskIds = await taskIdsOf(ctx.db, 'task_artifacts', ids)
    await store(ctx.dataRoot).reorderArtifacts(ctx.db, input)
    signalTasksChanged(taskIds)
  }),

  readContent: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(({ ctx, input }) => store(ctx.dataRoot).readArtifactContent(ctx.db, input.id)),

  // One bounded piece of an artifact's bytes, for a download the CLIENT saves on its
  // own device (file, folder, zip — see useArtifacts): no message or string ever holds
  // a whole file, so size has no ceiling. Base64: superjson would carry a typed array
  // as a JSON number array, ~3.6× the size. Null ONLY when there is no such artifact
  // or file; any other read failure is an error the client surfaces.
  readBytesChunk: publicProcedure
    .input(
      z.object({
        id: z.string(),
        offset: z.number().int().min(0),
        length: z.number().int().min(1).max(ARTIFACT_CHUNK_MAX)
      })
    )
    .query(async ({ ctx, input }) => {
      const r = await store(ctx.dataRoot).readArtifactBytesRange(
        ctx.db,
        input.id,
        input.offset,
        input.length
      )
      return r
        ? {
            data: Buffer.from(r.bytes.buffer, r.bytes.byteOffset, r.bytes.byteLength).toString(
              'base64'
            ),
            size: r.size,
            version: r.version
          }
        : null
    }),

  /** The in-app editor's read: the text, or why it is not shown as text (binary / too large). */
  readText: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(({ ctx, input }) => store(ctx.dataRoot).readArtifactText(ctx.db, input.id)),

  getFilePath: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(({ ctx, input }) => store(ctx.dataRoot).getArtifactPath(ctx.db, input.id)),

  getMtime: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(({ ctx, input }) => store(ctx.dataRoot).getArtifactMtime(ctx.db, input.id)),

  /** A zip artifact's entries (the archive viewer), read from its central directory. */
  listArchive: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(({ ctx, input }) => listArchive(store(ctx.dataRoot), ctx.db, input.id)),

  /**
   * A small binary artifact's bytes, base64 (the font viewer: a font must be loaded
   * from bytes, since `slz-file:` is not readable by CORS fetches). At most
   * `READ_BASE64_MAX_BYTES`, else PAYLOAD_TOO_LARGE.
   */
  readBase64: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(({ ctx, input }) => readBase64(store(ctx.dataRoot), ctx.db, input.id)),

  // --- Binary uploads (bytes via superjson) ---
  // `upload`/`uploadDir` read a client-named path off the hub's disk (see
  // assertPasteSourcesAreHubStorage); `uploadBlob` carries the bytes and never does.
  upload: hubLocalProcedure.input(uploadInput).mutation(({ ctx, input }) =>
    creating(
      () => store(ctx.dataRoot).uploadArtifact(ctx.db, input),
      (a) => [a?.task_id]
    )
  ),

  uploadBlob: publicProcedure.input(uploadBlobInput).mutation(({ ctx, input }) =>
    creating(
      () => store(ctx.dataRoot).uploadArtifactBlob(ctx.db, input),
      (a) => [a?.task_id]
    )
  ),

  uploadChatChunk: publicProcedure.input(chatUploadPart).mutation(async ({ ctx, input }) => {
    const upload = store(ctx.dataRoot).uploadChatChunk
    if (!upload)
      throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: 'This hub cannot relay large chat files.'
      })
    return creating(
      () => upload(input),
      (row) => [row?.task_id]
    )
  }),

  copy: publicProcedure
    .input(
      z.object({
        artifactIds: z.array(z.string()).min(1).max(100),
        destTaskId: z.string(),
        destFolderId: z.string().nullable()
      })
    )
    .mutation(({ ctx, input }) =>
      creating(
        () => store(ctx.dataRoot).copyArtifacts(ctx.db, input),
        (rows) => rows.map((a) => a.task_id)
      )
    ),
  // Moves entries to another task keeping their ids, versions and links
  // (`artifact:<id>`). A retry completes a partly applied move.
  move: publicProcedure
    .input(
      z
        .object({
          artifactIds: z.array(z.string()).max(1000),
          folderIds: z.array(z.string()).max(1000),
          sourceTaskId: z.string(),
          destTaskId: z.string(),
          destFolderId: z.string().nullable()
        })
        .refine((v) => v.artifactIds.length + v.folderIds.length > 0, 'Nothing to move')
    )
    .mutation(async ({ ctx, input }) => {
      const result = await store(ctx.dataRoot).moveArtifacts(ctx.db, input)
      // The source task's row loses a moved active artifact (`active_artifact_id`).
      signalTasksChanged([input.sourceTaskId, input.destTaskId], ['artifacts', 'row'])
      return result
    }),
  // --- Links: another task's entries shown in this task's artifacts (links.ts) ---
  /**
   * The task's links and what they show. Not part of `getByTask`: a linked entry is
   * the owning task's, and every caller of `getByTask` (zip, search, reorder, the
   * phone) means "this task's own". Refreshed on `tasks-changed` naming the task or
   * any task an entry it shows belongs to (`taskScopedQueries`).
   */
  linksByTask: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .query(({ ctx, input }) => listTaskArtifactLinks(ctx.db, store(ctx.dataRoot), input.taskId)),
  link: publicProcedure
    .input(
      z
        .object({
          taskId: z.string(),
          artifactIds: z.array(z.string()).max(1000).default([]),
          folderIds: z.array(z.string()).max(1000).default([])
        })
        .refine((v) => v.artifactIds.length + v.folderIds.length > 0, 'Nothing to link')
    )
    .mutation(async ({ ctx, input }) => {
      const result = await linking(() => linkArtifactEntries(ctx.db, input.taskId, input))
      if (result.linked > 0) signalTasksChanged([input.taskId])
      return result
    }),
  unlink: publicProcedure
    .input(
      z.object({
        taskId: z.string(),
        linkIds: z.array(z.string()).max(1000).default([]),
        artifactIds: z.array(z.string()).max(1000).default([]),
        folderIds: z.array(z.string()).max(1000).default([])
      })
    )
    .mutation(async ({ ctx, input }) => {
      const result = await unlinkArtifactEntries(ctx.db, input.taskId, input)
      if (result.unlinked > 0) signalTasksChanged([input.taskId])
      return result
    }),
  pasteFiles: publicProcedure.input(pasteFilesInput).mutation(({ ctx, input }) => {
    assertPasteSourcesAreHubStorage(ctx.dataRoot, input.sourcePaths)
    return creating(
      () => store(ctx.dataRoot).pasteArtifactFiles(ctx.db, input),
      (rows) => rows.map((a) => a.task_id)
    )
  }),

  uploadDir: hubLocalProcedure.input(uploadDirInput).mutation(({ ctx, input }) =>
    creating(
      () => store(ctx.dataRoot).uploadArtifactDir(ctx.db, input),
      (r) => [...r.folders.map((f) => f.task_id), ...r.artifacts.map((a) => a.task_id)]
    )
  ),

  // --- A view's artifacts (view-owners.ts) ---
  /**
   * The owner id of one of the CALLER's views, made on first use: what the view's
   * Artifacts panels pass as `taskId` to every procedure above. Get-or-create, so a
   * mutation; idempotent.
   */
  viewOwner: publicProcedure
    .input(z.object({ viewId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => ({
      ownerId: await ensureViewArtifactOwner(
        ctx.db,
        ctx.principal?.userId ?? null,
        input.viewId
      ).catch((err: unknown) => {
        if (err instanceof ViewBeingDeletedError)
          throw new TRPCError({ code: 'CONFLICT', message: err.message, cause: err })
        throw err
      })
    })),

  /** Delete every artifact of one of the caller's views for good (the view is being deleted). */
  deleteView: publicProcedure
    .input(z.object({ viewId: z.string().min(1) }))
    .mutation(({ ctx, input }) =>
      eraseViewArtifacts(ctx.db, ctx.dataRoot, ctx.principal?.userId ?? null, input.viewId)
    ),

  cleanupTask: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .mutation(({ ctx, input }) => {
      store(ctx.dataRoot).cleanupTaskArtifacts(input.taskId)
    }),

  // --- Versions ---
  versionsList: publicProcedure
    .input(
      z.object({
        artifactId: z.string(),
        limit: z.number().optional(),
        offset: z.number().optional()
      })
    )
    .query(({ ctx, input }) => store(ctx.dataRoot).listArtifactVersions(ctx.db, input)),

  versionsRead: publicProcedure
    .input(z.object({ artifactId: z.string(), versionRef }))
    .query(({ ctx, input }) => store(ctx.dataRoot).readArtifactVersion(ctx.db, input)),

  // A version write signals when it moved the artifact's row (its current version);
  // naming or pruning history does not, today — `changingArtifact` decides.
  versionsCreate: publicProcedure
    .input(z.object({ artifactId: z.string(), name: z.string().nullable().optional() }))
    .mutation(({ ctx, input }) => {
      const s = store(ctx.dataRoot)
      return changingArtifact(s, ctx.db, input.artifactId, () =>
        s.createArtifactVersion(ctx.db, input)
      )
    }),

  versionsRename: publicProcedure
    .input(z.object({ artifactId: z.string(), versionRef, newName: z.string().nullable() }))
    .mutation(({ ctx, input }) => {
      const s = store(ctx.dataRoot)
      return changingArtifact(s, ctx.db, input.artifactId, () =>
        s.renameArtifactVersion(ctx.db, input)
      )
    }),

  versionsDiff: publicProcedure
    .input(z.object({ artifactId: z.string(), a: versionRef, b: versionRef.optional() }))
    .query(({ ctx, input }) => store(ctx.dataRoot).diffArtifactVersions(ctx.db, input)),

  versionsPrune: publicProcedure
    .input(
      z.object({
        artifactId: z.string(),
        keepLast: z.number().optional(),
        keepNamed: z.boolean().optional(),
        keepCurrent: z.boolean().optional(),
        dryRun: z.boolean().optional()
      })
    )
    .mutation(({ ctx, input }) => {
      const s = store(ctx.dataRoot)
      return changingArtifact(s, ctx.db, input.artifactId, () =>
        s.pruneArtifactVersions(ctx.db, input)
      )
    }),

  versionsSetCurrent: publicProcedure
    .input(z.object({ artifactId: z.string(), versionRef }))
    .mutation(({ ctx, input }) => {
      const s = store(ctx.dataRoot)
      return changingArtifact(s, ctx.db, input.artifactId, () =>
        s.setCurrentArtifactVersion(ctx.db, input)
      )
    }),

  // --- Folders ---
  foldersGetByTask: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .query(({ ctx, input }) => store(ctx.dataRoot).listFoldersByTask(ctx.db, input.taskId)),

  foldersGetOrCreateByName: publicProcedure
    .input(z.object({ taskId: z.string(), name: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const count = async (): Promise<number> =>
        (
          await ctx.db.get<{ n: number }>(
            'SELECT COUNT(*) AS n FROM artifact_folders WHERE task_id = ?',
            [input.taskId]
          )
        )?.n ?? 0
      const before = await count()
      const folder = await store(ctx.dataRoot).getOrCreateFolderByName(ctx.db, input)
      // Only a create changes the task's folders; a get changes nothing.
      if ((await count()) !== before) signalTasksChanged([input.taskId])
      return folder
    }),

  foldersCreate: publicProcedure.input(createFolderInput).mutation(({ ctx, input }) =>
    creating(
      () => store(ctx.dataRoot).createFolder(ctx.db, input),
      (f) => [f?.task_id]
    )
  ),

  foldersUpdate: publicProcedure
    .input(updateFolderInput)
    .mutation(({ ctx, input }) =>
      changingFolder(ctx.db, input.id, () => store(ctx.dataRoot).updateFolder(ctx.db, input))
    ),

  foldersDelete: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ ctx, input }) =>
      changingFolder(ctx.db, input.id, () => store(ctx.dataRoot).deleteFolder(ctx.db, input.id))
    ),

  foldersReorder: publicProcedure
    .input(z.object({ parentId: z.string().nullable(), folderIds: z.array(z.string()) }))
    .mutation(async ({ ctx, input }) => {
      const taskIds = await taskIdsOf(ctx.db, 'artifact_folders', input.folderIds)
      await store(ctx.dataRoot).reorderFolders(ctx.db, input)
      signalTasksChanged(taskIds)
    }),

  // --- Subscription ---
  // Fires when any artifact file changes on disk (fs.watch). Replaces the
  // `artifacts:content-changed` IPC broadcast once the renderer cuts over (slice 5).
  onContentChanged: publicProcedure.subscription(() =>
    observable<string>((emit) => {
      const handler = (artifactId: string): void => emit.next(artifactId)
      artifactWatcherEvents.on('content-changed', handler)
      return () => artifactWatcherEvents.off('content-changed', handler)
    })
  )
})

export type ArtifactsRouter = typeof artifactsRouter

/** Where `@slayzone/api` mounts this router; it asserts the slice in its `router.ts`. */
export type ArtifactsMounts = { artifacts: ArtifactsRouter }
