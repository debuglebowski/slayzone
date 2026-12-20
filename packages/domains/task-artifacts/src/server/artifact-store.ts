import path from 'node:path'
import {
  existsSync,
  readFileSync,
  rmSync,
  statSync,
  mkdtempSync,
  writeFileSync,
  mkdirSync
} from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import type { SlayzoneDb } from '@slayzone/platform'
import type {
  CreateArtifactInput,
  UpdateArtifactInput,
  TaskArtifact,
  RenderMode,
  ArtifactFolder,
  CreateArtifactFolderInput,
  UpdateArtifactFolderInput
} from '@slayzone/task-contracts'
import type {
  AuthorContext,
  VersionRef,
  ArtifactVersion,
  ArtifactReadSource,
  ArtifactReadSpec,
  DiffResult,
  PruneReport
} from '../shared'
import type { ChatUploadPart } from '../shared/chat-upload'
import type { ArtifactSearchOptions, ArtifactSearchReport } from './search'
// Pure node:fs/crypto path math — the blob PATH for a content hash, so a caller
// can stream a version's bytes off disk instead of hauling them through the
// worker boundary as a utf-8 string.
import { BlobStore } from './blob-store'
import { readArtifactTextFile } from './text-content'
import { ARTIFACT_TEXT_MAX_BYTES, type ArtifactTextRead } from '../shared/text-read'
import { VersionError } from './errors'
import { isErasureDoneOrCompacting } from '@slayzone/content-erasure'
import { eraseContent } from '@slayzone/content-erasure/server'
import { cleanupTaskWorkingCopies, workingCopyJournalDir } from './working-copy'
import {
  artifactFilePathIn,
  artifactsDirOf,
  artifactTaskDir
} from '@slayzone/task/server/artifact-paths'
// Loads the TxnRegistry augmentation that types this file's `db.namedTxn` calls.
import type {} from './artifact-store-txns'

/**
 * Blobs whose whole-file hash check passed, by path → the file's stamp then
 * (device:inode:size:mtime:ctime). A download's first piece checks the blob; asking for that first
 * piece again must not re-hash a multi-GB blob every time. A changed file (damaged,
 * replaced) has a new stamp and is checked again. Bounded: oldest forgotten first.
 */
const verifiedBlobs = new Map<string, string>()
const VERIFIED_BLOBS_MAX = 1024

/** The blob's content matches its hash: checked once per unchanged file. */
async function blobIntact(
  blobs: BlobStore,
  hash: string,
  handle: FileHandle,
  identity: string
): Promise<boolean> {
  const file = blobs.blobPath(hash)
  if (verifiedBlobs.get(file) === identity) return true
  verifiedBlobs.delete(file)
  return blobs.verifyAsync(hash, handle)
}

/** Publish only after hashing, reading and the final descriptor identity check succeed. */
function cacheVerifiedBlob(file: string, identity: string): void {
  if (verifiedBlobs.get(file) === identity) return
  verifiedBlobs.delete(file)
  verifiedBlobs.set(file, identity)
  if (verifiedBlobs.size > VERIFIED_BLOBS_MAX) {
    const oldest = verifiedBlobs.keys().next().value
    if (oldest !== undefined) verifiedBlobs.delete(oldest)
  }
}

// Electron-free artifact store. Single implementation behind both the IPC handlers
// (../main/handlers.ts) and the tRPC `artifacts` router. Disk reads + the worker
// `namedTxn` calls live here; callers add their own post-mutation notification
// (`onMutation` for IPC). `dataDir` is the app data root (`<ROOT>/storage` via
// `app.getPath('userData')` for IPC, `ctx.dataRoot` for tRPC — aligned via
// `app.setPath('userData', dataRoot)` at boot). The binary upload/download flows
// run here too (uploads are pure fs+worker; the Electron *dialog* orchestration
// stays in the IPC handlers / router; the folder-tree helpers they share live in
// `@slayzone/task/server`). The worker half of these calls is `./artifact-store-txns.ts`.

export function parseArtifact(row: Record<string, unknown> | undefined): TaskArtifact | null {
  if (!row) return null
  return {
    id: row.id as string,
    task_id: row.task_id as string,
    owner_kind: row.owner_kind === 'view' ? 'view' : 'task',
    folder_id: (row.folder_id as string) ?? null,
    title: row.title as string,
    render_mode: (row.render_mode as RenderMode) ?? null,
    view_mode: (row.view_mode as string) ?? null,
    readability_override: (row.readability_override as 'compact' | 'normal' | null) ?? null,
    width_override: (row.width_override as 'narrow' | 'wide' | null) ?? null,
    zoom_pct: (row.zoom_pct as number | null) ?? null,
    html_theme_override: (row.html_theme_override as 'light' | 'dark' | null) ?? null,
    language: (row.language as string) ?? null,
    order: row.order as number,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
    current_version_id: (row.current_version_id as string) ?? null
  }
}

export function parseFolder(row: Record<string, unknown> | undefined): ArtifactFolder | null {
  if (!row) return null
  return {
    id: row.id as string,
    task_id: row.task_id as string,
    owner_kind: row.owner_kind === 'view' ? 'view' : 'task',
    parent_id: (row.parent_id as string) ?? null,
    name: row.name as string,
    order: row.order as number,
    created_at: row.created_at as string
  }
}

export type ArtifactStore = ReturnType<typeof createArtifactStore> & {
  /** Only the hub's computer-backed store can relay pieces to the agent. */
  uploadChatChunk?: (part: ChatUploadPart) => Promise<TaskArtifact | null>
}

export function createArtifactStore(dataDir: string) {
  const artifactsDir = artifactsDirOf(dataDir)

  /** The one create; `stagedPath` only from {@link createArtifactFromStagedFile}. */
  async function createRow(
    db: SlayzoneDb,
    data: CreateArtifactInput,
    stagedPath: string | undefined
  ): Promise<TaskArtifact | null> {
    return parseArtifact(
      await db.namedTxn('task-artifacts:create', {
        dataDir,
        taskId: data.taskId,
        folderId: data.folderId ?? null,
        title: data.title,
        renderMode: data.renderMode ?? null,
        language: data.language ?? null,
        content: data.content ?? '',
        sourcePath: stagedPath
      })
    )
  }

  function getArtifactFilePath(taskId: string, artifactId: string, title: string): string {
    return artifactFilePathIn(artifactsDir, taskId, artifactId, title)
  }

  // Fallback to pre-v127 path for users where the boot-time disk migration silently
  // failed (permission/FS errors). Belt-and-suspenders — read on every miss, don't mutate.
  function getLegacyArtifactFilePath(taskId: string, artifactId: string, title: string): string {
    return artifactFilePathIn(path.join(dataDir, 'assets'), taskId, artifactId, title)
  }

  async function getRow(db: SlayzoneDb, id: string): Promise<Record<string, unknown> | undefined> {
    if (existsSync(workingCopyJournalDir(dataDir)))
      await db.namedTxn('task-artifacts:files:recover', { dataDir })
    return (await db.prepare('SELECT * FROM task_artifacts WHERE id = ?').get(id)) as
      | Record<string, unknown>
      | undefined
  }

  return {
    artifactsDir,
    getArtifactFilePath,

    async listArtifactsByTask(db: SlayzoneDb, taskId: string): Promise<TaskArtifact[]> {
      const rows = (await db
        .prepare(
          'SELECT * FROM task_artifacts WHERE task_id = ? ORDER BY "order" ASC, created_at ASC'
        )
        .all(taskId)) as Record<string, unknown>[]
      return rows.map(parseArtifact).filter(Boolean) as TaskArtifact[]
    },

    async getArtifact(db: SlayzoneDb, id: string): Promise<TaskArtifact | null> {
      return parseArtifact(await getRow(db, id))
    },

    /**
     * The artifacts a reference (`artifact:<id or prefix>`, `@slayzone/refs`) may name: the
     * one with that exact id first, then up to one more the prefix matches. One row back
     * names it; two is ambiguous. `ref` is a lowercase hex id or prefix (the router checks).
     */
    async resolveArtifactRef(db: SlayzoneDb, ref: string): Promise<TaskArtifact[]> {
      const rows = (await db
        .prepare(
          `SELECT * FROM task_artifacts WHERE id LIKE ? || '%' ORDER BY (id = ?) DESC, id LIMIT 2`
        )
        .all(ref, ref)) as Record<string, unknown>[]
      return rows.map(parseArtifact).filter(Boolean) as TaskArtifact[]
    },

    /** A new artifact from `content`. Takes no path: a client-named one is how the
     *  hub was made to read any file on its disk (round-8 P1). */
    async createArtifact(db: SlayzoneDb, data: CreateArtifactInput): Promise<TaskArtifact | null> {
      return createRow(db, data, undefined)
    },

    /**
     * {@link createArtifact} with the initial bytes copied from `stagedPath` — the
     * binary-safe alternative to `content` (a PNG/PDF is not utf-8-encoded). Only for
     * a file the HUB staged itself: the REST create route streams the request body to
     * a temp file. Never a client-named path.
     */
    async createArtifactFromStagedFile(
      db: SlayzoneDb,
      data: CreateArtifactInput,
      stagedPath: string
    ): Promise<TaskArtifact | null> {
      return createRow(db, data, stagedPath)
    },

    async updateArtifact(
      db: SlayzoneDb,
      data: UpdateArtifactInput & { mutateVersion?: boolean }
    ): Promise<TaskArtifact | null> {
      // Mirror the original `data.x !== undefined` checks: only forward keys the caller
      // actually provided so the worker rebuilds the same SET clause.
      const setKeys: string[] = []
      for (const key of [
        'title',
        'folderId',
        'renderMode',
        'viewMode',
        'readabilityOverride',
        'widthOverride',
        'zoomPct',
        'htmlThemeOverride',
        'language',
        'content'
      ] as const) {
        if (data[key] !== undefined) setKeys.push(key)
      }
      const row = await db.namedTxn('task-artifacts:update', {
        dataDir,
        id: data.id,
        mutateVersion: data.mutateVersion,
        title: data.title,
        folderId: data.folderId,
        renderMode: data.renderMode,
        viewMode: data.viewMode,
        readabilityOverride: data.readabilityOverride,
        widthOverride: data.widthOverride,
        zoomPct: data.zoomPct,
        htmlThemeOverride: data.htmlThemeOverride,
        language: data.language,
        content: data.content,
        setKeys
      })
      if (row === null) return null
      return parseArtifact(row ?? undefined)
    },

    async deleteArtifact(db: SlayzoneDb, id: string): Promise<boolean> {
      const existing = await getRow(db, id)
      if (!existing) return false
      const report = await eraseContent(db, dataDir, { kind: 'artifacts', ids: [id] })
      // A scheduled database compaction is not a failure: it completes the job later.
      if (!isErasureDoneOrCompacting(report))
        throw new Error(`Deletion is incomplete. Cleanup will retry. Operation ${report.id}`)
      return true
    },

    async reorderArtifacts(
      db: SlayzoneDb,
      data: string[] | { folderId: string | null; artifactIds: string[] }
    ): Promise<void> {
      const artifactIds = Array.isArray(data) ? data : data.artifactIds
      await db.batchTxn(
        artifactIds.map((id, index) => ({
          type: 'run',
          sql: 'UPDATE task_artifacts SET "order" = ? WHERE id = ?',
          params: [index, id]
        }))
      )
    },

    async readArtifactContent(db: SlayzoneDb, id: string): Promise<string | null> {
      const existing = await getRow(db, id)
      if (!existing) return null
      const filePath = getArtifactFilePath(existing.task_id as string, id, existing.title as string)
      if (existsSync(filePath)) return readFileSync(filePath, 'utf-8')
      const legacyPath = getLegacyArtifactFilePath(
        existing.task_id as string,
        id,
        existing.title as string
      )
      if (existsSync(legacyPath)) return readFileSync(legacyPath, 'utf-8')
      // No working file on disk (e.g. artifacts created via `slay artifacts write`,
      // which only persists blobs — no materialized working copy). Fall back to the
      // CURRENT version's blob so content still loads. Returns '' only when the
      // artifact genuinely has no version yet.
      if (existing.current_version_id != null) {
        try {
          return await this.readArtifactVersion(db, { artifactId: id, versionRef: 'current' })
        } catch {
          return ''
        }
      }
      return ''
    },

    /**
     * The artifact for the in-app text editor: its text, or why it is not shown as
     * text (binary, or over the size cap — then it is not read at all). Same source
     * order as `readArtifactContent`: the working file, the legacy file, then the
     * current version's blob. An artifact with no content yet is empty text.
     */
    async readArtifactText(
      db: SlayzoneDb,
      id: string,
      maxBytes: number = ARTIFACT_TEXT_MAX_BYTES
    ): Promise<ArtifactTextRead | null> {
      const existing = await getRow(db, id)
      if (!existing) return null
      const taskId = existing.task_id as string
      const title = existing.title as string
      const filePath = getArtifactFilePath(taskId, id, title)
      if (existsSync(filePath)) return readArtifactTextFile(filePath, maxBytes)
      const legacyPath = getLegacyArtifactFilePath(taskId, id, title)
      if (existsSync(legacyPath)) return readArtifactTextFile(legacyPath, maxBytes)
      if (existing.current_version_id != null) {
        try {
          const { blobPath } = await this.resolveArtifactVersion(db, {
            artifactId: id,
            versionRef: 'current'
          })
          if (blobPath && existsSync(blobPath)) return readArtifactTextFile(blobPath, maxBytes)
        } catch {
          // Unreadable version: empty text, as readArtifactContent.
        }
      }
      return { kind: 'text', content: '', size: 0 }
    },

    async getArtifactPath(db: SlayzoneDb, id: string): Promise<string | null> {
      const existing = await getRow(db, id)
      if (!existing) return null
      return getArtifactFilePath(existing.task_id as string, id, existing.title as string)
    },

    async getArtifactMtime(db: SlayzoneDb, id: string): Promise<number | null> {
      const existing = await getRow(db, id)
      if (!existing) return null
      const filePath = getArtifactFilePath(existing.task_id as string, id, existing.title as string)
      try {
        return statSync(filePath).mtimeMs
      } catch {
        return null
      }
    },

    async uploadArtifact(
      db: SlayzoneDb,
      data: { taskId: string; sourcePath: string; title?: string }
    ): Promise<TaskArtifact | null> {
      const row = await db.namedTxn('task-artifacts:upload', {
        dataDir,
        taskId: data.taskId,
        sourcePath: data.sourcePath,
        title: data.title ?? path.basename(data.sourcePath)
      })
      return parseArtifact(row)
    },

    async copyArtifacts(
      db: SlayzoneDb,
      data: { artifactIds: string[]; destTaskId: string; destFolderId: string | null }
    ): Promise<TaskArtifact[]> {
      const result: TaskArtifact[] = []
      for (const id of data.artifactIds) {
        const a = await this.getArtifact(db, id)
        if (!a) throw new Error('Artifact not found')
        const copy = await this.uploadArtifactBlob(db, {
          taskId: data.destTaskId,
          folderId: data.destFolderId,
          title: a.title,
          bytes: await this.readArtifactBytes(db, id)
        })
        if (copy) result.push(copy)
      }
      return result
    },

    /**
     * Moves entries (artifacts, and folders with their subtrees) from
     * `sourceTaskId` to `destTaskId`, keeping ids, versions and working copies.
     * Retrying a partly applied move completes it. Returns the entries moved now.
     */
    async moveArtifacts(
      db: SlayzoneDb,
      data: {
        artifactIds: string[]
        folderIds: string[]
        sourceTaskId: string
        destTaskId: string
        destFolderId: string | null
      }
    ): Promise<{ artifacts: TaskArtifact[]; folders: ArtifactFolder[] }> {
      const result = await db.namedTxn('task-artifacts:move', { dataDir, ...data })
      return {
        artifacts: result.artifacts.map(parseArtifact).filter(Boolean) as TaskArtifact[],
        folders: result.folders.map(parseFolder).filter(Boolean) as ArtifactFolder[]
      }
    },

    async pasteArtifactFiles(
      db: SlayzoneDb,
      data: { sourcePaths: string[]; destTaskId: string; destFolderId: string | null }
    ): Promise<TaskArtifact[]> {
      const rows = await db.namedTxn('task-artifacts:pasteFiles', {
        dataDir,
        sourcePaths: data.sourcePaths,
        destTaskId: data.destTaskId,
        destFolderId: data.destFolderId
      })
      return rows.map(parseArtifact).filter(Boolean) as TaskArtifact[]
    },

    async uploadArtifactBlob(
      db: SlayzoneDb,
      data: {
        taskId: string
        title: string
        bytes: Uint8Array
        folderId?: string | null
        chatTabId?: string
        operationId?: string
      }
    ): Promise<TaskArtifact | null> {
      const row = await db.namedTxn('task-artifacts:uploadBlob', {
        dataDir,
        taskId: data.taskId,
        title: data.title,
        bytes: data.bytes,
        folderId: data.folderId ?? null
      })
      return parseArtifact(row)
    },

    async uploadArtifactDir(
      db: SlayzoneDb,
      data: { taskId: string; dirPath: string; parentFolderId: string | null }
    ): Promise<{ folders: ArtifactFolder[]; artifacts: TaskArtifact[] }> {
      const result = await db.namedTxn('task-artifacts:uploadDir', {
        dataDir,
        taskId: data.taskId,
        dirPath: data.dirPath,
        parentFolderId: data.parentFolderId
      })
      return {
        folders: result.folders.map(parseFolder).filter(Boolean) as ArtifactFolder[],
        artifacts: result.artifacts.map(parseArtifact).filter(Boolean) as TaskArtifact[]
      }
    },

    /** Removes `<artifactsDir>/<taskId>` only; any other id is refused (`UnsafePathError`). */
    cleanupTaskArtifacts(taskId: string): void {
      const taskDir = artifactTaskDir(artifactsDir, taskId)
      if (existsSync(taskDir)) rmSync(taskDir, { recursive: true, force: true })
      cleanupTaskWorkingCopies(dataDir, taskId)
    },

    // --- Versions ---
    // The version helpers (./mutations, ./resolve, …) operate on a synchronous
    // better-sqlite3 db + `TxnRunner`, so they run inside the DB worker via `namedTxn`
    // (see ./artifact-store-txns.ts). Each named txn re-formats `VersionError` into a
    // serializable `[CODE] message` string before crossing the worker boundary.

    listArtifactVersions(
      db: SlayzoneDb,
      data: { artifactId: string; limit?: number; offset?: number }
    ): Promise<ArtifactVersion[]> {
      // Worker DB boundary erases types (TxnResult registry not merged in this
      // compilation); assert the known row shape here so consumers stay typed.
      return db.namedTxn('task-artifacts:versions:list', {
        artifactId: data.artifactId,
        limit: data.limit,
        offset: data.offset
      }) as Promise<ArtifactVersion[]>
    },

    readArtifactVersion(
      db: SlayzoneDb,
      data: { artifactId: string; versionRef: VersionRef }
    ): Promise<string> {
      return db.namedTxn('task-artifacts:versions:read', {
        dataDir,
        artifactId: data.artifactId,
        versionRef: data.versionRef
      }) as Promise<string>
    },

    /**
     * Resolve a version REF to its row WITHOUT reading bytes, and the on-disk
     * path of its blob.
     *
     * The binary-safe counterpart to `readArtifactVersion`, which returns a
     * utf-8 STRING (right for the renderer's text editor, corrupting for an
     * image/pdf version). A caller needing exact bytes streams `blobPath` — the
     * bytes never enter the process. Used by the REST version-content route
     * behind `slay tasks artifacts versions read`.
     */
    async resolveArtifactVersion(
      db: SlayzoneDb,
      data: { artifactId: string; versionRef: VersionRef }
    ): Promise<{ version: ArtifactVersion; blobPath: string | null; bytes?: Uint8Array }> {
      const version = (await db.namedTxn('task-artifacts:versions:resolve', {
        artifactId: data.artifactId,
        versionRef: data.versionRef
      })) as ArtifactVersion
      const blobs = new BlobStore(dataDir)
      // Resolved paths may be streamed by REST without another storage-layer read.
      if (!(await blobs.verifyAsync(version.content_hash)))
        throw new VersionError('BLOB_HASH_MISMATCH', 'Artifact version hash integrity check failed')
      return { version, blobPath: blobs.blobPath(version.content_hash) }
    },

    async readArtifactBytes(
      db: SlayzoneDb,
      id: string,
      versionRef: VersionRef = 'current'
    ): Promise<Uint8Array> {
      if (versionRef === 'current') {
        const path = await this.getArtifactPath(db, id)
        if (path && existsSync(path)) return readFileSync(path)
      }
      const { version } = await this.resolveArtifactVersion(db, { artifactId: id, versionRef })
      return new BlobStore(dataDir).read(version.content_hash)
    },

    /**
     * Up to `length` bytes of the artifact's current content from `offset`, and its
     * total size: a download reads in bounded pieces, so no message or string ever
     * holds a whole (possibly multi-GB) file. Null only when there is no such
     * artifact or it has neither a working file nor a version; any other failure
     * (unreadable file, damaged blob) throws, so a client never mistakes it for a
     * missing file. A blob's hash is checked on the first piece, not on every one.
     *
     * `version` names the exact content the piece came from — `blob:<hash>`, or the
     * working file's inode, size and nanosecond mtime — so a client reading several
     * pieces can refuse to stitch pieces of different versions. A file that changes
     * while this one piece is read throws instead of returning a mixed piece.
     */
    async readArtifactBytesRange(
      db: SlayzoneDb,
      id: string,
      offset: number,
      length: number
    ): Promise<{ bytes: Uint8Array; size: number; version: string } | null> {
      const row = await getRow(db, id)
      if (!row) return null
      const taskId = row.task_id as string,
        title = row.title as string
      let file = [
        getArtifactFilePath(taskId, id, title),
        getLegacyArtifactFilePath(taskId, id, title)
      ].find((p) => existsSync(p))
      let blobVersion: string | null = null
      let blob: { store: BlobStore; hash: string } | undefined
      if (!file) {
        if (row.current_version_id == null) return null
        const version = (await db.namedTxn('task-artifacts:versions:resolve', {
          artifactId: id,
          versionRef: 'current'
        })) as ArtifactVersion
        const blobs = new BlobStore(dataDir)
        if (offset === 0) blobs.restoreDeleted(version.content_hash)
        file = blobs.blobPath(version.content_hash)
        blobVersion = `blob:${version.content_hash}`
        blob = { store: blobs, hash: version.content_hash }
      }
      const handle = await open(file, 'r')
      const stamp = async () => {
        const st = await handle.stat({ bigint: true })
        const identity = `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`
        return {
          size: Number(st.size),
          identity,
          // A blob is named by its hash, but its FILE can still be replaced (hub-disk
          // tampering, restore): the stamp makes that a different version, so a
          // download spanning the change is refused instead of spliced.
          version: `${blobVersion ?? 'file'}:${identity}`
        }
      }
      return stamp()
        .then(async (before) => {
          if (
            offset === 0 &&
            blob &&
            !(await blobIntact(blob.store, blob.hash, handle, before.identity))
          )
            throw new VersionError(
              'BLOB_HASH_MISMATCH',
              'Artifact version hash integrity check failed'
            )
          const want = Math.max(0, Math.min(length, before.size - offset))
          const bytes = Buffer.alloc(want)
          let read = 0
          while (read < want) {
            const { bytesRead } = await handle.read(
              bytes,
              read,
              Math.min(256 * 1024, want - read),
              offset + read
            )
            if (bytesRead === 0) break
            read += bytesRead
          }
          if ((await stamp()).identity !== before.identity)
            throw new Error('The artifact changed while it was being read')
          if (offset === 0 && blob)
            cacheVerifiedBlob(blob.store.blobPath(blob.hash), before.identity)
          return {
            bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, read),
            size: before.size,
            version: before.version
          }
        })
        .finally(() => handle.close())
    },

    /**
     * WHERE `spec`'s bytes are, read nothing — what a ranged reader pages. Chosen
     * exactly as the whole read it pages chooses (see {@link ArtifactReadSpec}),
     * with the same errors; a version's blob is not hashed here (the reader
     * verifies the bytes it streams against the version's hash).
     */
    async resolveArtifactReadSource(
      db: SlayzoneDb,
      artifactId: string,
      spec: ArtifactReadSpec
    ): Promise<ArtifactReadSource> {
      const blobs = new BlobStore(dataDir)
      /** As `BlobStore.read`: a blob staged for GC is restored first; a missing one fails alike. */
      const present = (version: ArtifactVersion): boolean => {
        blobs.restoreDeleted(version.content_hash)
        return existsSync(blobs.blobPath(version.content_hash))
      }
      const blob = (version: ArtifactVersion): ArtifactReadSource => {
        if (!present(version))
          throw new VersionError('BLOB_MISSING', `Blob not found: ${version.content_hash}`, {
            hash: version.content_hash
          })
        return { kind: 'blob', path: blobs.blobPath(version.content_hash), version }
      }
      const resolve = (versionRef: VersionRef) =>
        db.namedTxn('task-artifacts:versions:resolve', {
          artifactId,
          versionRef
        }) as Promise<ArtifactVersion>
      switch (spec.kind) {
        case 'bytes': {
          const p = await this.getArtifactPath(db, artifactId)
          if (p && existsSync(p)) return { kind: 'file', path: p }
          return blob(await resolve('current'))
        }
        case 'content': {
          const existing = await getRow(db, artifactId)
          if (!existing) return { kind: 'missing' }
          const filePath = getArtifactFilePath(
            existing.task_id as string,
            artifactId,
            existing.title as string
          )
          if (existsSync(filePath)) return { kind: 'file', path: filePath }
          const legacyPath = getLegacyArtifactFilePath(
            existing.task_id as string,
            artifactId,
            existing.title as string
          )
          if (existsSync(legacyPath)) return { kind: 'file', path: legacyPath }
          if (existing.current_version_id == null) return { kind: 'empty' }
          // The whole read answers '' whenever reading the current version fails: no
          // such version, its blob missing (here) or corrupt (the ranged reader checks
          // the hash on its first range).
          return resolve('current').then(
            (version): ArtifactReadSource =>
              present(version)
                ? { kind: 'blob', path: blobs.blobPath(version.content_hash), version }
                : { kind: 'empty' },
            (): ArtifactReadSource => ({ kind: 'empty' })
          )
        }
        case 'version':
          return blob(await resolve(spec.ref))
        case 'currentVersion': {
          const current = await this.getCurrentArtifactVersion(db, { artifactId })
          if (!current) throw new Error('[NOT_FOUND] No current version to compare against')
          return blob(current)
        }
      }
    },

    /** The current (HEAD) version row, or null when the artifact has none. */
    getCurrentArtifactVersion(
      db: SlayzoneDb,
      data: { artifactId: string }
    ): Promise<ArtifactVersion | null> {
      return db.namedTxn('task-artifacts:versions:current', {
        artifactId: data.artifactId
      }) as Promise<ArtifactVersion | null>
    },

    createArtifactVersion(
      db: SlayzoneDb,
      data: { artifactId: string; name?: string | null; author?: AuthorContext }
    ): Promise<ArtifactVersion> {
      return db.namedTxn('task-artifacts:versions:create', {
        dataDir,
        artifactId: data.artifactId,
        name: data.name ?? null,
        author: data.author
      }) as Promise<ArtifactVersion>
    },

    /**
     * Replace / append the working copy from a staged FILE and record the result
     * in version history, atomically. Backs `slay tasks artifacts write|append`.
     *
     * `sourcePath`, not a string, for the same reason `createArtifact` grew one:
     * piped stdin can be arbitrary bytes, and a JS string is utf-8.
     */
    async writeArtifactContent(
      db: SlayzoneDb,
      data: {
        artifactId: string
        sourcePath?: string
        bytes?: Uint8Array
        append?: boolean
        mutateCurrent?: boolean
        mutateRef?: VersionRef
        author?: AuthorContext
      }
    ): Promise<{ artifact: TaskArtifact | null; version: ArtifactVersion }> {
      if (!data.sourcePath) {
        if (!data.bytes) throw new Error('Artifact bytes or source path are required')
        mkdirSync(artifactsDir, { recursive: true, mode: 0o700 })
        const temp = mkdtempSync(path.join(artifactsDir, '.write-')),
          sourcePath = path.join(temp, 'content')
        try {
          writeFileSync(sourcePath, data.bytes, { mode: 0o600 })
          return await this.writeArtifactContent(db, { ...data, bytes: undefined, sourcePath })
        } finally {
          rmSync(temp, { recursive: true, force: true })
        }
      }
      const result = (await db.namedTxn('task-artifacts:versions:write', {
        dataDir,
        artifactId: data.artifactId,
        sourcePath: data.sourcePath,
        append: data.append,
        mutateCurrent: data.mutateCurrent,
        mutateRef: data.mutateRef,
        author: data.author
      })) as { artifact: Record<string, unknown> | undefined; version: ArtifactVersion }
      return { artifact: parseArtifact(result.artifact), version: result.version }
    },

    /** Title + current-version-content search. Backs `slay tasks artifacts search`. */
    searchArtifacts(db: SlayzoneDb, data: ArtifactSearchOptions): Promise<ArtifactSearchReport> {
      return db.namedTxn('task-artifacts:search', {
        dataDir,
        ...data
      }) as Promise<ArtifactSearchReport>
    },

    renameArtifactVersion(
      db: SlayzoneDb,
      data: { artifactId: string; versionRef: VersionRef; newName: string | null }
    ): Promise<ArtifactVersion> {
      return db.namedTxn('task-artifacts:versions:rename', {
        artifactId: data.artifactId,
        versionRef: data.versionRef,
        newName: data.newName
      }) as Promise<ArtifactVersion>
    },

    diffArtifactVersions(
      db: SlayzoneDb,
      data: { artifactId: string; a: VersionRef; b?: VersionRef }
    ): Promise<DiffResult> {
      return db.namedTxn('task-artifacts:versions:diff', {
        dataDir,
        artifactId: data.artifactId,
        a: data.a,
        b: data.b
      }) as Promise<DiffResult>
    },

    pruneArtifactVersions(
      db: SlayzoneDb,
      data: {
        artifactId: string
        keepLast?: number
        keepNamed?: boolean
        keepCurrent?: boolean
        dryRun?: boolean
      }
    ): Promise<PruneReport> {
      return db.namedTxn('task-artifacts:versions:prune', {
        dataDir,
        artifactId: data.artifactId,
        keepLast: data.keepLast,
        keepNamed: data.keepNamed,
        keepCurrent: data.keepCurrent,
        dryRun: data.dryRun
      }) as Promise<PruneReport>
    },

    async setCurrentArtifactVersion(
      db: SlayzoneDb,
      data: { artifactId: string; versionRef: VersionRef }
    ): Promise<ArtifactVersion> {
      // The worker switches the current pointer AND flushes the version's bytes back to
      // the artifact's on-disk file; it returns the version row.
      const result = (await db.namedTxn('task-artifacts:versions:setCurrent', {
        dataDir,
        artifactId: data.artifactId,
        versionRef: data.versionRef
      })) as { version: ArtifactVersion }
      return result.version
    },

    // --- Folders ---

    async listFoldersByTask(db: SlayzoneDb, taskId: string): Promise<ArtifactFolder[]> {
      const rows = (await db
        .prepare(
          'SELECT * FROM artifact_folders WHERE task_id = ? ORDER BY "order" ASC, created_at ASC'
        )
        .all(taskId)) as Record<string, unknown>[]
      return rows.map(parseFolder).filter(Boolean) as ArtifactFolder[]
    },

    async getOrCreateFolderByName(
      db: SlayzoneDb,
      data: { taskId: string; name: string }
    ): Promise<ArtifactFolder | null> {
      const row = await db.namedTxn('task-artifacts:folders:getOrCreateByName', {
        taskId: data.taskId,
        name: data.name
      })
      return parseFolder(row)
    },

    async createFolder(
      db: SlayzoneDb,
      data: CreateArtifactFolderInput
    ): Promise<ArtifactFolder | null> {
      const row = await db.namedTxn('task-artifacts:folders:create', {
        taskId: data.taskId,
        parentId: data.parentId ?? null,
        name: data.name
      })
      return parseFolder(row)
    },

    async updateFolder(
      db: SlayzoneDb,
      data: UpdateArtifactFolderInput
    ): Promise<ArtifactFolder | null> {
      const existing = (await db
        .prepare('SELECT * FROM artifact_folders WHERE id = ?')
        .get(data.id)) as Record<string, unknown> | undefined
      if (!existing) return null

      const sets: string[] = []
      const values: unknown[] = []
      if (data.name !== undefined) {
        sets.push('name = ?')
        values.push(data.name)
      }
      if (data.parentId !== undefined) {
        sets.push('parent_id = ?')
        values.push(data.parentId)
      }
      if (sets.length > 0) {
        values.push(data.id)
        await db
          .prepare(`UPDATE artifact_folders SET ${sets.join(', ')} WHERE id = ?`)
          .run(...values)
      }

      const row = (await db.prepare('SELECT * FROM artifact_folders WHERE id = ?').get(data.id)) as
        | Record<string, unknown>
        | undefined
      return parseFolder(row)
    },

    async deleteFolder(db: SlayzoneDb, id: string): Promise<boolean> {
      const existing = (await db.prepare('SELECT * FROM artifact_folders WHERE id = ?').get(id)) as
        | Record<string, unknown>
        | undefined
      if (!existing) return false
      await db.prepare('DELETE FROM artifact_folders WHERE id = ?').run(id)
      return true
    },

    async reorderFolders(
      db: SlayzoneDb,
      data: { parentId: string | null; folderIds: string[] }
    ): Promise<void> {
      await db.batchTxn(
        data.folderIds.map((id, index) => ({
          type: 'run',
          sql: 'UPDATE artifact_folders SET "order" = ? WHERE id = ?',
          params: [index, id]
        }))
      )
    }
  }
}
