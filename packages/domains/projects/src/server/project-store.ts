import { copyFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'fs'
import path from 'path'
import type { SlayzoneDb } from '@slayzone/platform'
import { assertPathSafeId, containedPath, isPathSafeId } from '@slayzone/platform/safe-path'
import { projectNotInTransitSql } from './project-move-sql'
import type {
  ColumnConfig,
  CreateProjectInput,
  Project,
  ProjectDashboardConfig,
  ProjectRecord,
  UpdateProjectInput
} from '@slayzone/projects-contracts'
import { deleteProjectPlacements } from '@slayzone/computers/server'
import { isErasureDoneOrCompacting } from '@slayzone/content-erasure'
import { eraseContent } from '@slayzone/content-erasure/server'
import {
  defaultProjectRoot,
  parseColumnsConfig,
  parseEstimateScale,
  prepareProjectCreate,
  validateColumns
} from '@slayzone/projects-contracts'
// Loads the TxnRegistry augmentation that types this file's `db.namedTxn` calls.
import type {} from './projects-txns'
import { attachPlacement, attachPlacements } from './project-placements'
import { getAuthGate } from '@slayzone/trpc-server'
import { getProjectFolderHost, NoComputerForFolderError } from './project-folders'

const ALLOWED_ICON_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'])

/**
 * Removes any on-disk icon file for a project. `iconsDir` is injected so this
 * module stays electron-free (it runs in the headless `apps/hub` too); the
 * Electron-main IPC path computes the dir itself, the tRPC router derives it
 * from `ctx.dataRoot`.
 */
/** Where a hub keeps its projects' icon files (`<projectId>.<ext>`). */
export const projectIconsDirOf = (dataRoot: string): string => path.join(dataRoot, 'project-icons')

/** Remove project `projectId`'s icon files from `iconsDir` (best effort). */
export function unlinkProjectIconFiles(iconsDir: string, projectId: string): void {
  // Not an id (`''` matched every dotfile): no project's icon, nothing to remove.
  if (!isPathSafeId(projectId) || !existsSync(iconsDir)) return
  for (const entry of readdirSync(iconsDir)) {
    if (entry.startsWith(`${projectId}.`)) {
      try {
        unlinkSync(path.join(iconsDir, entry))
      } catch {
        // Best-effort: the icon may already be gone, or live on a read-only
        // volume. Never let a stale file block the project update/delete.
      }
    }
  }
}

/** A stored (JSON text) or sent dashboard config; anything else is none. */
export function parseDashboardConfig(raw: unknown): ProjectDashboardConfig | null {
  let value = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const layout = (value as { layout?: unknown }).layout
  return { layout: layout && typeof layout === 'object' && !Array.isArray(layout) ? layout : null }
}

export function parseProject(row: Record<string, unknown> | undefined): ProjectRecord | null {
  if (!row) return null
  return {
    ...row,
    starred: Boolean(row.starred),
    // Junk (a newer app's scale) reads as off rather than breaking the board.
    estimate_scale: parseEstimateScale(row.estimate_scale),
    columns_config: parseColumnsConfig(row.columns_config),
    execution_context: row.execution_context
      ? (() => {
          try {
            return JSON.parse(row.execution_context as string)
          } catch {
            return null
          }
        })()
      : null,
    task_automation_config: row.task_automation_config
      ? (() => {
          try {
            return JSON.parse(row.task_automation_config as string)
          } catch {
            return null
          }
        })()
      : null,
    lock_config: row.lock_config
      ? (() => {
          try {
            return JSON.parse(row.lock_config as string)
          } catch {
            return null
          }
        })()
      : null,
    dashboard_config: parseDashboardConfig(row.dashboard_config)
    // Row shape (Record<string,unknown>) can't be statically proven to satisfy
    // ProjectRecord — this is the single Record→ProjectRecord boundary; callers get
    // a typed ProjectRecord|null and use `!` since the row provably exists. A Project
    // also needs its folders: `attachPlacements`.
  } as unknown as ProjectRecord
}

/**
 * The Project for a row just read back after a write. The row can be gone — the
 * project deleted between the client's read and its write — which is a clear
 * "not found", not a crash further down.
 */
async function attachExisting(
  db: SlayzoneDb,
  row: Record<string, unknown> | undefined
): Promise<Project> {
  const record = parseProject(row)
  if (!record) throw new Error('Project not found (it may have been deleted)')
  return attachPlacement(db, record)
}

/**
 * The project-wide folder rule, in ONE place: the project's folder on the computer
 * the hub uses for it, else — until that column is dropped — the legacy hub column
 * (still the only record on a hub without computers). REST, export and worktree
 * colours read this; task-scoped work uses the task's own computer instead.
 */
export function projectFolderOf(project: Project, legacyPath: string | null): string | null {
  return defaultProjectRoot(project) ?? (legacyPath || null)
}

/** {@link projectFolderOf} for many rows at once (one placements query). */
export async function projectFolders(
  db: SlayzoneDb,
  records: readonly ProjectRecord[]
): Promise<Map<string, string | null>> {
  const projects = await attachPlacements(db, records)
  return new Map(projects.map((p, i) => [p.id, projectFolderOf(p, records[i].path)]))
}

/** {@link projectFolderOf} for one project id; null when there is no such project. */
export async function projectFolder(db: SlayzoneDb, projectId: string): Promise<string | null> {
  const record = parseProject(
    await db.get<Record<string, unknown>>('SELECT * FROM projects WHERE id = ?', [projectId])
  )
  if (!record) return null
  return (await projectFolders(db, [record])).get(record.id) ?? null
}

/** One visible-on-this-hub project, with the same placement data as the list. */
export async function getProject(db: SlayzoneDb, id: string): Promise<Project | null> {
  const record = parseProject(
    await db.get<Record<string, unknown>>(
      `SELECT * FROM projects p WHERE p.id = ? AND ${projectNotInTransitSql('p')}`,
      [id]
    )
  )
  return record ? attachPlacement(db, record) : null
}

export async function listAllProjects(db: SlayzoneDb): Promise<Project[]> {
  // A project moving between hubs shows on one of them only (project-move-sql.ts).
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM projects p WHERE ${projectNotInTransitSql('p')} ORDER BY sort_order`
  )
  return attachPlacements(
    db,
    rows.map((row) => parseProject(row)!)
  )
}

/**
 * `ownerUserId` is the user the request came from: `ctx.principal.userId` (tRPC)
 * or the bound REST principal, and null on a hub without login, where requests
 * carry no user. Deliberately a separate, REQUIRED argument rather than a field of
 * the client-supplied input: a client never chooses the owner, and a new create
 * path cannot compile without deciding it.
 */
export async function createProject(
  db: SlayzoneDb,
  data: CreateProjectInput,
  ownerUserId: string | null
): Promise<Project> {
  const prepared = prepareProjectCreate(data)
  const host = getProjectFolderHost()
  // Every project gets a default computer when it is made: the one named, else the
  // caller's default. The folder, if any, is recorded on THAT computer.
  const computerId = host
    ? (data.computerId ?? (await host.computerForNewProject()))
    : (data.computerId ?? null)
  if (host && prepared.path && !computerId) throw new NoComputerForFolderError()
  // On a hub with login a folder is only ever recorded on a computer: the legacy
  // column is the HUB's disk, and a user's path there would make it theirs (R10-1).
  if (!host && prepared.path) refuseLegacyPathOnLoginHub()

  const row = await db.namedTxn('projects:create', {
    id: prepared.id,
    name: prepared.name,
    color: prepared.color,
    // No computers at all (see project-folders.ts): the hub column is the only place.
    path: host ? null : prepared.path,
    defaultComputerId: computerId,
    columnsConfigJson: prepared.columnsConfigJson,
    taskAutomationConfigJson: prepared.taskAutomationConfigJson,
    createdAt: prepared.createdAt,
    updatedAt: prepared.updatedAt,
    ownerUserId
  })
  if (host && prepared.path && computerId) {
    try {
      await host.setFolder(computerId, prepared.id, prepared.path)
    } catch (err) {
      // The computer said no (e.g. outside its allowed folders). The user is still
      // in the dialog and can pick again — leave no half-made project behind.
      await db.run('DELETE FROM projects WHERE id = ?', [prepared.id])
      throw err
    }
  }
  return attachExisting(db, row)
}

/**
 * Give every project with no owner to `ownerUserId`. Returns how many changed.
 * Idempotent: once nothing is unowned this is a no-op. The hub's boot backfill
 * (`apps/hub/src/ownership-backfill.ts`) is the only caller — it decides WHO.
 */
export async function assignUnownedProjects(db: SlayzoneDb, ownerUserId: string): Promise<number> {
  const result = await db.run('UPDATE projects SET owner_user_id = ? WHERE owner_user_id IS NULL', [
    ownerUserId
  ])
  return result.changes
}

export async function updateProject(
  db: SlayzoneDb,
  data: UpdateProjectInput,
  iconsDir: string
): Promise<Project> {
  // Before anything changes: an unknown scale is the caller's mistake.
  if (
    data.estimateScale !== undefined &&
    data.estimateScale !== null &&
    !parseEstimateScale(data.estimateScale)
  ) {
    throw new Error(`Unknown estimate scale ${JSON.stringify(data.estimateScale)}.`)
  }
  const fields: string[] = []
  const values: unknown[] = []
  let normalizedColumns: ColumnConfig[] | null | undefined = undefined
  const host = getProjectFolderHost()
  // Before anything changes (R10-1): a login hub never writes the legacy column.
  if (!host && data.path?.trim()) refuseLegacyPathOnLoginHub()

  // The folder lives on the computer the hub uses for this project; with no
  // computers at all, in the hub column (see project-folders.ts). First, so a
  // refused folder fails the update before anything else changes.
  if (data.path !== undefined && host) {
    const computerId = await host.computerForProject(data.id)
    const path = data.path?.trim() || null
    if (path && !computerId) throw new NoComputerForFolderError()
    if (computerId) {
      if (path) await host.setFolder(computerId, data.id, path)
      else await host.forgetFolder(computerId, data.id)
    }
  }

  if (data.name !== undefined) {
    fields.push('name = ?')
    values.push(data.name)
  }
  if (data.color !== undefined) {
    fields.push('color = ?')
    values.push(data.color)
  }
  if (data.path !== undefined) {
    // With computers the folder now lives there (above), so the legacy hub column is
    // cleared — left as it was, the old folder would be carried back to the local
    // computer on the next start. Without computers it is still the only place.
    fields.push('path = ?')
    values.push(host ? null : data.path)
  }
  if (data.autoCreateWorktreeOnTaskCreate !== undefined) {
    fields.push('auto_create_worktree_on_task_create = ?')
    if (data.autoCreateWorktreeOnTaskCreate === null) {
      values.push(null)
    } else {
      values.push(data.autoCreateWorktreeOnTaskCreate ? 1 : 0)
    }
  }
  if (data.starred !== undefined) {
    fields.push('starred = ?')
    values.push(data.starred ? 1 : 0)
  }
  if (data.estimateScale !== undefined) {
    fields.push('estimate_scale = ?')
    values.push(data.estimateScale)
  }
  if (data.worktreeSourceBranch !== undefined) {
    fields.push('worktree_source_branch = ?')
    values.push(data.worktreeSourceBranch)
  }
  if (data.worktreeCopyBehavior !== undefined) {
    fields.push('worktree_copy_behavior = ?')
    values.push(data.worktreeCopyBehavior)
  }
  if (data.worktreeCopyPaths !== undefined) {
    fields.push('worktree_copy_paths = ?')
    values.push(data.worktreeCopyPaths)
  }
  if (data.worktreeSubmoduleInit !== undefined) {
    fields.push('worktree_submodule_init = ?')
    values.push(data.worktreeSubmoduleInit)
  }
  if (data.executionContext !== undefined) {
    fields.push('execution_context = ?')
    values.push(data.executionContext ? JSON.stringify(data.executionContext) : null)
  }
  if (data.selectedRepo !== undefined) {
    fields.push('selected_repo = ?')
    values.push(data.selectedRepo)
  }
  if (data.taskAutomationConfig !== undefined) {
    fields.push('task_automation_config = ?')
    values.push(data.taskAutomationConfig ? JSON.stringify(data.taskAutomationConfig) : null)
  }
  if (data.iconLetters !== undefined) {
    fields.push('icon_letters = ?')
    const trimmed = data.iconLetters?.trim()
    values.push(trimmed && trimmed.length > 0 ? trimmed.slice(0, 5) : null)
  }
  if (data.iconImagePath !== undefined) {
    fields.push('icon_image_path = ?')
    if (data.iconImagePath === null) {
      unlinkProjectIconFiles(iconsDir, data.id)
    }
    values.push(data.iconImagePath)
  }
  if (data.lockConfig !== undefined) {
    fields.push('lock_config = ?')
    values.push(data.lockConfig ? JSON.stringify(data.lockConfig) : null)
  }
  if (data.dashboardConfig !== undefined) {
    fields.push('dashboard_config = ?')
    const config = data.dashboardConfig === null ? null : parseDashboardConfig(data.dashboardConfig)
    values.push(config ? JSON.stringify(config) : null)
  }
  if (data.columnsConfig !== undefined) {
    fields.push('columns_config = ?')
    if (data.columnsConfig === null) {
      normalizedColumns = null
      values.push(null)
    } else {
      normalizedColumns = validateColumns(data.columnsConfig)
      values.push(JSON.stringify(normalizedColumns))
    }
  }

  if (fields.length === 0) {
    const row = await db.get<Record<string, unknown>>('SELECT * FROM projects WHERE id = ?', [
      data.id
    ])
    return attachExisting(db, row)
  }

  fields.push("updated_at = datetime('now')")
  values.push(data.id)

  const row = await db.namedTxn('projects:update', {
    id: data.id,
    sql: `UPDATE projects SET ${fields.join(', ')} WHERE id = ?`,
    params: values,
    normalizedColumns
  })
  return attachExisting(db, row)
}

export async function deleteProject(
  db: SlayzoneDb,
  id: string,
  iconsDir: string
): Promise<boolean> {
  const existing = await db.get('SELECT 1 FROM projects WHERE id=?', [id])
  if (!existing) return false
  const report = await eraseContent(db, path.dirname(iconsDir), { kind: 'projects', ids: [id] })
  // A scheduled database compaction is not a failure: it completes the job later.
  if (!isErasureDoneOrCompacting(report))
    throw new Error(`Deletion is incomplete. Cleanup will retry. Operation ${report.id}`)
  // No foreign key on `project_placements`: its rows go explicitly.
  await deleteProjectPlacements(db, id)
  // A per-user key (see `settingScope`): global on a hub without login, one row
  // per user otherwise — clear both.
  await db.run('DELETE FROM settings WHERE key = ?', [`commit_graph:project:${id}`])
  await db.run('DELETE FROM user_settings WHERE key = ?', [`commit_graph:project:${id}`])
  unlinkProjectIconFiles(iconsDir, id)
  return true
}

export async function uploadProjectIcon(
  db: SlayzoneDb,
  iconsDir: string,
  projectId: string,
  sourcePath: string
): Promise<Project> {
  const ext = path.extname(sourcePath).toLowerCase()
  if (!ALLOWED_ICON_EXTS.has(ext)) {
    throw new Error(`Unsupported icon extension: ${ext}`)
  }
  // The id is the file name: one plain segment, inside iconsDir (`UnsafePathError`).
  const destPath = containedPath(iconsDir, `${assertPathSafeId(projectId, 'projectId')}${ext}`)
  mkdirSync(iconsDir, { recursive: true })
  unlinkProjectIconFiles(iconsDir, projectId)
  copyFileSync(sourcePath, destPath)

  await db.run(
    "UPDATE projects SET icon_image_path = ?, updated_at = datetime('now') WHERE id = ?",
    [destPath, projectId]
  )
  const row = await db.get<Record<string, unknown>>('SELECT * FROM projects WHERE id = ?', [
    projectId
  ])
  return attachExisting(db, row)
}

/**
 * Repoint `icon_image_path` at `iconsDir` for every icon whose file now exists
 * there. `icon_image_path` is an ABSOLUTE path, so after the storage migrations
 * copied the DB the rows still pointed into the legacy userData / flat-storage
 * dir; icons rendered only while that dir survived. The app copies the files into
 * the hub root (`project-icons-migration.ts`); this repoints the rows.
 *
 * Only repoints when the copy is really there (and named `<projectId>.*`, so a
 * hand-set path can never be redirected at someone else's file), so a failed copy
 * leaves the still-valid legacy path alone. Idempotent; `updated_at` untouched
 * (not a user edit). Returns the number of rows changed.
 */
export async function relocateProjectIcons(db: SlayzoneDb, iconsDir: string): Promise<number> {
  if (!existsSync(iconsDir)) return 0
  const rows = await db.all<{ id: string; icon_image_path: string }>(
    'SELECT id, icon_image_path FROM projects WHERE icon_image_path IS NOT NULL'
  )
  let moved = 0
  for (const { id, icon_image_path } of rows) {
    // Split on both separators: a DB restored from another OS carries foreign ones.
    const base = icon_image_path.split(/[\\/]/).pop()
    if (!base || !base.startsWith(`${id}.`)) continue
    const dest = path.join(iconsDir, base)
    if (dest === icon_image_path || !existsSync(dest)) continue
    const res = await db.run(
      'UPDATE projects SET icon_image_path = ? WHERE id = ? AND icon_image_path = ?',
      [dest, id, icon_image_path]
    )
    moved += res.changes
  }
  return moved
}

/**
 * Persist the sidebar's project order: each id's `sort_order` becomes its position
 * in `projectIds`. The list has to cover the hub's whole visible project set (the
 * rows `listAllProjects` returns, so not the ones moving between hubs); a shorter or
 * longer one is refused rather than leaving two projects on the same rank. Nothing
 * given is nothing to do.
 */
export async function reorderProjects(db: SlayzoneDb, projectIds: string[]): Promise<void> {
  if (!Array.isArray(projectIds) || projectIds.length === 0) return
  const visible = await db.get<{ total: number }>(
    `SELECT COUNT(*) AS total FROM projects p WHERE ${projectNotInTransitSql('p')}`
  )
  const expected = visible?.total ?? 0
  if (projectIds.length !== expected) {
    throw new Error(
      `Project reorder needs all ${expected} project ids, but ${projectIds.length} were given`
    )
  }
  await db.batchTxn(
    projectIds.map((id, rank) => ({
      type: 'run' as const,
      sql: "UPDATE projects SET sort_order = ?, updated_at = datetime('now') WHERE id = ?",
      params: [rank, id]
    }))
  )
}

/**
 * A hub with login never writes a folder to the legacy `projects.path` column: that
 * column describes the hub's OWN disk (api access.ts), and a user could otherwise
 * claim any hub folder (`/`) with only the computer-side check (R10-1). Normally the
 * folder host records it on a computer instead; without one (a degraded boot, which
 * boot rule B18 also refuses) it is "no computer to record it on". The desktop app
 * (no login) keeps the column, as before.
 */
function refuseLegacyPathOnLoginHub(): void {
  if (getAuthGate()) throw new NoComputerForFolderError()
}
