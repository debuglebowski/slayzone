/**
 * The REST and MCP half of the owner checks (T-18): what both gates share — reading
 * the ids a request names, deciding them through the ONE access function
 * (`access.ts`), the refusal's audit line — plus the per-request scope the route
 * handlers' own lookups run under.
 *
 * Every decision is `canAccess` / `createAccessScope` (T-16's `mayAccessProject` on the
 * resource's project). What lives here is only how REST ADDRESSES things: the slay CLI
 * names a row by an id PREFIX and a project by id or name substring, so "may the
 * caller use this reference?" becomes "does it match a row in a project the scope
 * allows?" — `accessibleProjectIds()`, never a second rule.
 *
 * @module api/http/owner-scope
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { getSlayzoneHomeDir, getStorageDir, type SlayzoneDb } from '@slayzone/platform'
import { securityEvent } from '@slayzone/platform/security-log'
import { maxRole, projectNotInTransitSql, roleAtLeast } from '@slayzone/projects/server'
import { matchProjectRef, type ProjectRefMatch } from '@slayzone/projects-contracts'
import {
  hubStateRoots,
  isPathKind,
  type AccessRequest,
  type AccessRole,
  type AccessScope,
  type ResourceKind
} from '../access'
import type { HttpIdRef, HttpOwnerRule } from '../http-owner-policy'

/** The facts `canAccess` needs, for a REST or MCP caller on a hub with login. */
export function httpAccessRequest(userId: string | null): AccessRequest {
  return {
    authRequired: true,
    principal: userId ? { userId } : null,
    // The hub's state dir and its storage (artifact files live under
    // `<storage>/artifacts/<taskId>`, which access.ts gives to that task).
    hubRoots: hubStateRoots([getStorageDir(), getSlayzoneHomeDir()])
  }
}

// ── the per-request scope ─────────────────────────────────────────────────────

/**
 * The scope of the `user` or `admin` request being handled, set by the REST gate
 * around each of the route's handlers (`owner-routes.ts`). `resolve.ts` reads it so an
 * id prefix or a project name only ever matches the caller's own rows. Absent — a hub
 * without login, an `open` route, a caller outside a route — nothing is restricted:
 * the gate has already decided every id such a request names.
 */
const scopeStore = new AsyncLocalStorage<AccessScope>()

export function runInOwnerScope<T>(scope: AccessScope, fn: () => T): T {
  return scopeStore.run(scope, fn)
}

export function currentOwnerScope(): AccessScope | null {
  return scopeStore.getStore() ?? null
}

const projectIdsMemo = new WeakMap<AccessScope, Promise<string[] | null>>()

/** The caller's accessible project ids, once per scope; null = unrestricted. */
export function scopedProjectIds(scope: AccessScope): Promise<string[] | null> {
  let p = projectIdsMemo.get(scope)
  if (!p) {
    p = scope.accessibleProjectIds()
    projectIdsMemo.set(scope, p)
  }
  return p
}

/**
 * How each kind a REST route addresses by prefix reaches its project — the same paths
 * `access.ts` resolves a row by. Keyed by kind, and by the table `resolve.ts` is handed.
 */
interface RowSource {
  table: string
  /** The row's project. */
  project: string
  /**
   * Rows of the caller's own that belong to no project, as SQL over `table` with one
   * `?` for the caller's user id: a VIEW's artifacts and folders are their user's
   * (`view_artifact_owners`, access.ts `artifactOwner`).
   */
  own?: string
}

/** A view's artifact or folder row of the caller's (`?` = their user id). */
const ownViewRows = (table: string): string =>
  `(${table}.owner_kind = 'view' AND ${table}.task_id IN
     (SELECT o.id FROM view_artifact_owners o WHERE o.user_id = ? AND o.erasing = 0))`

const PROJECT_OF: Partial<Record<ResourceKind, RowSource>> = {
  project: { table: 'projects', project: 'id' },
  task: { table: 'tasks', project: 'project_id' },
  artifact: {
    table: 'task_artifacts',
    project: '(SELECT t.project_id FROM tasks t WHERE t.id = task_artifacts.task_id)',
    own: ownViewRows('task_artifacts')
  },
  artifactFolder: {
    table: 'artifact_folders',
    project: '(SELECT t.project_id FROM tasks t WHERE t.id = artifact_folders.task_id)',
    own: ownViewRows('artifact_folders')
  },
  tag: { table: 'tags', project: 'project_id' },
  template: { table: 'task_templates', project: 'project_id' },
  automation: { table: 'automations', project: 'project_id' },
  // The owner-only views of the same rows (T-100): same tables, decided per row.
  taskOwner: { table: 'tasks', project: 'project_id' },
  projectOwner: { table: 'projects', project: 'id' }
}

const OWNER_KINDS: ReadonlySet<ResourceKind> = new Set(['taskOwner', 'projectOwner'])

const KIND_OF_TABLE: Record<string, ResourceKind> = Object.fromEntries(
  Object.entries(PROJECT_OF)
    .filter(([kind]) => !OWNER_KINDS.has(kind as ResourceKind))
    .map(([kind, v]) => [v!.table, kind as ResourceKind])
)

/** `AND <project expr> IN (…)` for rows of `kind` (or `0` when the caller has none). */
async function projectClause(
  scope: AccessScope,
  projectExpr: string
): Promise<{ sql: string; params: string[] }> {
  const ids = await scopedProjectIds(scope)
  if (ids === null) return { sql: '', params: [] }
  if (ids.length === 0) return { sql: ' AND 0', params: [] }
  return { sql: ` AND ${projectExpr} IN (${ids.map(() => '?').join(', ')})`, params: ids }
}

/** {@link projectClause} for `source`'s rows, plus the caller's own rows in no project. */
async function rowsClause(
  scope: AccessScope,
  source: RowSource
): Promise<{ sql: string; params: string[] }> {
  const inProjects = await projectClause(scope, source.project)
  if (!source.own || !scope.userId || inProjects.sql === '') return inProjects
  const projects = inProjects.sql === ' AND 0' ? '0' : inProjects.sql.slice(' AND '.length)
  return {
    sql: ` AND (${projects} OR ${source.own})`,
    params: [...inProjects.params, scope.userId]
  }
}

/**
 * For `resolve.ts`: the clause that keeps a lookup on `table` to the current request's
 * projects (and, for artifacts, their own views). Empty outside a guarded (`user` or
 * `admin`) request on a hub with login, and for a table that holds no user content.
 */
export async function ownedRowsClause(table: string): Promise<{ sql: string; params: string[] }> {
  const scope = currentOwnerScope()
  const kind = KIND_OF_TABLE[table]
  if (!scope || !kind) return { sql: '', params: [] }
  return rowsClause(scope, PROJECT_OF[kind]!)
}

/**
 * The rows of `table` the current request may see, in order. {@link ownedRowsClause}
 * cuts by project; a shared project still holds private tasks of others (T-100), so a
 * resolver that names what it found (an ambiguity) cuts each row too. Unchanged
 * outside an enforcing request.
 */
export async function visibleRowsOf<T extends { id: string }>(
  table: string,
  rows: readonly T[]
): Promise<T[]> {
  const scope = currentOwnerScope()
  const kind = KIND_OF_TABLE[table]
  if (!scope?.enforcing || !kind) return [...rows]
  const out: T[] = []
  for (const row of rows) if (await scope.allows({ kind, id: row.id })) out.push(row)
  return out
}

/** For a list handler's own SQL: `AND <column> IN (caller's projects)`, or nothing. */
export async function ownedProjectsClause(
  column: string
): Promise<{ sql: string; params: string[] }> {
  const scope = currentOwnerScope()
  return scope ? projectClause(scope, column) : { sql: '', params: [] }
}

/** The current request's project ids for a domain call that takes them; null = all. */
export async function ownedProjectIdsOrAll(): Promise<string[] | null> {
  const scope = currentOwnerScope()
  return scope ? scopedProjectIds(scope) : null
}

/**
 * The ids of every task the current request may see, for a scan across tasks (artifact
 * search's `--all-tasks`); null = unrestricted. A shared project still holds private
 * tasks of others (T-100), so the caller's projects alone are no bound: each task of
 * those projects is decided through the access function. (Sharing never reaches past a
 * project's people, so no task outside the caller's projects can be visible to them.)
 */
export async function visibleTaskIdsOrAll(db: SlayzoneDb): Promise<string[] | null> {
  const scope = currentOwnerScope()
  if (!scope?.enforcing) return null
  return visibleTaskIds(db, scope)
}

/** {@link visibleTaskIdsOrAll} for a given scope (enforcing). */
export async function visibleTaskIds(db: SlayzoneDb, scope: AccessScope): Promise<string[]> {
  const projectIds = (await scopedProjectIds(scope)) ?? []
  const candidates = await db.all<{ id: string }>(
    'SELECT id FROM tasks WHERE project_id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(projectIds)]
  )
  return scope.filter(
    candidates.map((c) => c.id),
    (id) => ({ kind: 'task', id })
  )
}

// ── deciding the ids a request names ──────────────────────────────────────────

/** Whether `raw` has any value (null included) at a dotted path (an HttpIdRef's `when`). */
export function presentAt(raw: unknown, at: string): boolean {
  let node: unknown = raw
  for (const seg of at.split('.')) {
    if (node === null || typeof node !== 'object' || !(seg in node)) return false
    node = (node as Record<string, unknown>)[seg]
  }
  return node !== undefined
}

/** Every value at `at` in `raw`, and whether one is not an id at all. */
export function idValuesAt(
  raw: unknown,
  at: string,
  except: readonly string[] = []
): { values: string[]; invalid: boolean } {
  const values: string[] = []
  let invalid = false
  const leaf = (v: unknown): void => {
    if (v === null || v === undefined) return
    if (typeof v === 'string') {
      if (v && !except.includes(v)) values.push(v)
      return
    }
    // A number, object or nested array where an id goes: a handler would hand it to
    // its lookup as is, so it is refused rather than guessed at.
    invalid = true
  }
  const walk = (node: unknown, segs: string[]): void => {
    if (node === null || node === undefined) return
    if (segs.length === 0) {
      if (Array.isArray(node)) for (const item of node) leaf(item)
      else leaf(node)
      return
    }
    const [seg, ...rest] = segs
    if (seg === '[]') {
      if (!Array.isArray(node)) {
        if (rest.length === 0) leaf(node)
        return
      }
      for (const item of node) {
        if (rest.length === 0) leaf(item)
        else walk(item, rest)
      }
      return
    }
    if (typeof node === 'object' && !Array.isArray(node)) {
      walk((node as Record<string, unknown>)[seg!], rest)
    }
  }
  const segs = at
    .split('.')
    .flatMap((s) => (s.endsWith('[]') ? [s.slice(0, -2), '[]'] : [s]))
    .filter((s) => s !== '')
  walk(raw, segs)
  return { values, invalid }
}

/**
 * A project ref's id-prefix fallback (`resolve.ts` `resolveProjectRef`: tried only
 * when neither a full id nor a name substring matches), as SQL: `?` =
 * {@link projectIdPrefixParam}. LIKE wildcards in the ref are literal — a prefix is
 * characters, not a pattern. One definition, so the gate admits what the resolver
 * resolves.
 */
export const PROJECT_ID_PREFIX_SQL = `id LIKE ? || '%' ESCAPE '\\'`

export function projectIdPrefixParam(ref: string): string {
  return ref.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** How many prefix candidates a ref is decided over (a uuid prefix matches one). */
const PREFIX_CANDIDATES = 20

/**
 * The project a `--project <name|id>` reference names among the projects `clause`
 * keeps (and not mid-move): exact id, else exact name (any case), else a name
 * containing it, else an id prefix (projects-contracts `matchProjectRef`). The ONE
 * lookup behind both the owner check ({@link refRole}) and the route's resolver
 * (`resolveProjectRef`), so the role checked is the role on the project acted on.
 */
export async function matchProjectRefIn(
  db: SlayzoneDb,
  ref: string,
  clause: { sql: string; params: readonly string[] }
): Promise<ProjectRefMatch<{ id: string; name: string }>> {
  const rows = await db.all<{ id: string; name: string }>(
    `SELECT id, name FROM projects p
      WHERE (id = ? OR LOWER(name) LIKE ? OR ${PROJECT_ID_PREFIX_SQL})
        AND ${projectNotInTransitSql('p')}${clause.sql}
      ORDER BY (id = ?) DESC, (LOWER(name) = ?) DESC, name
      LIMIT ${PREFIX_CANDIDATES}`,
    [
      ref,
      `%${ref.toLowerCase()}%`,
      projectIdPrefixParam(ref),
      ...clause.params,
      ref,
      ref.toLowerCase()
    ]
  )
  return matchProjectRef(rows, ref)
}

/**
 * The caller's role on `value`, read the way the route reads it; null = none. A
 * prefix or project reference is decided over the ROWS it matches inside the
 * caller's projects — each through the access function, since a member's project
 * still holds tasks it may not see (a private task, T-100). The best role wins: the
 * route's own resolver then picks among rows of those same projects.
 */
export async function refRole(
  db: SlayzoneDb,
  scope: AccessScope,
  ref: HttpIdRef,
  value: string
): Promise<AccessRole | null> {
  if (ref.match === 'taskSession') {
    return /^[^:]+:[^:]+$/.test(value) ? scope.roleOf({ kind: ref.kind, id: value }) : 'manage'
  }
  if (ref.match === 'exact') return scope.roleOf({ kind: ref.kind, id: value })
  const source =
    ref.match === 'projectRef'
      ? PROJECT_OF[ref.kind === 'projectOwner' ? 'projectOwner' : 'project']
      : PROJECT_OF[ref.kind]
  if (!source) return scope.roleOf({ kind: ref.kind, id: value })
  let rows: Array<{ id: string }>
  if (ref.match === 'projectRef') {
    // Exactly the project(s) the route's resolver decides among: the role on the
    // project it then acts on, never the best role of every name containing `value`.
    const found = await matchProjectRefIn(db, value, await projectClause(scope, source.project))
    rows =
      found.kind === 'match' ? [found.project] : found.kind === 'ambiguous' ? found.projects : []
  } else {
    const clause = await rowsClause(scope, source)
    rows = await db.all<{ id: string }>(
      `SELECT id FROM ${source.table} WHERE id LIKE ? || '%'${clause.sql} LIMIT ${PREFIX_CANDIDATES}`,
      [value, ...clause.params]
    )
  }
  // Not enforcing (no login): the row exists, that is all there is to decide.
  if (!scope.enforcing) return rows.length > 0 ? 'manage' : null
  let best: AccessRole | null = null
  for (const row of rows) best = maxRole(best, await scope.roleOf({ kind: ref.kind, id: row.id }))
  return best
}

/** Whether the caller may use `value` the way the route reads it (at `need`). */
export async function refAllowed(
  db: SlayzoneDb,
  scope: AccessScope,
  ref: HttpIdRef,
  value: string,
  need: AccessRole = 'view'
): Promise<boolean> {
  return roleAtLeast(await refRole(db, scope, ref, value), need)
}

export interface DeniedRef {
  readonly ref: HttpIdRef
  /** The refused value; absent when the value was not an id at all. */
  readonly value?: string
  /** `not_owner`: the caller cannot see it (404). `insufficient_role`: it can, but its
   *  role is below what the route needs (403, T-100). */
  readonly reason: 'not_owner' | 'insufficient_role'
}

/** The first id the request names that the caller may not use at `need`, or null. */
export async function firstDeniedRef(
  db: SlayzoneDb,
  scope: AccessScope,
  refs: readonly HttpIdRef[],
  raw: unknown,
  need: AccessRole = 'view'
): Promise<DeniedRef | null> {
  for (const ref of refs) {
    if (ref.when !== undefined && !presentAt(raw, ref.when)) continue
    const { values, invalid } = idValuesAt(raw, ref.at, ref.except)
    if (invalid) return { ref, reason: 'not_owner' }
    for (const value of values) {
      const role = await refRole(db, scope, ref, value)
      if (role === null) return { ref, value, reason: 'not_owner' }
      if (!roleAtLeast(role, need)) return { ref, value, reason: 'insufficient_role' }
    }
  }
  return null
}

/** The role a REST route needs (T-100): its rule's, else GET reads and the rest change. */
export function restNeedOf(rule: HttpOwnerRule, method: string): AccessRole {
  return rule.need ?? (method.toUpperCase() === 'GET' ? 'view' : 'edit')
}

/** The role an MCP tool needs: its rule's, else `edit` (a tool may change anything). */
export function mcpNeedOf(rule: HttpOwnerRule): AccessRole {
  return rule.need ?? 'edit'
}

/**
 * The one audit line of an owner refusal (`authz.denied`, like T-15's and T-17's).
 * A path can carry a user's directory names: its kind is recorded, never the path.
 */
export function auditOwnerDenied(opts: {
  target: string
  reason: 'not_owner' | 'owner_unclassified' | 'no_principal' | 'insufficient_role'
  actor?: string | null
  ip?: string | null
  route?: string | null
  denied?: DeniedRef
  status?: number
}): void {
  const { denied } = opts
  securityEvent({
    event: 'authz.denied',
    outcome: 'denied',
    ...(opts.actor !== undefined ? { actor: opts.actor } : {}),
    ...(opts.ip !== undefined ? { ip: opts.ip } : {}),
    ...(opts.route !== undefined ? { route: opts.route } : {}),
    targetKind: 'procedure',
    targetId: opts.target,
    detail: {
      reason: opts.reason,
      ...(denied ? { resource: denied.ref.kind, at: denied.ref.at } : {}),
      ...(denied?.value && !isPathKind(denied.ref.kind) ? { resourceId: denied.value } : {}),
      ...(opts.status ? { status: opts.status } : {})
    }
  })
}
