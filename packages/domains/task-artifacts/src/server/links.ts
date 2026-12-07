import { randomUUID } from 'node:crypto'
import type { SlayzoneDb } from '@slayzone/platform'
import type {
  ArtifactFolder,
  ArtifactLink,
  TaskArtifact,
  TaskArtifactLinks
} from '@slayzone/task-contracts'
import type { ArtifactStore } from './artifact-store'

/**
 * Artifact links (`task_artifact_links`, v238): an artifact or a folder of one task
 * shown in another task's artifacts. The entry is the SAME one — its content, versions
 * and edits are the owning task's — so a link is a pointer, never a copy, and it grants
 * nothing: the owner gate cuts `linksByTask` to the entries each reader may access.
 *
 * Any two tasks of a hub may link (a parent and its subtask are the common case, not
 * a rule). A link goes with the task that shows it and with the entry it names (both
 * cascade). An entry that comes to belong to the showing task (moved there) is not
 * listed as linked: it is that task's own.
 */

/** A link request the hub refuses (unknown entry, a view's, the task's own). */
export class ArtifactLinkRefusedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ArtifactLinkRefusedError'
  }
}

export interface ArtifactLinkEntries {
  artifactIds?: readonly string[]
  folderIds?: readonly string[]
}

const inJson = (ids: readonly string[]): string => JSON.stringify([...ids])

/** The task's links, each with the task that owns its entry. Oldest first. */
export async function listArtifactLinkRows(
  db: SlayzoneDb,
  taskId: string
): Promise<ArtifactLink[]> {
  return db.all<ArtifactLink>(
    `SELECT l.id, l.task_id, l.artifact_id, l.folder_id, l.created_at,
            t.id AS source_task_id, t.title AS source_task_title
       FROM task_artifact_links l
       LEFT JOIN task_artifacts a ON a.id = l.artifact_id
       LEFT JOIN artifact_folders f ON f.id = l.folder_id
       JOIN tasks t ON t.id = COALESCE(a.task_id, f.task_id)
      WHERE l.task_id = ? AND t.id <> l.task_id
      ORDER BY l.created_at, l.id`,
    [taskId]
  )
}

/**
 * The task's links with what they show: each linked artifact, and each linked folder
 * with everything inside it. Entries are read through the artifact store, so one a
 * computer holds arrives as that store lists it (with `storage`).
 */
export async function listTaskArtifactLinks(
  db: SlayzoneDb,
  store: ArtifactStore,
  taskId: string
): Promise<TaskArtifactLinks> {
  const links = await listArtifactLinkRows(db, taskId)
  const artifacts: TaskArtifact[] = []
  const folders: ArtifactFolder[] = []
  const bySource = new Map<string, ArtifactLink[]>()
  for (const link of links) {
    const list = bySource.get(link.source_task_id) ?? []
    list.push(link)
    bySource.set(link.source_task_id, list)
  }
  const shown: ArtifactLink[] = []
  for (const [sourceTaskId, sourceLinks] of bySource) {
    const ownArtifacts = await store.listArtifactsByTask(db, sourceTaskId)
    const ownFolders = await store.listFoldersByTask(db, sourceTaskId)
    const artifactById = new Map(ownArtifacts.map((a) => [a.id, a]))
    const childFolders = new Map<string | null, ArtifactFolder[]>()
    for (const f of ownFolders) {
      const list = childFolders.get(f.parent_id) ?? []
      list.push(f)
      childFolders.set(f.parent_id, list)
    }
    const folderById = new Map(ownFolders.map((f) => [f.id, f]))
    const pickedArtifacts = new Set<string>()
    const pickedFolders = new Set<string>()
    for (const link of sourceLinks) {
      if (link.artifact_id) {
        if (!artifactById.has(link.artifact_id)) continue
        pickedArtifacts.add(link.artifact_id)
        shown.push(link)
      } else if (link.folder_id) {
        if (!folderById.has(link.folder_id)) continue
        shown.push(link)
        // The folder's whole subtree (iterative: a deep tree never recurses).
        const stack = [link.folder_id]
        while (stack.length) {
          const id = stack.pop()!
          if (pickedFolders.has(id)) continue
          pickedFolders.add(id)
          for (const child of childFolders.get(id) ?? []) stack.push(child.id)
        }
      }
    }
    for (const a of ownArtifacts)
      if (pickedArtifacts.has(a.id) || (a.folder_id && pickedFolders.has(a.folder_id)))
        artifacts.push(a)
    for (const f of ownFolders) if (pickedFolders.has(f.id)) folders.push(f)
  }
  return { links: shown, artifacts, folders }
}

/**
 * Show entries of other tasks in `taskId`'s artifacts. Linking one already linked is a
 * no-op. Refused (nothing written): an unknown entry, a view's, or one of the task's own.
 */
export async function linkArtifactEntries(
  db: SlayzoneDb,
  taskId: string,
  entries: ArtifactLinkEntries
): Promise<{ linked: number; links: ArtifactLink[] }> {
  const artifactIds = [...new Set(entries.artifactIds ?? [])]
  const folderIds = [...new Set(entries.folderIds ?? [])]
  if (artifactIds.length + folderIds.length === 0)
    throw new ArtifactLinkRefusedError('Nothing to link')
  const task = await db.get<{ id: string }>('SELECT id FROM tasks WHERE id = ?', [taskId])
  if (!task) throw new ArtifactLinkRefusedError(`Task not found: ${taskId}`)
  const rows = await db.all<{ id: string; task_id: string; owner_kind: string; kind: string }>(
    `SELECT id, task_id, owner_kind, 'artifact' AS kind FROM task_artifacts
      WHERE id IN (SELECT value FROM json_each(?))
     UNION ALL
     SELECT id, task_id, owner_kind, 'folder' AS kind FROM artifact_folders
      WHERE id IN (SELECT value FROM json_each(?))`,
    [inJson(artifactIds), inJson(folderIds)]
  )
  const found = new Map(rows.map((r) => [`${r.kind}:${r.id}`, r]))
  const check = (kind: 'artifact' | 'folder', id: string): void => {
    const row = found.get(`${kind}:${id}`)
    const noun = kind === 'artifact' ? 'Artifact' : 'Folder'
    if (!row) throw new ArtifactLinkRefusedError(`${noun} not found: ${id}`)
    if (row.owner_kind !== 'task')
      throw new ArtifactLinkRefusedError(
        `${noun} ${id} belongs to a view: only a task's can be linked`
      )
    if (row.task_id === taskId)
      throw new ArtifactLinkRefusedError(`${noun} ${id} is already this task's own`)
  }
  for (const id of artifactIds) check('artifact', id)
  for (const id of folderIds) check('folder', id)
  const results = await db.batchTxn([
    ...artifactIds.map((id) => ({
      type: 'run' as const,
      sql: `INSERT OR IGNORE INTO task_artifact_links (id, task_id, artifact_id) VALUES (?, ?, ?)`,
      params: [randomUUID(), taskId, id]
    })),
    ...folderIds.map((id) => ({
      type: 'run' as const,
      sql: `INSERT OR IGNORE INTO task_artifact_links (id, task_id, folder_id) VALUES (?, ?, ?)`,
      params: [randomUUID(), taskId, id]
    }))
  ])
  const linked = results.reduce<number>(
    (n, r) => n + ((r as { changes?: number } | undefined)?.changes ?? 0),
    0
  )
  const wanted = new Set([...artifactIds, ...folderIds])
  const links = (await listArtifactLinkRows(db, taskId)).filter((l) =>
    wanted.has((l.artifact_id ?? l.folder_id)!)
  )
  return { linked, links }
}

/**
 * Stop showing entries in `taskId`'s artifacts: by link id, or by the entry it shows.
 * The entries themselves are untouched. Unknown ones are skipped.
 */
export async function unlinkArtifactEntries(
  db: SlayzoneDb,
  taskId: string,
  entries: ArtifactLinkEntries & { linkIds?: readonly string[] }
): Promise<{ unlinked: number }> {
  const result = await db.run(
    `DELETE FROM task_artifact_links
      WHERE task_id = ?
        AND (id IN (SELECT value FROM json_each(?))
          OR artifact_id IN (SELECT value FROM json_each(?))
          OR folder_id IN (SELECT value FROM json_each(?)))`,
    [
      taskId,
      inJson(entries.linkIds ?? []),
      inJson(entries.artifactIds ?? []),
      inJson(entries.folderIds ?? [])
    ]
  )
  return { unlinked: result.changes }
}
