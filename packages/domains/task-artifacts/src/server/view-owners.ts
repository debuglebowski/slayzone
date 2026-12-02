import { randomUUID } from 'node:crypto'
import type { SlayzoneDb } from '@slayzone/platform'
import { SettingsService } from '@slayzone/settings-core/server'
import { parseViews, type ViewDef } from '@slayzone/tabs-state/views'
import { isErasureDoneOrCompacting } from '@slayzone/content-erasure'
import { eraseContent } from '@slayzone/content-erasure/server'
import { getArtifactStorage } from './artifact-storage'
import { signalTasksChanged } from './artifacts-router-deps'

/**
 * Views own artifacts like tasks do (docs/plans/spaces-and-views.md, phase 2).
 *
 * A view is one user's record in their `viewState` setting, so a view id means
 * something only next to its user: two users each have a `view-needs-me`. The hub
 * keeps one row per (user, view) that owns artifacts, `view_artifact_owners`, and its
 * `id` — the OWNER ID — stands where a task id stands for a task's artifacts: the
 * `task_id` column of `task_artifacts` / `artifact_folders` (`owner_kind` 'view'),
 * `artifacts/<owner id>/` on disk, the version journal, erasure manifests. So every
 * artifact operation, the editor and the CLI's artifact-id commands work on a view's
 * files unchanged; only finding a view's owner id is view-specific (here).
 *
 * The user is the request's: `ctx.principal.userId`, or null on a hub without login,
 * where views are the hub's one operator's (the global `settings` row, as
 * `SettingsService.forUser(null)` reads them). A caller can only ever name a view of
 * their own: the lookup is keyed by their user id.
 */

export interface ViewArtifactOwner {
  /** The owner id: what a view's artifacts carry as their `task_id`. */
  id: string
  userId: string | null
  viewId: string
  /** Its artifacts are being deleted with the view. */
  erasing: boolean
}

/** Thrown for a view whose artifacts are being deleted with it. */
export class ViewBeingDeletedError extends Error {
  constructor() {
    super('The view is being deleted')
    this.name = 'ViewBeingDeletedError'
  }
}

type OwnerRow = { id: string; user_id: string | null; view_id: string; erasing: number }
const ownerOf = (row: OwnerRow): ViewArtifactOwner => ({
  id: row.id,
  userId: row.user_id,
  viewId: row.view_id,
  erasing: row.erasing === 1
})

/** The user's owner row for `viewId`, or null when the view owns nothing yet. */
export async function findViewArtifactOwner(
  db: SlayzoneDb,
  userId: string | null,
  viewId: string
): Promise<ViewArtifactOwner | null> {
  const row = await db.get<OwnerRow>(
    `SELECT id, user_id, view_id, erasing FROM view_artifact_owners
      WHERE ifnull(user_id, '') = ? AND view_id = ?`,
    [userId ?? '', viewId]
  )
  return row ? ownerOf(row) : null
}

/** The owner row behind an owner id (a view's artifact's `task_id`), or null. */
export async function viewArtifactOwnerById(
  db: SlayzoneDb,
  ownerId: string
): Promise<ViewArtifactOwner | null> {
  const row = await db.get<OwnerRow>(
    'SELECT id, user_id, view_id, erasing FROM view_artifact_owners WHERE id = ?',
    [ownerId]
  )
  return row ? ownerOf(row) : null
}

/**
 * The owner id of the user's view, made on first use. Idempotent and race-free (one
 * row per user and view). Refused while the view's artifacts are being deleted.
 */
export async function ensureViewArtifactOwner(
  db: SlayzoneDb,
  userId: string | null,
  viewId: string
): Promise<string> {
  if (!viewId) throw new Error('A view id is required')
  await db.run(
    'INSERT OR IGNORE INTO view_artifact_owners (id, user_id, view_id) VALUES (?, ?, ?)',
    [randomUUID(), userId, viewId]
  )
  const owner = await findViewArtifactOwner(db, userId, viewId)
  if (!owner) throw new Error('The view could not own artifacts')
  if (owner.erasing) throw new ViewBeingDeletedError()
  return owner.id
}

/**
 * Delete a view's artifacts for good (its view is being deleted): fenced first, so
 * nothing new joins it (`*_view_owner_erasing_*` triggers); then every artifact goes
 * through the content erasure every artifact deletion uses (rows, versions, files,
 * blobs); then the owner row, which takes the folders with it, and its directory.
 * A failure leaves the fence up and the rest for a retry (calling this again).
 * Answers how many artifacts were deleted.
 */
export async function eraseViewArtifacts(
  db: SlayzoneDb,
  dataDir: string,
  userId: string | null,
  viewId: string
): Promise<{ artifacts: number }> {
  const owner = await findViewArtifactOwner(db, userId, viewId)
  if (!owner) return { artifacts: 0 }
  await db.run('UPDATE view_artifact_owners SET erasing = 1 WHERE id = ?', [owner.id])
  const ids = (
    await db.all<{ id: string }>(
      "SELECT id FROM task_artifacts WHERE task_id = ? AND owner_kind = 'view'",
      [owner.id]
    )
  ).map((r) => r.id)
  if (ids.length > 0) {
    const report = await eraseContent(db, dataDir, { kind: 'artifacts', ids })
    // A scheduled database compaction is not a failure: it completes the job later.
    if (!isErasureDoneOrCompacting(report))
      throw new Error(`Deletion is incomplete. Cleanup will retry. Operation ${report.id}`)
  }
  await db.run('DELETE FROM view_artifact_owners WHERE id = ?', [owner.id])
  getArtifactStorage(dataDir).cleanupTaskArtifacts(owner.id)
  signalTasksChanged([owner.id])
  return { artifacts: ids.length }
}

/** A view as the CLI and REST list it: no layout. */
export interface ViewSummary {
  id: string
  name: string
  icon: ViewDef['icon']
  /** The projects it shows; none for all projects. */
  projectIds: string[]
  /** Its owner id, once it owns artifacts (null before). */
  artifactOwnerId: string | null
  artifactCount: number
}

/**
 * The user's views, in their sidebar order, from their saved `viewState` (the
 * defaults when they never saved one, as the app shows them).
 */
export async function listViewsOf(db: SlayzoneDb, userId: string | null): Promise<ViewSummary[]> {
  const raw = await SettingsService.forDatabase(db).forUser(userId).get('viewState')
  let saved: unknown
  try {
    saved = raw ? (JSON.parse(raw) as { views?: unknown }).views : undefined
  } catch {
    saved = undefined
  }
  const owners = await db.all<{ id: string; view_id: string; n: number }>(
    `SELECT o.id, o.view_id,
       (SELECT count(*) FROM task_artifacts a WHERE a.task_id = o.id AND a.owner_kind = 'view') AS n
     FROM view_artifact_owners o WHERE ifnull(o.user_id, '') = ? AND o.erasing = 0`,
    [userId ?? '']
  )
  const byView = new Map(owners.map((o) => [o.view_id, o]))
  return parseViews(saved).map((v) => ({
    id: v.id,
    name: v.name,
    icon: v.icon,
    projectIds: v.projectIds,
    artifactOwnerId: byView.get(v.id)?.id ?? null,
    artifactCount: byView.get(v.id)?.n ?? 0
  }))
}

/**
 * One of the user's views by how a person or an agent names it: its id, else its name
 * (any case), else a unique id prefix, else a unique name prefix. Null when nothing
 * matches; an error naming the candidates when the ref is ambiguous.
 */
export function resolveViewRef(views: readonly ViewSummary[], ref: string): ViewSummary | null {
  const want = ref.trim()
  if (!want) return null
  const exact = views.find((v) => v.id === want)
  if (exact) return exact
  const lower = want.toLowerCase()
  const named = views.filter((v) => v.name.toLowerCase() === lower)
  if (named.length === 1) return named[0]
  if (named.length > 1) throw new AmbiguousViewError(want, named)
  for (const match of [
    (v: ViewSummary) => v.id.startsWith(want),
    (v: ViewSummary) => v.name.toLowerCase().startsWith(lower)
  ]) {
    const hits = views.filter(match)
    if (hits.length === 1) return hits[0]
    if (hits.length > 1) throw new AmbiguousViewError(want, hits)
  }
  return null
}

export class AmbiguousViewError extends Error {
  constructor(ref: string, matches: readonly ViewSummary[]) {
    super(`Ambiguous view "${ref}": ${matches.map((v) => `${v.name} (${v.id})`).join(', ')}`)
    this.name = 'AmbiguousViewError'
  }
}

/**
 * A hub turning login on (the hub's boot backfill, with its first admin): the views'
 * artifacts of the hub's operator (user NULL) become the admin's, as their views do
 * (`adoptLegacyUserSettings` moves `viewState`). Never clobbers: a view the admin
 * already has artifacts for keeps theirs, and the older owner stays as it is (named in
 * the count `kept`, nothing deleted). Idempotent. Answers how many owners moved.
 */
export async function adoptLegacyViewArtifacts(
  db: SlayzoneDb,
  userId: string
): Promise<{ moved: number; kept: number }> {
  const [moved] = (await db.batchTxn([
    {
      type: 'run',
      sql: `UPDATE view_artifact_owners SET user_id = ?
             WHERE user_id IS NULL AND view_id NOT IN
               (SELECT view_id FROM view_artifact_owners WHERE user_id = ?)`,
      params: [userId, userId]
    }
  ])) as { changes: number }[]
  const kept = await db.get<{ n: number }>(
    'SELECT count(*) AS n FROM view_artifact_owners WHERE user_id IS NULL'
  )
  return { moved: moved?.changes ?? 0, kept: kept?.n ?? 0 }
}
