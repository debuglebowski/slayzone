import type { Database } from 'better-sqlite3'
import type { TxnSigOf } from '@slayzone/platform'
import path from 'path'
import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { randomUUID } from 'crypto'
import { uniqueName } from '@slayzone/file-editor/shared'
import { assertPathSafeId } from '@slayzone/platform/safe-path'
import { artifactFilePathIn, artifactsDirOf } from '@slayzone/task/server/artifact-paths'
import { BlobStore } from './blob-store'
import { betterSqliteTxn } from './db'
import {
  createVersion,
  saveCurrent,
  setCurrentVersion,
  mutateVersion,
  readVersionContent,
  renameVersion
} from './mutations'
import { listVersions, resolveVersionRef, getCurrentVersion } from './resolve'
import { pruneVersions, gcOrphanBlobs } from './prune'
import { diffVersions } from './diff'
import { searchArtifacts, InvalidSearchRegexError } from './search'
import type { ArtifactSearchOptions, ArtifactSearchReport } from './search'
import { isVersionError } from './errors'
import {
  ensureArtifactBlobPins,
  referencedArtifactBlobHashes,
  hasArtifactBlobLeases,
  requestArtifactBlobGc
} from './blob-pins'
import { ensureWorkingCopySchema, publishWorkingCopy, recoverWorkingCopies } from './working-copy'
import { artifactOwnerKind } from './view-owners-db'
import type { ArtifactVersion, AuthorContext, VersionRef } from '../shared'

/**
 * Named-transaction adapters for task artifacts + their version history.
 *
 * These are the conditional read-modify-write operations that can't be shipped
 * as a static `batchTxn` op list, because they:
 *   - read MAX("order") / look up an existing row, THEN insert based on it, or
 *   - call the `@slayzone/task-artifacts` version helpers, which operate on a
 *     SYNCHRONOUS better-sqlite3 db + `TxnRunner` and must therefore run inside
 *     the DB worker (the async `SlayzoneDb` proxy can't be handed to them).
 *
 * Each function receives the worker's synchronous `db` and owns its own
 * `betterSqliteTxn(db)` where a transaction is needed — the worker does NOT
 * re-wrap. File-system writes (artifact content files + blob store) happen here
 * too, inside the worker, so the row, the on-disk file and the version blob stay
 * consistent. `dataDir` is passed in params (the worker has no Electron
 * `app.getPath`), and `artifactsDir` is derived from it the same way the IPC
 * layer does.
 *
 * Pure: imports only better-sqlite3 types, fs/path/crypto, this domain's own
 * pure version logic, `@slayzone/{task,file-editor}/shared` and the narrow
 * `@slayzone/task/server/artifact-paths` entry — safe to pull into the worker bundle.
 *
 * Returns are kept structured-cloneable (raw rows / version objects / scalars):
 * the IPC layer parses rows via `parseArtifact` / `parseFolder` after the call.
 *
 * The async-side caller is `./artifact-store.ts`. Registered into the worker's
 * txn registry via the narrow `@slayzone/task-artifacts/db` entry.
 */

const uiAuthor: AuthorContext = { type: 'user', id: null }

type Row = Record<string, unknown> | undefined

// `VersionError` thrown in the worker loses its class identity once its message
// crosses the thread boundary (only `err.message` is forwarded). Format the
// renderer-facing `[CODE] message` string here so the contract is preserved.
//
// `InvalidSearchRegexError` rides the same envelope under a synthetic
// `INVALID_REGEX` code: it is likewise a CALLER mistake (a bad `--regex`
// pattern), so the consuming REST route must be able to answer 400 rather than
// 500, and it has no other way to tell the two apart after the message crosses
// the worker boundary.
export function wrapVersionError<T>(fn: () => T): T {
  try {
    return fn()
  } catch (err: unknown) {
    if (isVersionError(err)) {
      throw new Error(`[${err.code}] ${err.message}`)
    }
    if (err instanceof InvalidSearchRegexError) {
      throw new Error(`[INVALID_REGEX] ${err.message}`)
    }
    throw err
  }
}

function artifactFilePath(
  dataDir: string,
  taskId: string,
  artifactId: string,
  title: string
): string {
  return artifactFilePathIn(artifactsDirOf(dataDir), taskId, artifactId, title)
}

function selectArtifact(db: Database, id: string): Row {
  return db.prepare('SELECT * FROM task_artifacts WHERE id = ?').get(id) as Row
}

function selectFolder(db: Database, id: string): Row {
  return db.prepare('SELECT * FROM artifact_folders WHERE id = ?').get(id) as Row
}

/**
 * Insert one artifact or folder row of `row.task_id`'s, the owner id: a task's, or a
 * view's (`artifactOwnerKind`), which the row then says (`owner_kind`). A task's row is
 * written as it always was — a computer's own artifact store has no views and no
 * `owner_kind` column.
 */
function insertOwnedRow(
  db: Database,
  table: 'task_artifacts' | 'artifact_folders',
  row: Record<string, unknown> & { task_id: string }
): void {
  const values =
    artifactOwnerKind(db, row.task_id) === 'view' ? { ...row, owner_kind: 'view' } : row
  const cols = Object.keys(values)
  db.prepare(
    `INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
  ).run(...cols.map((c) => values[c as keyof typeof values]))
}

export interface CreateArtifactTxnParams {
  dataDir: string
  taskId: string
  folderId: string | null
  title: string
  renderMode: string | null
  language: string | null
  content: string
  /**
   * Initial bytes as a FILE on disk, instead of the utf-8 `content` string.
   *
   * `content` cannot carry arbitrary bytes: a PNG or a PDF routed through a
   * JS string is utf-8-decoded, and every invalid sequence becomes U+FFFD. The
   * `slay tasks artifacts create` CLI accepts exactly such input (`--copy-from
   * <binary file>`, piped binary stdin), so its REST route stages the request
   * body to a temp file and names it here. Same row/order/v1-seed logic either
   * way — only the byte source differs. Takes precedence over `content`.
   */
  sourcePath?: string
}

export interface UpdateArtifactTxnParams {
  dataDir: string
  id: string
  mutateVersion?: boolean
  // Only present when the corresponding field is being updated.
  title?: string
  folderId?: string | null
  renderMode?: string | null
  viewMode?: string | null
  readabilityOverride?: 'compact' | 'normal' | null
  widthOverride?: 'narrow' | 'wide' | null
  zoomPct?: number | null
  htmlThemeOverride?: 'light' | 'dark' | null
  language?: string | null
  content?: string
  // Mirrors `'x' in data` checks so we know which optional keys were provided.
  setKeys: string[]
}

export interface UploadArtifactTxnParams {
  dataDir: string
  taskId: string
  sourcePath: string
  title: string
}

export interface PasteFilesTxnParams {
  dataDir: string
  sourcePaths: string[]
  destTaskId: string
  destFolderId: string | null
}

export interface UploadBlobTxnParams {
  dataDir: string
  taskId: string
  title: string
  bytes: Uint8Array
  folderId: string | null
}

export interface UploadDirTxnParams {
  dataDir: string
  taskId: string
  dirPath: string
  parentFolderId: string | null
}

export interface VersionsListTxnParams {
  artifactId: string
  limit?: number
  offset?: number
}

export interface VersionsReadTxnParams {
  dataDir: string
  artifactId: string
  versionRef: VersionRef
}

export interface VersionsCreateTxnParams {
  dataDir: string
  artifactId: string
  name?: string | null
  /**
   * Who authored this version. Absent → the UI author (`{ type: 'user', id: null
   * }`), which is what every in-app call means. The REST route forwards the
   * CLI's own `cliAuthor()` here, so a version created by `slay tasks artifacts
   * versions create` inside an agent terminal is still attributed to that agent
   * — the hub cannot read the caller's `SLAYZONE_AGENT_ID`.
   */
  author?: AuthorContext
}

export interface VersionsRenameTxnParams {
  artifactId: string
  versionRef: VersionRef
  newName: string | null
}

/** Resolve a version REF to its row, without reading its bytes. */
export interface VersionsResolveTxnParams {
  artifactId: string
  versionRef: VersionRef
}

export interface VersionsDiffTxnParams {
  dataDir: string
  artifactId: string
  a: VersionRef
  b?: VersionRef
}

export interface VersionsPruneTxnParams {
  dataDir: string
  artifactId: string
  keepLast?: number
  keepNamed?: boolean
  keepCurrent?: boolean
  dryRun?: boolean
}

export interface VersionsSetCurrentTxnParams {
  dataDir: string
  artifactId: string
  versionRef: VersionRef
}

/**
 * Replace / append the artifact's working copy AND record the result in version
 * history, atomically, from a FILE on disk.
 *
 * `sourcePath`, never a `content` string: `slay tasks artifacts write|append`
 * pipes arbitrary stdin, which can be a PNG or a tarball. Bytes that are not
 * valid utf-8 survive a file copy and do not survive a JS string (every invalid
 * sequence becomes U+FFFD), so the REST route stages the request body to a temp
 * file and names it here — the same shape the streamed create/upload routes use.
 *
 * The three version modes mirror the CLI's `--mutate-version` flag exactly:
 *   - absent          → `createVersion`  (new row, dedup on unchanged content)
 *   - bare (`true`)   → `saveCurrent`    (autosave; auto-branches when locked)
 *   - with a ref      → `mutateVersion`  (lock bypass, target rewritten in place)
 */
export interface VersionsWriteTxnParams {
  dataDir: string
  artifactId: string
  /** Staged file holding the bytes to write (or, for append, to add). */
  sourcePath: string
  /** Append to the existing working copy instead of replacing it. */
  append?: boolean
  /** Bare `--mutate-version`: autosave onto current. */
  mutateCurrent?: boolean
  /** `--mutate-version <ref>`: rewrite that version in place. */
  mutateRef?: VersionRef
  author?: AuthorContext
}

export interface VersionsSearchTxnParams extends Omit<ArtifactSearchOptions, 'query'> {
  dataDir: string
  query: string
}

export interface MoveTxnParams {
  dataDir: string
  /** Artifacts moved on their own (into `destFolderId`). */
  artifactIds: string[]
  /** Folders moved with their whole subtree (into `destFolderId`). */
  folderIds: string[]
  sourceTaskId: string
  destTaskId: string
  destFolderId: string | null
}

export interface FolderCreateTxnParams {
  taskId: string
  parentId: string | null
  name: string
}

export interface FolderGetOrCreateTxnParams {
  taskId: string
  name: string
}

const implementations = {
  'task-artifacts:blobs:collect': (
    db: Database,
    p: { dataDir: string }
  ): { deletedBlobs: number; deferred: boolean; generation: number } => {
    requestArtifactBlobGc(db)
    const generation = (
      db.prepare('SELECT version FROM artifact_blob_gc_generation WHERE id=1').get() as {
        version: number
      }
    ).version
    if (hasArtifactBlobLeases(db)) return { deletedBlobs: 0, deferred: true, generation }
    const blobs = new BlobStore(p.dataDir)
    blobs.collectStaging()
    return { deletedBlobs: gcOrphanBlobs(db, blobs), deferred: false, generation }
  },
  'task-artifacts:files:recover': (_db: Database, _p: { dataDir: string }): null => null,
  'task-artifacts:create': (db: Database, p: CreateArtifactTxnParams): Row => {
    assertPathSafeId(p.taskId, 'taskId')
    const blobStore = new BlobStore(p.dataDir)
    const versionTxn = betterSqliteTxn(db)
    const id = randomUUID()
    const folderId = p.folderId ?? null
    const maxOrder =
      (
        db
          .prepare(
            folderId
              ? 'SELECT MAX("order") as m FROM task_artifacts WHERE task_id = ? AND folder_id = ?'
              : 'SELECT MAX("order") as m FROM task_artifacts WHERE task_id = ? AND folder_id IS NULL'
          )
          .get(...(folderId ? [p.taskId, folderId] : [p.taskId])) as { m: number | null }
      ).m ?? -1

    insertOwnedRow(db, 'task_artifacts', {
      id,
      task_id: p.taskId,
      folder_id: folderId,
      title: p.title,
      render_mode: p.renderMode ?? null,
      language: p.language ?? null,
      order: maxOrder + 1
    })

    const initialBytes = p.sourcePath
      ? readFileSync(p.sourcePath)
      : Buffer.from(p.content ?? '', 'utf-8')

    // Seed v1 for the new artifact.
    createVersion(db, versionTxn, blobStore, {
      artifactId: id,
      bytes: initialBytes,
      author: uiAuthor
    })
    publishWorkingCopy(
      db,
      p.dataDir,
      { taskId: p.taskId, artifactId: id, previousTitle: p.title, title: p.title },
      initialBytes
    )

    return selectArtifact(db, id)
  },

  'task-artifacts:update': (db: Database, p: UpdateArtifactTxnParams): Row | null => {
    const blobStore = new BlobStore(p.dataDir)
    const versionTxn = betterSqliteTxn(db)
    const existing = selectArtifact(db, p.id)
    if (!existing) return null

    const has = (k: string): boolean => p.setKeys.includes(k)

    const sets: string[] = []
    const values: unknown[] = []
    if (has('title')) {
      sets.push('title = ?')
      values.push(p.title)
    }
    if (has('folderId')) {
      sets.push('folder_id = ?')
      values.push(p.folderId)
    }
    if (has('renderMode')) {
      sets.push('render_mode = ?')
      values.push(p.renderMode)
    }
    if (has('viewMode')) {
      sets.push('view_mode = ?')
      values.push(p.viewMode)
    }
    if (has('readabilityOverride')) {
      sets.push('readability_override = ?')
      values.push(p.readabilityOverride)
    }
    if (has('widthOverride')) {
      sets.push('width_override = ?')
      values.push(p.widthOverride)
    }
    if (has('zoomPct')) {
      sets.push('zoom_pct = ?')
      values.push(p.zoomPct)
    }
    if (has('htmlThemeOverride')) {
      sets.push('html_theme_override = ?')
      values.push(p.htmlThemeOverride)
    }
    if (has('language')) {
      sets.push('language = ?')
      values.push(p.language)
    }
    if (sets.length > 0) {
      sets.push("updated_at = datetime('now')")
      values.push(p.id)
      db.prepare(`UPDATE task_artifacts SET ${sets.join(', ')} WHERE id = ?`).run(...values)
    }

    const taskId = existing.task_id as string
    const oldTitle = existing.title as string
    const newTitle = has('title') ? (p.title as string) : oldTitle

    // UI autosave: `saveCurrent` mutates current in place when mutable
    // (tip + unnamed) or auto-branches when locked. Explicit "Create
    // version" still uses `createVersion` to always create a row.
    if (has('content')) {
      const bytes = Buffer.from(p.content as string, 'utf-8')
      if (p.mutateVersion) {
        saveCurrent(db, versionTxn, blobStore, { artifactId: p.id, bytes, author: uiAuthor })
      } else {
        createVersion(db, versionTxn, blobStore, { artifactId: p.id, bytes, author: uiAuthor })
      }
      publishWorkingCopy(
        db,
        p.dataDir,
        { taskId, artifactId: p.id, previousTitle: oldTitle, title: newTitle },
        bytes
      )
    } else if (
      artifactFilePath(p.dataDir, taskId, p.id, oldTitle) !==
      artifactFilePath(p.dataDir, taskId, p.id, newTitle)
    ) {
      const oldPath = artifactFilePath(p.dataDir, taskId, p.id, oldTitle)
      if (existsSync(oldPath))
        publishWorkingCopy(
          db,
          p.dataDir,
          { taskId, artifactId: p.id, previousTitle: oldTitle, title: newTitle },
          { sourcePath: oldPath }
        )
    }

    return selectArtifact(db, p.id)
  },

  'task-artifacts:upload': (db: Database, p: UploadArtifactTxnParams): Row => {
    assertPathSafeId(p.taskId, 'taskId')
    const blobStore = new BlobStore(p.dataDir)
    const versionTxn = betterSqliteTxn(db)
    const id = randomUUID()
    const title = p.title
    const maxOrder =
      (
        db
          .prepare('SELECT MAX("order") as m FROM task_artifacts WHERE task_id = ?')
          .get(p.taskId) as { m: number | null }
      ).m ?? -1

    insertOwnedRow(db, 'task_artifacts', { id, task_id: p.taskId, title, order: maxOrder + 1 })

    const bytes = readFileSync(p.sourcePath)

    // Seed v1 from uploaded bytes.
    createVersion(db, versionTxn, blobStore, {
      artifactId: id,
      bytes,
      author: uiAuthor
    })
    publishWorkingCopy(
      db,
      p.dataDir,
      { taskId: p.taskId, artifactId: id, previousTitle: title, title },
      bytes
    )

    return selectArtifact(db, id)
  },

  'task-artifacts:pasteFiles': (db: Database, p: PasteFilesTxnParams): Row[] => {
    assertPathSafeId(p.destTaskId, 'taskId')
    const blobStore = new BlobStore(p.dataDir)
    const versionTxn = betterSqliteTxn(db)
    const { sourcePaths, destTaskId, destFolderId } = p
    if (!sourcePaths.length) return []

    const artifactsDir = artifactsDirOf(p.dataDir)
    const artifactsRootPrefix = artifactsDir + path.sep
    const created: Row[] = []

    versionTxn(() => {
      for (const srcPath of sourcePaths) {
        if (!existsSync(srcPath)) continue
        const stat = statSync(srcPath)
        if (!stat.isFile()) continue

        const newId = randomUUID()
        let title = path.basename(srcPath)
        let renderMode: string | null = null
        let language: string | null = null

        if (srcPath.startsWith(artifactsRootPrefix)) {
          const idMatch = path.basename(srcPath).match(/^([0-9a-f-]{36})\./)
          if (idMatch) {
            const sourceRow = selectArtifact(db, idMatch[1])
            if (sourceRow) {
              title = sourceRow.title as string
              renderMode = (sourceRow.render_mode as string | null) ?? null
              language = (sourceRow.language as string | null) ?? null
            }
          }
        }

        const siblingTitles = new Set<string>(
          (
            db
              .prepare(
                destFolderId
                  ? 'SELECT title FROM task_artifacts WHERE task_id = ? AND folder_id = ?'
                  : 'SELECT title FROM task_artifacts WHERE task_id = ? AND folder_id IS NULL'
              )
              .all(...(destFolderId ? [destTaskId, destFolderId] : [destTaskId])) as {
              title: string
            }[]
          ).map((r) => r.title)
        )
        title = uniqueName(title, siblingTitles)

        const maxOrder =
          (
            db
              .prepare(
                destFolderId
                  ? 'SELECT MAX("order") as m FROM task_artifacts WHERE task_id = ? AND folder_id = ?'
                  : 'SELECT MAX("order") as m FROM task_artifacts WHERE task_id = ? AND folder_id IS NULL'
              )
              .get(...(destFolderId ? [destTaskId, destFolderId] : [destTaskId])) as {
              m: number | null
            }
          ).m ?? -1

        insertOwnedRow(db, 'task_artifacts', {
          id: newId,
          task_id: destTaskId,
          folder_id: destFolderId,
          title,
          render_mode: renderMode,
          language,
          order: maxOrder + 1
        })

        const bytes = readFileSync(srcPath)

        createVersion(db, versionTxn, blobStore, {
          artifactId: newId,
          bytes,
          author: uiAuthor
        })
        publishWorkingCopy(
          db,
          p.dataDir,
          { taskId: destTaskId, artifactId: newId, previousTitle: title, title },
          bytes
        )

        const row = selectArtifact(db, newId)
        if (row) created.push(row)
      }
    })

    return created
  },

  'task-artifacts:uploadBlob': (db: Database, p: UploadBlobTxnParams): Row => {
    assertPathSafeId(p.taskId, 'taskId')
    const blobStore = new BlobStore(p.dataDir)
    const versionTxn = betterSqliteTxn(db)
    const id = randomUUID()
    const folderId = p.folderId ?? null

    const siblingTitles = new Set<string>(
      (
        db
          .prepare(
            folderId
              ? 'SELECT title FROM task_artifacts WHERE task_id = ? AND folder_id = ?'
              : 'SELECT title FROM task_artifacts WHERE task_id = ? AND folder_id IS NULL'
          )
          .all(...(folderId ? [p.taskId, folderId] : [p.taskId])) as { title: string }[]
      ).map((r) => r.title)
    )
    const title = uniqueName(p.title, siblingTitles)

    const maxOrder =
      (
        db
          .prepare(
            folderId
              ? 'SELECT MAX("order") as m FROM task_artifacts WHERE task_id = ? AND folder_id = ?'
              : 'SELECT MAX("order") as m FROM task_artifacts WHERE task_id = ? AND folder_id IS NULL'
          )
          .get(...(folderId ? [p.taskId, folderId] : [p.taskId])) as { m: number | null }
      ).m ?? -1

    insertOwnedRow(db, 'task_artifacts', {
      id,
      task_id: p.taskId,
      folder_id: folderId,
      title,
      order: maxOrder + 1
    })

    const buf = Buffer.from(p.bytes)

    createVersion(db, versionTxn, blobStore, {
      artifactId: id,
      bytes: buf,
      author: uiAuthor
    })
    publishWorkingCopy(
      db,
      p.dataDir,
      { taskId: p.taskId, artifactId: id, previousTitle: title, title },
      buf
    )

    return selectArtifact(db, id)
  },

  'task-artifacts:uploadDir': (
    db: Database,
    p: UploadDirTxnParams
  ): { folders: Row[]; artifacts: Row[] } => {
    assertPathSafeId(p.taskId, 'taskId')
    const versionTxn = betterSqliteTxn(db)
    const createdFolders: Row[] = []
    const createdArtifacts: Row[] = []

    function walkDir(dirPath: string, parentFolderId: string | null): void {
      const entries = readdirSync(dirPath, { withFileTypes: true })
      for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name)
        if (entry.isDirectory()) {
          const folderId = randomUUID()
          const maxOrder =
            (
              db
                .prepare(
                  parentFolderId
                    ? 'SELECT MAX("order") as m FROM artifact_folders WHERE task_id = ? AND parent_id = ?'
                    : 'SELECT MAX("order") as m FROM artifact_folders WHERE task_id = ? AND parent_id IS NULL'
                )
                .get(...(parentFolderId ? [p.taskId, parentFolderId] : [p.taskId])) as {
                m: number | null
              }
            ).m ?? -1

          insertOwnedRow(db, 'artifact_folders', {
            id: folderId,
            task_id: p.taskId,
            parent_id: parentFolderId,
            name: entry.name,
            order: maxOrder + 1
          })

          createdFolders.push(selectFolder(db, folderId))
          walkDir(fullPath, folderId)
        } else if (entry.isFile()) {
          const artifactId = randomUUID()
          const title = entry.name
          const maxOrder =
            (
              db
                .prepare(
                  parentFolderId
                    ? 'SELECT MAX("order") as m FROM task_artifacts WHERE task_id = ? AND folder_id = ?'
                    : 'SELECT MAX("order") as m FROM task_artifacts WHERE task_id = ? AND folder_id IS NULL'
                )
                .get(...(parentFolderId ? [p.taskId, parentFolderId] : [p.taskId])) as {
                m: number | null
              }
            ).m ?? -1

          insertOwnedRow(db, 'task_artifacts', {
            id: artifactId,
            task_id: p.taskId,
            folder_id: parentFolderId,
            title,
            order: maxOrder + 1
          })

          publishWorkingCopy(
            db,
            p.dataDir,
            { taskId: p.taskId, artifactId, previousTitle: title, title },
            { sourcePath: fullPath }
          )

          createdArtifacts.push(selectArtifact(db, artifactId))
        }
      }
    }

    versionTxn(() => {
      walkDir(p.dirPath, p.parentFolderId)
    })

    return { folders: createdFolders, artifacts: createdArtifacts }
  },

  'task-artifacts:versions:list': (db: Database, p: VersionsListTxnParams): unknown =>
    listVersions(db, p.artifactId, { limit: p.limit, offset: p.offset }),

  'task-artifacts:versions:read': (db: Database, p: VersionsReadTxnParams): string =>
    wrapVersionError(() => {
      const blobStore = new BlobStore(p.dataDir)
      const v = resolveVersionRef(db, p.artifactId, p.versionRef)
      const buf = readVersionContent(blobStore, v)
      return buf.toString('utf-8')
    }),

  'task-artifacts:versions:create': (db: Database, p: VersionsCreateTxnParams): unknown =>
    wrapVersionError(() => {
      const blobStore = new BlobStore(p.dataDir)
      const versionTxn = betterSqliteTxn(db)
      const existing = selectArtifact(db, p.artifactId)
      if (!existing) throw new Error('Artifact not found')
      const filePath = artifactFilePath(
        p.dataDir,
        existing.task_id as string,
        p.artifactId,
        existing.title as string
      )
      const bytes = existsSync(filePath) ? readFileSync(filePath) : Buffer.alloc(0)
      return createVersion(db, versionTxn, blobStore, {
        artifactId: p.artifactId,
        bytes,
        name: p.name ?? null,
        honorUnchanged: true,
        author: p.author ?? uiAuthor
      })
    }),

  /**
   * Resolve a version REF (int / hash prefix / name / `-N` / `HEAD~N`) to its
   * row, WITHOUT reading its bytes.
   *
   * The row carries `content_hash`, which is the blob's address — so a caller
   * that wants the bytes streams the blob file itself rather than hauling them
   * through this boundary. That is the whole point: `versions:read` below
   * stringifies to utf-8 (fine for the renderer's text editor, corrupting for a
   * binary artifact), and `slay tasks artifacts versions read` must be
   * byte-exact.
   */
  'task-artifacts:versions:resolve': (db: Database, p: VersionsResolveTxnParams): unknown =>
    wrapVersionError(() => resolveVersionRef(db, p.artifactId, p.versionRef)),

  /** The current (HEAD) version row, or null when the artifact has none yet. */
  'task-artifacts:versions:current': (db: Database, p: { artifactId: string }): unknown =>
    getCurrentVersion(db, p.artifactId),

  'task-artifacts:versions:rename': (db: Database, p: VersionsRenameTxnParams): unknown =>
    wrapVersionError(() => {
      const versionTxn = betterSqliteTxn(db)
      return renameVersion(db, versionTxn, p.artifactId, p.versionRef, p.newName)
    }),

  'task-artifacts:versions:diff': (db: Database, p: VersionsDiffTxnParams): unknown =>
    wrapVersionError(() => {
      const blobStore = new BlobStore(p.dataDir)
      return diffVersions(db, blobStore, { artifactId: p.artifactId, a: p.a, b: p.b })
    }),

  'task-artifacts:versions:prune': (db: Database, p: VersionsPruneTxnParams): unknown =>
    wrapVersionError(() => {
      const blobStore = new BlobStore(p.dataDir)
      const versionTxn = betterSqliteTxn(db)
      return pruneVersions(db, versionTxn, blobStore, p.artifactId, {
        keepLast: p.keepLast,
        keepNamed: p.keepNamed,
        keepCurrent: p.keepCurrent,
        dryRun: p.dryRun
      })
    }),

  // Returns { version, filePath, bytes } so the IPC layer can flush the switched
  // version's bytes back to the artifact's on-disk file (the editor re-reads it).
  'task-artifacts:versions:setCurrent': (
    db: Database,
    p: VersionsSetCurrentTxnParams
  ): { version: unknown; filePath: string; bytes: Buffer } =>
    wrapVersionError(() => {
      const blobStore = new BlobStore(p.dataDir)
      const versionTxn = betterSqliteTxn(db)
      const existing = selectArtifact(db, p.artifactId)
      if (!existing) throw new Error('Artifact not found')
      const target = resolveVersionRef(db, p.artifactId, p.versionRef)
      // Flush the switched version's bytes to disk so the editor reloads
      // the correct content. Without this, the on-disk file still reflects
      // the prior current and saves would diff against stale bytes.
      const bytes = readVersionContent(blobStore, target)
      const v = setCurrentVersion(db, versionTxn, p.artifactId, p.versionRef)
      const filePath = artifactFilePath(
        p.dataDir,
        existing.task_id as string,
        p.artifactId,
        existing.title as string
      )
      publishWorkingCopy(
        db,
        p.dataDir,
        {
          taskId: existing.task_id as string,
          artifactId: p.artifactId,
          previousTitle: existing.title as string,
          title: existing.title as string
        },
        bytes
      )
      return { version: v, filePath, bytes }
    }),

  /**
   * `slay tasks artifacts write|append` — replace / extend the working copy from
   * a staged FILE and record the result in version history, in one txn.
   *
   * Returns `{ artifact, version }`: the caller needs the fresh row (its
   * `updated_at` moved) and the resulting version's number for its output line.
   */
  'task-artifacts:versions:write': (
    db: Database,
    p: VersionsWriteTxnParams
  ): { artifact: Row; version: ArtifactVersion } =>
    wrapVersionError(() => {
      const blobStore = new BlobStore(p.dataDir)
      const versionTxn = betterSqliteTxn(db)
      const existing = selectArtifact(db, p.artifactId)
      if (!existing) throw new Error('Artifact not found')

      const filePath = artifactFilePath(
        p.dataDir,
        existing.task_id as string,
        p.artifactId,
        existing.title as string
      )
      const source = readFileSync(p.sourcePath)
      const previous = existsSync(filePath) ? readFileSync(filePath) : Buffer.alloc(0)
      const bytes = p.append ? Buffer.concat([previous, source]) : source

      const author = p.author ?? uiAuthor
      const version =
        p.mutateRef !== undefined
          ? mutateVersion(db, versionTxn, blobStore, {
              artifactId: p.artifactId,
              ref: p.mutateRef,
              bytes,
              author
            })
          : p.mutateCurrent
            ? saveCurrent(db, versionTxn, blobStore, { artifactId: p.artifactId, bytes, author })
            : createVersion(db, versionTxn, blobStore, {
                artifactId: p.artifactId,
                bytes,
                author
              })

      // Rewriting a historical version must not replace the current working file.
      if (getCurrentVersion(db, p.artifactId)?.id === version.id)
        publishWorkingCopy(
          db,
          p.dataDir,
          {
            taskId: existing.task_id as string,
            artifactId: p.artifactId,
            previousTitle: existing.title as string,
            title: existing.title as string
          },
          bytes
        )

      db.prepare(`UPDATE task_artifacts SET updated_at = ? WHERE id = ?`).run(
        new Date().toISOString(),
        p.artifactId
      )
      return { artifact: selectArtifact(db, p.artifactId), version }
    }),

  /**
   * `slay tasks artifacts search` — title + current-version-content scan.
   *
   * Runs as ONE named txn because the scan reads each in-scope artifact's
   * current version through the blob store; doing that from outside the worker
   * would be N round trips per artifact. `taskId`/`folderId` arrive already
   * expanded from id prefixes by the route.
   */
  'task-artifacts:search': (db: Database, p: VersionsSearchTxnParams): ArtifactSearchReport =>
    wrapVersionError(() =>
      searchArtifacts(db, new BlobStore(p.dataDir), {
        query: p.query,
        taskId: p.taskId,
        folderId: p.folderId,
        projectIds: p.projectIds,
        taskIds: p.taskIds,
        titlesOnly: p.titlesOnly,
        contentOnly: p.contentOnly,
        regex: p.regex,
        caseSensitive: p.caseSensitive,
        limit: p.limit,
        maxMatches: p.maxMatches,
        excludeArtifactIds: p.excludeArtifactIds,
        ownerKind: p.ownerKind
      })
    ),

  /**
   * Moves entries to another task, keeping their ids, versions and working copies.
   * Every entry still in a source task must come from ONE task. Entries already in
   * `destTaskId` are skipped, so a retry of a partly applied move completes it.
   */
  'task-artifacts:move': (
    db: Database,
    p: MoveTxnParams
  ): { artifacts: NonNullable<Row>[]; folders: NonNullable<Row>[] } => {
    assertPathSafeId(p.sourceTaskId, 'taskId')
    assertPathSafeId(p.destTaskId, 'taskId')
    if (p.sourceTaskId === p.destTaskId)
      throw new Error('Entries are already in the same task; move them between folders instead')
    // A view's files stay with views, a task's with tasks (the owner's kind is part of
    // the row and of its foreign key).
    if (artifactOwnerKind(db, p.sourceTaskId) !== artifactOwnerKind(db, p.destTaskId))
      throw new Error('Entries move between tasks, or between views, not from one to the other')
    if (p.destFolderId) {
      const dest = selectFolder(db, p.destFolderId)
      if (!dest || dest.task_id !== p.destTaskId)
        throw new Error('Destination folder is not in the destination task')
    }
    // Entries already in the destination were moved by an earlier attempt.
    const pick = (row: Row, kind: string, id: string): NonNullable<Row> | null => {
      if (!row) throw new Error(`${kind} not found: ${id}`)
      if (row.task_id === p.destTaskId) return null
      if (row.task_id !== p.sourceTaskId) throw new Error('Entries to move must come from one task')
      return row
    }
    const rootFolders = [...new Set(p.folderIds)]
      .map((id) => pick(selectFolder(db, id), 'Folder', id))
      .filter((r): r is NonNullable<Row> => r !== null)
    const rootArtifacts = [...new Set(p.artifactIds)]
      .map((id) => pick(selectArtifact(db, id), 'Artifact', id))
      .filter((r): r is NonNullable<Row> => r !== null)
    const sourceTaskId = p.sourceTaskId

    // Whole subtrees of the moved folders, within the source task.
    const subtree = new Set<string>()
    const descend = db.prepare('SELECT id FROM artifact_folders WHERE parent_id=? AND task_id=?')
    const visit = (id: string) => {
      if (subtree.has(id)) return
      subtree.add(id)
      for (const child of descend.all(id, sourceTaskId) as Array<{ id: string }>) visit(child.id)
    }
    for (const f of rootFolders) visit(f.id as string)
    // A folder nested in another moved folder moves with its ancestor; a lone
    // artifact inside a moved folder likewise.
    const topFolders = rootFolders.filter((f) => !subtree.has(f.parent_id as string))
    const topArtifacts = rootArtifacts.filter((a) => !subtree.has(a.folder_id as string))
    const artifacts = new Map<string, NonNullable<Row>>(
      rootArtifacts.map((a) => [a.id as string, a])
    )
    if (subtree.size)
      for (const row of db
        .prepare(
          `SELECT * FROM task_artifacts WHERE task_id=? AND folder_id IN (${[...subtree].map(() => '?').join(',')})`
        )
        .all(sourceTaskId, ...subtree) as NonNullable<Row>[])
        artifacts.set(row.id as string, row)

    const nextOrder = (table: string, column: string) =>
      ((
        db
          .prepare(
            p.destFolderId
              ? `SELECT MAX("order") AS m FROM ${table} WHERE task_id=? AND ${column}=?`
              : `SELECT MAX("order") AS m FROM ${table} WHERE task_id=? AND ${column} IS NULL`
          )
          .get(...(p.destFolderId ? [p.destTaskId, p.destFolderId] : [p.destTaskId])) as {
          m: number | null
        }
      ).m ?? -1) + 1
    let folderOrder = nextOrder('artifact_folders', 'parent_id')
    for (const f of topFolders)
      db.prepare('UPDATE artifact_folders SET parent_id=?,"order"=? WHERE id=?').run(
        p.destFolderId,
        folderOrder++,
        f.id
      )
    let artifactOrder = nextOrder('task_artifacts', 'folder_id')
    for (const a of topArtifacts)
      db.prepare('UPDATE task_artifacts SET folder_id=?,"order"=? WHERE id=?').run(
        p.destFolderId,
        artifactOrder++,
        a.id
      )
    for (const id of subtree)
      db.prepare('UPDATE artifact_folders SET task_id=? WHERE id=?').run(p.destTaskId, id)
    for (const a of artifacts.values()) {
      const id = a.id as string,
        title = a.title as string
      db.prepare("UPDATE task_artifacts SET task_id=?,updated_at=datetime('now') WHERE id=?").run(
        p.destTaskId,
        id
      )
      // Pre-v127 boot migration may have left the working copy under assets/.
      const current = artifactFilePath(p.dataDir, sourceTaskId, id, title)
      const legacy = artifactFilePathIn(path.join(p.dataDir, 'assets'), sourceTaskId, id, title)
      const source = existsSync(current) ? current : existsSync(legacy) ? legacy : null
      if (source === current)
        publishWorkingCopy(
          db,
          p.dataDir,
          {
            taskId: p.destTaskId,
            previousTaskId: sourceTaskId,
            artifactId: id,
            previousTitle: title,
            title
          },
          { sourcePath: current }
        )
      else if (source)
        publishWorkingCopy(
          db,
          p.dataDir,
          { taskId: p.destTaskId, artifactId: id, previousTitle: title, title },
          { sourcePath: source }
        )
    }
    // Hub schema only: the source task must not keep showing a moved artifact.
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tasks'").get())
      for (const id of artifacts.keys())
        db.prepare(
          'UPDATE tasks SET active_artifact_id=NULL WHERE id=? AND active_artifact_id=?'
        ).run(sourceTaskId, id)
    return {
      artifacts: [...artifacts.keys()].map((id) => selectArtifact(db, id)!),
      folders: [...subtree].map((id) => selectFolder(db, id)!)
    }
  },

  'task-artifacts:folders:create': (db: Database, p: FolderCreateTxnParams): Row => {
    const id = randomUUID()
    const parentId = p.parentId ?? null
    const maxOrder =
      (
        db
          .prepare(
            parentId
              ? 'SELECT MAX("order") as m FROM artifact_folders WHERE task_id = ? AND parent_id = ?'
              : 'SELECT MAX("order") as m FROM artifact_folders WHERE task_id = ? AND parent_id IS NULL'
          )
          .get(...(parentId ? [p.taskId, parentId] : [p.taskId])) as { m: number | null }
      ).m ?? -1

    insertOwnedRow(db, 'artifact_folders', {
      id,
      task_id: p.taskId,
      parent_id: parentId,
      name: p.name,
      order: maxOrder + 1
    })

    return selectFolder(db, id)
  },

  'task-artifacts:folders:getOrCreateByName': (
    db: Database,
    p: FolderGetOrCreateTxnParams
  ): Row => {
    const existing = db
      .prepare(
        'SELECT * FROM artifact_folders WHERE task_id = ? AND parent_id IS NULL AND name = ?'
      )
      .get(p.taskId, p.name) as Row
    if (existing) return existing

    const id = randomUUID()
    const maxOrder =
      (
        db
          .prepare(
            'SELECT MAX("order") as m FROM artifact_folders WHERE task_id = ? AND parent_id IS NULL'
          )
          .get(p.taskId) as { m: number | null }
      ).m ?? -1

    insertOwnedRow(db, 'artifact_folders', {
      id,
      task_id: p.taskId,
      parent_id: null,
      name: p.name,
      order: maxOrder + 1
    })

    return selectFolder(db, id)
  }
}

// Own the full SQL boundary for every caller (hub, DB worker and computer).
// Retain file journals across nested outer transactions; their commit markers
// are only authoritative after the outermost commit.
export const artifactsTxns = Object.fromEntries(
  Object.entries(implementations).map(([name, implementation]) => [
    name,
    (db: Database, params: unknown) => {
      const dataDir = (params as { dataDir?: string }).dataDir
      if (dataDir) {
        ensureWorkingCopySchema(db)
        ensureArtifactBlobPins(db)
      }
      const nested = db.inTransaction
      let gcComplete = false
      let gcGeneration: number | undefined
      try {
        const result = db
          .transaction(() => {
            if (dataDir && !nested) recoverWorkingCopies(db, dataDir)
            return (implementation as (db: Database, params: unknown) => unknown)(db, params)
          })
          .immediate()
        gcComplete =
          name === 'task-artifacts:blobs:collect' &&
          (result as { deferred: boolean }).deferred === false
        if (gcComplete) gcGeneration = (result as { generation: number }).generation
        return result
      } finally {
        if (dataDir && !db.inTransaction)
          db.transaction(() => {
            recoverWorkingCopies(db, dataDir)
            if (
              (name === 'task-artifacts:versions:prune' || gcComplete) &&
              !hasArtifactBlobLeases(db)
            ) {
              new BlobStore(dataDir).collectDeleted(referencedArtifactBlobHashes(db))
              if (gcComplete)
                db.prepare(
                  'DELETE FROM artifact_blob_gc_pending WHERE id=1 AND EXISTS(SELECT 1 FROM artifact_blob_gc_generation WHERE id=1 AND version=?)'
                ).run(gcGeneration)
            }
          }).immediate()
      }
    }
  ])
) as typeof implementations

// Types `db.namedTxn(...)` for these names. Every file that calls one imports this
// module (`import type {} from ...`), so any program that checks the call also loads
// this augmentation — see `TxnRegistry` in @slayzone/platform.
declare module '@slayzone/platform' {
  interface TxnRegistry extends TxnSigOf<typeof artifactsTxns> {}
}
