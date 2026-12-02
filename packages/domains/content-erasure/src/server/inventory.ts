import { opendir } from 'node:fs/promises'
import type { SlayzoneDb } from '@slayzone/platform'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ErasureManifest } from './manifest'
import {
  readArtifactPreparationOwner,
  assertNoUnattributedArtifactPreparations
} from './artifact-journal'

/** Old orphan files have lost their owner. Flag them; never guess and delete them. */
export async function hasUnattributedFiles(db: SlayzoneDb, root: string): Promise<boolean> {
  try {
    assertNoUnattributedArtifactPreparations(root)
  } catch {
    return true
  }
  // Upload staging normally lives in computer stores. Unknown hub-local copies
  // cannot be silently ignored by account erasure either.
  const uploads = join(root, 'uploads')
  try {
    const directory = await opendir(uploads)
    for await (const _entry of directory) return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  // Artifact owners: tasks, and on a hub views (`view_artifact_owners`), whose owner
  // ids name `artifacts/<owner id>/` the same way.
  const viewOwners = (await db.get(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='view_artifact_owners'"
  ))
    ? ' UNION SELECT id FROM view_artifact_owners'
    : ''
  const tasks = new Set(
    (
      await db.all<{ id: string }>(
        `SELECT id FROM tasks UNION SELECT task_id AS id FROM content_erasure_tasks${viewOwners}`
      )
    ).map((r) => r.id)
  )
  const projects = new Set(
    (await db.all<{ id: string }>('SELECT id FROM projects')).map((r) => r.id)
  )
  const hashes = new Set(
    (
      await db.all<{ hash: string }>(
        'SELECT content_hash AS hash FROM artifact_versions UNION SELECT content_hash AS hash FROM artifact_blob_pins'
      )
    ).map((r) => r.hash)
  )
  for (const row of await db.all<{ manifest: string }>(
    'SELECT manifest FROM content_erasure_jobs'
  )) {
    // One unreadable job manifest only loses its own ids: the check stays
    // conservative (more files look unattributed), never fails outright.
    let m: ErasureManifest
    try {
      m = JSON.parse(row.manifest) as ErasureManifest
    } catch {
      continue
    }
    for (const id of m.projectIds) projects.add(id)
    for (const id of m.viewOwnerIds ?? []) tasks.add(id)
    for (const hash of m.blobHashes) hashes.add(hash)
  }
  for (const directory of ['artifacts', 'assets']) {
    const path = join(root, directory)
    if (existsSync(path))
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        if (!entry.name.startsWith('.') && !tasks.has(entry.name)) return true
      }
  }
  const journals = join(root, 'artifacts', '.transactions')
  if (existsSync(journals))
    for (const entry of readdirSync(journals, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const path = join(journals, entry.name, 'manifest.json')
      if (!existsSync(path)) {
        try {
          const owner = readArtifactPreparationOwner(join(journals, entry.name))
          if (!owner || !tasks.has(owner.taskId)) return true
        } catch {
          return true
        }
        continue
      }
      let taskId: unknown
      try {
        taskId = (JSON.parse(readFileSync(path, 'utf8')) as { taskId?: unknown })?.taskId
      } catch {
        return true // Unreadable: its owner is unknown, which is exactly "unattributed".
      }
      if (!tasks.has(String(taskId))) return true
    }
  const icons = join(root, 'project-icons')
  if (existsSync(icons))
    for (const entry of readdirSync(icons))
      if (!entry.startsWith('.') && !projects.has(entry.replace(/\.[^.]+$/, ''))) return true
  const blobs = join(root, 'blobs')
  if (existsSync(blobs))
    for (const bucket of readdirSync(blobs, { withFileTypes: true })) {
      if (!bucket.isDirectory()) continue
      if (bucket.name === '.tmp' && readdirSync(join(blobs, bucket.name)).length) return true
      if (/^[a-f0-9]{2}$/.test(bucket.name))
        for (const name of readdirSync(join(blobs, bucket.name))) {
          if (!hashes.has(bucket.name + name)) return true
        }
      if (bucket.name === '.gc')
        for (const hash of readdirSync(join(blobs, bucket.name))) if (!hashes.has(hash)) return true
    }
  return false
}
