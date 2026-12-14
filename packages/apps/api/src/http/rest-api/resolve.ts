import type { SlayzoneDb } from '@slayzone/platform'
import { projectNotInTransitSql } from '@slayzone/projects/server'
import { warmAgentsByTaskIdPrefix } from '@slayzone/terminal/hub'
import { matchProjectRefIn, ownedRowsClause, visibleRowsOf } from '../owner-scope'

/**
 * Shared id-prefix / project-reference resolution for the CLI-parity REST
 * routes. Mirrors the slay CLI's resolver semantics exactly
 * (packages/apps/cli/src/db-helpers.mts + commands/tasks/_shared.ts):
 *
 * - entities are addressed by full id OR unique id prefix
 *   (`id LIKE :prefix || '%' LIMIT 2`) — 0 matches → 404, 2+ → 400 ambiguous
 * - projects are addressed by exact id, else exact name (any case: "SlayZone" picks
 *   SlayZone even beside "SlayZone Website"), else case-insensitive name substring,
 *   else unique id prefix (the 8 chars `slay projects list` prints) — same 404/400
 *   mapping (projects-contracts `matchProjectRef`)
 *
 * Failures are returned as `{ status, error }` values (not thrown) so routes
 * translate them 1:1 into HTTP responses.
 *
 * OWNER-SCOPED (T-18): inside a `user` request on a hub with login, every lookup here
 * sees only rows in the caller's projects (`ownedRowsClause`, the request's access
 * scope). A prefix or a name that matches only someone else's row is "not found", one
 * shared with someone else's row resolves to the caller's, and neither an ambiguity
 * nor the "Available:" hint ever names another user's row. Outside such a request
 * (the desktop app's hub, an admin route) nothing changes.
 */

export type ResolveFailure = { status: 404 | 400; error: string }
export type Resolved<T> = { row: T } | ResolveFailure

export function isResolveFailure<T>(r: Resolved<T>): r is ResolveFailure {
  return !('row' in r)
}

export interface ResolveByIdPrefixOptions {
  /**
   * Extra SQL predicate ANDed onto the prefix match — a call-site literal, never
   * caller input. Exists because a few CLI resolvers scope the addressable set
   * rather than the whole table (`slay tasks archive` only ever matched
   * `archived_at IS NULL`, so an already-archived task reads as "not found"
   * instead of being silently re-archived).
   */
  where?: string
  /**
   * Noun for the ambiguity message, when the entity is addressed in a role the
   * default "id prefix" wording would misattribute (`--parent <prefix>` reports
   * `Ambiguous parent id prefix`, so the operator knows WHICH argument was
   * ambiguous). Defaults to the plain `id prefix` wording.
   */
  ambiguousLabel?: string
}

/** Resolve one row by id prefix. `table`/`columns`/`entity` are call-site literals. */
export async function resolveByIdPrefix<T extends { id: string }>(
  db: SlayzoneDb,
  table: string,
  prefix: string,
  entity: string,
  columns = '*',
  opts: ResolveByIdPrefixOptions = {}
): Promise<Resolved<T>> {
  const extra = opts.where ? ` AND ${opts.where}` : ''
  const owned = await ownedRowsClause(table)
  // A project of the caller's may hold rows they may not see (a private task): read a
  // few more candidates and keep the visible ones, so neither the match nor an
  // ambiguity names someone else's row.
  const candidates = await db.all<T>(
    `SELECT ${columns} FROM ${table} WHERE id LIKE ? || '%'${extra}${owned.sql} LIMIT ${owned.sql ? 20 : 2}`,
    [prefix, ...owned.params]
  )
  const rows = (await visibleRowsOf(table, candidates)).slice(0, 2)
  if (rows.length === 0) {
    const warm = table === 'tasks' ? await warmAgentNote(db, prefix) : ''
    return { status: 404, error: `${entity} not found: ${prefix}${warm}` }
  }
  if (rows.length > 1) {
    return {
      status: 400,
      error: `Ambiguous ${opts.ambiguousLabel ?? 'id prefix'} "${prefix}". Matches: ${rows.map((r) => r.id.slice(0, 8)).join(', ')}`
    }
  }
  return { row: rows[0] }
}

/**
 * When `prefix` names no task but does name a warm agent of the pool (one pre-started
 * per project, booted with the id its task will get once a new task takes it), what
 * to add to "not found": an id read off a running agent then explains itself. Only
 * for a project the caller sees; '' otherwise.
 */
async function warmAgentNote(db: SlayzoneDb, prefix: string): Promise<string> {
  const agents = warmAgentsByTaskIdPrefix(prefix)
  if (agents.length !== 1) return ''
  const owned = await ownedRowsClause('projects')
  const project = await db.get<{ name: string }>(
    `SELECT name FROM projects WHERE id = ?${owned.sql}`,
    [agents[0].projectId, ...owned.params]
  )
  if (!project) return ''
  return (
    `. It is a warm agent: pre-started for the next new task in project "${project.name}". ` +
    'Its task exists once a new task takes it.'
  )
}

export interface ResolvedProject {
  id: string
  name: string
}

/**
 * Resolve a project by exact id, else exact name (any case), else name substring,
 * else unique id prefix (projects-contracts `matchProjectRef`).
 */
export async function resolveProjectRef(
  db: SlayzoneDb,
  ref: string
): Promise<Resolved<ResolvedProject>> {
  const owned = await ownedRowsClause('projects')
  // The same lookup the owner check decided on (owner-scope `matchProjectRefIn`).
  const found = await matchProjectRefIn(db, ref, owned)
  if (found.kind === 'none') {
    // The CLI's resolver printed the available names on a miss ("Available: A, B")
    // and that hint is most of what makes a typo recoverable. Only read on the
    // failure path, so the happy path stays a single query.
    const all = await db.all<{ name: string }>(
      `SELECT name FROM projects p WHERE ${projectNotInTransitSql('p')}${owned.sql} ORDER BY name`,
      owned.params
    )
    const available = all.length > 0 ? ` Available: ${all.map((p) => p.name).join(', ')}` : ''
    return { status: 404, error: `No project matching "${ref}".${available}` }
  }
  if (found.kind === 'ambiguous') {
    return {
      status: 400,
      error: `Ambiguous project "${ref}". Matches: ${found.projects.map((p) => `${p.name} (${p.id.slice(0, 8)})`).join(', ')}`
    }
  }
  return { row: { id: found.project.id, name: found.project.name } }
}

export interface ResolvedTemplate {
  id: string
  name: string
}

/**
 * Resolve a task template WITHIN a project by id prefix, then by exact
 * (case-insensitive) name — the CLI's `resolveTaskTemplate` order and messages
 * (cli/src/commands/tasks/_shared.ts).
 *
 * Project-scoped on purpose: template names are only unique per project, so an
 * unscoped lookup would resolve "Bugfix" to another project's template.
 * `resolveByIdPrefix` cannot serve this — its `where` is a call-site literal and
 * the project id here is caller-derived.
 */
export async function resolveTemplateRef(
  db: SlayzoneDb,
  projectId: string,
  ref: string
): Promise<Resolved<ResolvedTemplate>> {
  const owned = await ownedRowsClause('task_templates')
  const byPrefix = await db.all<ResolvedTemplate>(
    `SELECT id, name FROM task_templates WHERE id LIKE ? || '%' AND project_id = ?${owned.sql} LIMIT 2`,
    [ref, projectId, ...owned.params]
  )
  if (byPrefix.length === 1) return { row: byPrefix[0] }
  if (byPrefix.length > 1) {
    return {
      status: 400,
      error: `Ambiguous template id "${ref}". Matches: ${byPrefix.map((r) => r.id.slice(0, 8)).join(', ')}`
    }
  }

  const byName = await db.all<ResolvedTemplate>(
    `SELECT id, name FROM task_templates WHERE project_id = ? AND LOWER(name) = LOWER(?)${owned.sql} LIMIT 2`,
    [projectId, ref, ...owned.params]
  )
  if (byName.length === 1) return { row: byName[0] }
  if (byName.length > 1) return { status: 400, error: `Ambiguous template name "${ref}".` }

  return { status: 404, error: `Template not found: "${ref}"` }
}

/** First value of an Express query param (string | string[] | undefined → string | undefined). */
export function queryString(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
  return undefined
}
