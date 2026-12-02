import type { Database } from 'better-sqlite3'
import type { ArtifactOwnerKind } from '@slayzone/task-contracts'

/**
 * The worker-side half of view-owned artifacts (see ./view-owners.ts): which kind of
 * owner an owner id is. Worker-safe (better-sqlite3 types only).
 */

/** Databases known to have `view_artifact_owners` (a table never goes away). */
const withViewOwners = new WeakSet<Database>()

function hasViewOwners(db: Database): boolean {
  if (withViewOwners.has(db)) return true
  const found = !!db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'view_artifact_owners'")
    .get()
  if (found) withViewOwners.add(db)
  return found
}

/**
 * The kind of owner `ownerId` is: a view's owner row on this hub, else a task. A
 * computer's own artifact store has no views (no such table): always a task there.
 */
export function artifactOwnerKind(db: Database, ownerId: string): ArtifactOwnerKind {
  if (!hasViewOwners(db)) return 'task'
  return db.prepare('SELECT 1 FROM view_artifact_owners WHERE id = ?').get(ownerId)
    ? 'view'
    : 'task'
}
