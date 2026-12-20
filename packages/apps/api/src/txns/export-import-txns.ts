import type { Database } from 'better-sqlite3'
import type { TxnSigOf } from '@slayzone/platform'
import crypto from 'node:crypto'

/**
 * Named-transaction adapters for export/import.
 *
 * `import` is a conditional read-modify-write that can't be shipped as a static
 * `batchTxn` op list, because it:
 *   - generates UUID remaps, looks up existing tags/projects by name, and loops
 *     until a unique project name is found, THEN inserts based on those reads,
 *   - introspects each table's FK + nullability via PRAGMA (PRAGMAs can't be
 *     parameter-bound), and
 *   - wraps the whole insert in a single transaction with
 *     `PRAGMA defer_foreign_keys = ON` so child-before-parent ordering within
 *     the bundle is allowed (auto-resets at transaction end).
 *
 * `set-task-parent` (test-only) toggles `PRAGMA foreign_keys` around a single
 * UPDATE to deliberately create stale (orphan) FKs — also impossible through
 * the async `SlayzoneDb` proxy (no `pragma()`).
 *
 * Each function receives the worker's SYNCHRONOUS better-sqlite3 `db` and owns
 * its own `db.transaction(...)` where needed — the worker does NOT re-wrap.
 *
 * Pure: imports only better-sqlite3 types + node:crypto — safe to pull into the
 * worker bundle.
 */

type Row = Record<string, unknown>

export interface SlayExportData {
  projects: Row[]
  tasks: Row[]
  tags: Row[]
  task_tags: Row[]
  task_dependencies: Row[]
  terminal_tabs: Row[]
  ai_config_items: Row[]
  ai_config_project_selections: Row[]
  ai_config_sources: Row[]
  settings: Row[]
}

export interface ImportTxnResult {
  success: boolean
  projectCount?: number
  taskCount?: number
  importedProjects?: Array<{ id: string; name: string }>
  /** Imported tasks' custom folders, for the caller to hand to their computer (§9 7e). */
  importedBaseDirs?: Array<{ taskId: string; baseDir: string }>
  error?: string
}

// Columns that are reserved SQL words and need quoting
const RESERVED_COLUMNS = new Set(['order', 'key', 'value', 'group', 'default'])

interface FkColInfo {
  nullable: boolean
}

// Whitelist of tables we import into — used to validate PRAGMA table-name
// interpolation (PRAGMAs don't support parameter binding).
const IMPORT_TABLES = new Set([
  'projects',
  'tasks',
  'tags',
  'task_tags',
  'task_dependencies',
  'terminal_tabs',
  'ai_config_items',
  'ai_config_project_selections',
  'ai_config_sources',
  'settings'
])

function buildFkInfo(db: Database, table: string): Map<string, FkColInfo> {
  if (!IMPORT_TABLES.has(table)) throw new Error(`Unknown import table: ${table}`)
  const fks = db.prepare(`PRAGMA foreign_key_list("${table}")`).all() as Array<{
    from: string
  }>
  const cols = db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{
    name: string
    notnull: number
  }>
  const nullableByCol = new Map(cols.map((c) => [c.name, c.notnull === 0]))
  const result = new Map<string, FkColInfo>()
  for (const fk of fks) {
    result.set(fk.from, { nullable: nullableByCol.get(fk.from) ?? true })
  }
  return result
}

const columnsCache = new WeakMap<Database, Map<string, Set<string>>>()
/** The columns `table` has in this database. */
function tableColumns(db: Database, table: string): Set<string> {
  if (!IMPORT_TABLES.has(table)) throw new Error(`Unknown import table: ${table}`)
  let byTable = columnsCache.get(db)
  if (!byTable) {
    byTable = new Map()
    columnsCache.set(db, byTable)
  }
  let cols = byTable.get(table)
  if (!cols) {
    cols = new Set(
      (db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>).map(
        (c) => c.name
      )
    )
    byTable.set(table, cols)
  }
  return cols
}

/**
 * Columns the database keeps itself (triggers), never taken from a bundle: what they
 * hold depends on rows the bundle may not carry (`tasks.blocked_now`: its blockers,
 * v269), so they are worked out here as the rows land.
 */
const DERIVED_COLUMNS: Readonly<Record<string, ReadonlySet<string>>> = {
  tasks: new Set(['blocked_now'])
}

function insertRow(
  db: Database,
  table: string,
  row: Row,
  remap: Map<string, string>,
  fkInfo: Map<string, FkColInfo>
): void {
  const remapped = { ...row }

  // Remap primary key
  if (remapped.id != null && remap.has(remapped.id as string)) {
    remapped.id = remap.get(remapped.id as string)
  }

  // Remap foreign keys. Cases:
  //   val == null                    → leave null
  //   val in remap                   → rewrite to new id
  //   val not in remap, nullable     → null out stale ref
  //   val not in remap, not-nullable → skip row entirely
  for (const [col, info] of fkInfo) {
    const val = remapped[col]
    if (val == null) continue
    if (remap.has(val as string)) {
      remapped[col] = remap.get(val as string)
    } else if (info.nullable) {
      remapped[col] = null
    } else {
      return
    }
  }

  // Only this schema's columns: a bundle from another version may name columns this
  // one dropped (e.g. the `*_conversation_id` columns, robustness plan §9).
  const known = tableColumns(db, table)
  const derived = DERIVED_COLUMNS[table]
  const cols = Object.keys(remapped).filter((c) => known.has(c) && !derived?.has(c))
  const quotedCols = cols.map((c) => (RESERVED_COLUMNS.has(c) ? `"${c}"` : c)).join(', ')
  const placeholders = cols.map(() => '?').join(', ')
  db.prepare(`INSERT INTO ${table} (${quotedCols}) VALUES (${placeholders})`).run(
    ...cols.map((c) => remapped[c])
  )
}

/**
 * Session ids are the agent's computer's (robustness plan §9): never carried over.
 * A bundle from an older version may still hold them in `provider_config`.
 */
function clearProviderConversationIds(providerConfig: string | null): string | null {
  if (!providerConfig) return providerConfig
  try {
    const parsed = JSON.parse(providerConfig)
    for (const mode of Object.keys(parsed)) {
      if (!parsed[mode] || typeof parsed[mode] !== 'object') continue
      delete parsed[mode].conversationId
      delete parsed[mode].conversationHistory
      delete parsed[mode].chatConversationId
    }
    return JSON.stringify(parsed)
  } catch {
    return providerConfig
  }
}

function importBundle(
  db: Database,
  data: SlayExportData,
  ownerUserId: string | null,
  projectIds: readonly string[] | null
): ImportTxnResult {
  const remap = new Map<string, string>()

  // Generate new UUIDs for all entities with `id` columns
  for (const p of data.projects) remap.set(p.id as string, crypto.randomUUID())
  for (const t of data.tasks) remap.set(t.id as string, crypto.randomUUID())
  for (const tab of data.terminal_tabs) remap.set(tab.id as string, crypto.randomUUID())
  for (const item of data.ai_config_items) remap.set(item.id as string, crypto.randomUUID())
  for (const sel of data.ai_config_project_selections)
    remap.set(sel.id as string, crypto.randomUUID())

  // On a hub with login only the importer's own projects are looked at (T-101): an
  // imported task is never tagged with another user's tag, and a name collision with
  // another user's project neither renames the import nor says that project exists.
  // `projectIds` null (no login) = every row, as before.
  const own = (column: string): string =>
    projectIds === null ? '' : ` AND ${column} IN (${projectIds.map(() => '?').join(', ')})`
  const ownArgs = projectIds ?? []
  const ownTag = db.prepare(`SELECT id FROM tags WHERE name = ?${own('project_id')}`)
  const takenName = db.prepare(`SELECT id FROM projects WHERE name = ?${own('id')}`)

  // Tags: reuse existing by name, new UUID otherwise
  for (const tag of data.tags) {
    const existing = ownTag.get(tag.name as string, ...ownArgs) as { id: string } | undefined
    remap.set(tag.id as string, existing ? existing.id : crypto.randomUUID())
  }

  // Handle project name collisions — loop until unique
  for (const p of data.projects) {
    let name = p.name as string
    while (takenName.get(name, ...ownArgs)) {
      name = `${name} (imported)`
    }
    p.name = name
    // The importer owns what they import. Whatever the bundle says (a user id on
    // the hub it was exported from, or nothing at all from a build before
    // ownership) means nothing here.
    p.owner_user_id = ownerUserId
    // A computer id from the exporting hub names nothing here. The project gets a
    // default computer again when one holds its folder (the bundle's `path` is
    // offered to the local computer on its next connect, and kept only if the
    // folder exists there).
    p.default_computer_id = null
  }

  // Clean non-portable task fields
  const importedBaseDirs: Array<{ taskId: string; baseDir: string }> = []
  for (const t of data.tasks) {
    t.computer_id = null
    // A worktree never travels (a checkout of the exporting machine), nor where the
    // task's folders were. A custom folder does (as before §9 7d): the hub records it
    // is set, and the caller hands it to the importer's computer (the column is gone,
    // dropped below; an older bundle names it the same way).
    const baseDir = typeof t.base_dir === 'string' && t.base_dir ? t.base_dir : null
    if (baseDir) importedBaseDirs.push({ taskId: remap.get(t.id as string)!, baseDir })
    t.has_worktree = 0
    t.has_base_dir = baseDir ? 1 : 0
    t.worktree_computer_id = null
    t.worktree_parent_branch = null
    t.merge_state = null
    t.merge_context = null
    t.provider_config = clearProviderConversationIds(t.provider_config as string | null)
  }

  const fkInfoByTable = new Map<string, Map<string, FkColInfo>>()
  const fkInfo = (table: string): Map<string, FkColInfo> => {
    let info = fkInfoByTable.get(table)
    if (!info) {
      info = buildFkInfo(db, table)
      fkInfoByTable.set(table, info)
    }
    return info
  }

  const insertAll = db.transaction(() => {
    // Defer FK checks to COMMIT so insertion order within this transaction
    // doesn't matter (e.g. child task whose parent appears later in the
    // bundle). Auto-resets at transaction end.
    db.pragma('defer_foreign_keys = ON')

    for (const p of data.projects) insertRow(db, 'projects', p, remap, fkInfo('projects'))

    for (const t of data.tasks) insertRow(db, 'tasks', t, remap, fkInfo('tasks'))

    for (const tag of data.tags) {
      const newId = remap.get(tag.id as string)!
      const exists = db.prepare('SELECT id FROM tags WHERE id = ?').get(newId)
      if (!exists) insertRow(db, 'tags', tag, remap, fkInfo('tags'))
    }

    for (const tt of data.task_tags) insertRow(db, 'task_tags', tt, remap, fkInfo('task_tags'))

    for (const dep of data.task_dependencies)
      insertRow(db, 'task_dependencies', dep, remap, fkInfo('task_dependencies'))

    for (const tab of data.terminal_tabs)
      insertRow(db, 'terminal_tabs', tab, remap, fkInfo('terminal_tabs'))

    for (const item of data.ai_config_items)
      insertRow(db, 'ai_config_items', item, remap, fkInfo('ai_config_items'))

    for (const sel of data.ai_config_project_selections)
      insertRow(
        db,
        'ai_config_project_selections',
        sel,
        remap,
        fkInfo('ai_config_project_selections')
      )

    // Settings (all-export only, don't overwrite existing)
    for (const s of data.settings) {
      const exists = db.prepare('SELECT key FROM settings WHERE key = ?').get(s.key as string)
      if (!exists) insertRow(db, 'settings', s, remap, fkInfo('settings'))
    }

    // AI config sources (all-export only, don't overwrite existing)
    for (const src of data.ai_config_sources) {
      const exists = db
        .prepare('SELECT id FROM ai_config_sources WHERE id = ?')
        .get(src.id as string)
      if (!exists) {
        remap.set(src.id as string, crypto.randomUUID())
        insertRow(db, 'ai_config_sources', src, remap, fkInfo('ai_config_sources'))
      }
    }
  })

  insertAll()

  const importedProjects = data.projects.map((p) => ({
    id: remap.get(p.id as string) ?? (p.id as string),
    name: p.name as string
  }))

  return {
    success: true,
    projectCount: data.projects.length,
    taskCount: data.tasks.length,
    importedProjects,
    // Only tasks actually inserted (a row whose required link is gone is skipped).
    importedBaseDirs: importedBaseDirs.filter(
      ({ taskId }) => db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(taskId) !== undefined
    )
  }
}

export interface ImportTxnParams {
  data: SlayExportData
  /** The importing user (hub-auth id), or null on a hub without login. */
  ownerUserId: string | null
  /**
   * The projects the importer may access (`accessibleProjectIds`), the only ones an
   * existing tag or project name is matched against; null on a hub without login =
   * every project, as before.
   */
  projectIds: string[] | null
}

export interface SetTaskParentTxnParams {
  taskId: string
  parentId: string | null
}

export const exportImportTxns = {
  'export-import:import': (db: Database, p: ImportTxnParams): ImportTxnResult =>
    importBundle(db, p.data, p.ownerUserId, p.projectIds),

  // Test-only: set parent_id directly. Allows tests to simulate stale (orphan)
  // FKs by temporarily disabling FK checks for this single statement. Must not
  // be exposed outside isTest mode.
  'export-import:set-task-parent': (db: Database, p: SetTaskParentTxnParams): { success: true } => {
    db.pragma('foreign_keys = OFF')
    try {
      db.prepare('UPDATE tasks SET parent_id = ? WHERE id = ?').run(p.parentId, p.taskId)
    } finally {
      db.pragma('foreign_keys = ON')
    }
    return { success: true }
  }
}

declare module '@slayzone/platform' {
  interface TxnRegistry extends TxnSigOf<typeof exportImportTxns> {}
}
