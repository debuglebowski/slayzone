/**
 * Which user content each `user` and `admin` tRPC procedure touches, and how the owner
 * gate (`owner-gate.ts`) keeps it to its owner on a hub that requires login (T-17).
 *
 * SAME SHAPE AS `admin-policy.ts` and `scopes.ts`: one explicit flat map keyed by
 * procedure path, cross-checked against the LIVE router in `owner-policy.test.ts`. A
 * procedure with no entry fails that test by name, and is refused at runtime on a hub
 * with login (fail closed). `open` procedures are not owner questions and have no
 * entry. `admin` ones are (T-106): the admin role decides who may MANAGE something,
 * never whose content they may read (O-6), so they are marked like any other.
 *
 * Every entry carries one MARK:
 *
 *   id-checked      the input names user content (`ids`). Each id must pass the access
 *                   function (`access.ts`) before the handler runs; one that does not
 *                   — someone else's, or missing, or ownerless — answers NOT_FOUND
 *                   with one `authz.denied` line. Some also filter their result
 *                   (`output`).
 *   list-filtered   the result, or each event of a subscription, is cut to what the
 *                   caller may access (`output` / `events`). Filtering happens on the
 *                   SERVER, never trusting a client-supplied filter.
 *   no-owned-input  names nothing a user owns (`why` says what it touches instead).
 *
 * THE DECISION is never made here: an entry only says WHERE the ids are. Whether an
 * id is accessible is `canAccess` — so sharing (T-100) changes no entry.
 *
 * Inert without login: on the desktop app's hub (`SLAYZONE_HUB_REQUIRE_LOGIN=0`) the
 * gate returns before reading this map.
 *
 * @module api/owner-policy
 */
import { currentSecurityContext } from '@slayzone/platform/security-log'
import { settingProjectId } from '@slayzone/settings-core/server'
import type { AccessRole, AccessScope, OwnedResource, ResourceKind } from './access'
import type { AccessClass } from './admin-policy'

export type OwnerMark = 'id-checked' | 'list-filtered' | 'no-owned-input'

/**
 * Whether a procedure, route or tool of T-15 class `cls` is an owner question: every
 * one but an `open` one. An unclassified one (undefined) is, so it fails closed.
 */
export const isOwnerQuestion = (cls: AccessClass | undefined): boolean => cls !== 'open'

/**
 * Where ids sit in the raw input. Dotted segments; `x[]` is an array (of ids, or of
 * objects when more segments follow), `x{}` a record whose KEYS are ids, and an empty
 * path the input itself. An absent or null id is skipped — the handler decides
 * whether it is required.
 */
export interface IdRef {
  readonly at: string
  readonly kind: ResourceKind
}

/** For inputs whose id kind depends on a sibling field. `sample` builds an input for
 *  one resource, so the contract test can still generate its case. */
export interface CustomRef {
  readonly pick: (raw: unknown) => OwnedResource[]
  readonly sample: { readonly kind: ResourceKind; readonly input: (id: string) => unknown }
}

export type Ref = IdRef | CustomRef

/** Rewrites a procedure's result to what the scope allows. */
export type OutputFilter = (data: unknown, scope: AccessScope) => Promise<unknown>

/** An event the subscriber must not see. */
export const DROP: unique symbol = Symbol('owner-policy.drop')

export interface StreamState {
  readonly scope: AccessScope
  /** The subscriber's user id. */
  readonly userId: string
}

/**
 * Decides one event. Runs SYNCHRONOUSLY inside the emitter's call first (so the
 * acting user is still on the async context); may return a promise for the rest.
 */
export type EventFilter = (event: unknown, state: StreamState) => unknown | Promise<unknown>

export interface OwnerRule {
  readonly mark: OwnerMark
  readonly ids?: readonly Ref[]
  /**
   * The role every named id needs (T-100). Unset: a query or subscription needs
   * `view`, a mutation `edit` (`needOf` in owner-gate.ts). Set it where that default is
   * wrong: `manage` for who-gets-in changes, `view` for a mutation that only touches
   * the caller's own view (opening a window on a task).
   */
  readonly need?: AccessRole
  /** At least one of these `at`s must be present: without one the call would act on,
   *  or create, something with no owner. */
  readonly needsOne?: readonly string[]
  readonly output?: OutputFilter
  readonly events?: EventFilter
  /**
   * Called per keystroke (terminal input): a decision is reused on the caller's socket
   * for `STREAM_DECISION_TTL_MS`, as a live stream reuses one, and dropped at once on
   * an access change (`invalidateAccessCache`). See `checkOwnership`.
   */
  readonly perKeystroke?: true
  readonly why?: string
}

// ── building blocks ───────────────────────────────────────────────────────────

const ref =
  (kind: ResourceKind) =>
  (at: string): IdRef => ({ at, kind })
const project = ref('project')
const task = ref('task')
const tab = ref('tab')
const session = ref('session')
const path = ref('path')
const tree = ref('pathTree')
/** A path the hub opens on its OWN disk for the caller: inside one of their roots, or
 *  refused — never hub-wide (N1). `path` stays for a folder about to become a root (a
 *  new project, a new worktree) and for what the handler bounds itself. */
const owned = ref('ownedPath')
const artifact = ref('artifact')
const folder = ref('artifactFolder')
/** The owner an artifact operation names as its `taskId`: a task, or one of the caller's
 *  views (its artifact owner id, `artifacts.viewOwner`). */
const artOwner = ref('artifactOwner')
const proc = ref('process')
const tag = ref('tag')
const template = ref('template')
const aiItem = ref('aiConfigItem')
const group = ref('projectGroup')
const automation = ref('automation')
const computer = ref('computer')
const taskMove = ref('taskMove')
/** The computer side of a task / project (T-100): its one owner user, never shared. */
const taskOwner = ref('taskOwner')
const projOwner = ref('projectOwner')
/** Running a task / project on one's OWN computer (T-100): anyone who may edit it. */
const taskRunner = ref('taskRunner')
const projRunner = ref('projectRunner')

const checked = (...ids: Ref[]): OwnerRule => ({ mark: 'id-checked', ids })
/** {@link OwnerRule.perKeystroke}: terminal input, asked per keystroke. */
const keystroke = (rule: OwnerRule): OwnerRule => ({ ...rule, perKeystroke: true })
/** A rule that needs `need` on its ids instead of the query/mutation default. */
const needing = (need: AccessRole, rule: OwnerRule): OwnerRule => ({ ...rule, need })
/**
 * A computer target (`{ taskId, projectId, computerId }`) picks where an op runs:
 * each of its ids is the caller's to name, or user B could aim A's task and the op
 * would run on A's computer, inside A's folders. Its path is checked as well. Each id
 * needs edit, and the op runs on the CALLER's own computer only (T-100: placement).
 */
const TARGET: Ref[] = [
  taskRunner('target.taskId'),
  projRunner('target.projectId'),
  ref('computer')('target.computerId')
]
const listed = (output: OutputFilter): OwnerRule => ({ mark: 'list-filtered', output })
const streamed = (events: EventFilter): OwnerRule => ({ mark: 'list-filtered', events })
const none = (why: string): OwnerRule => ({ mark: 'no-owned-input', why })
const then = (rule: OwnerRule, output: OutputFilter): OwnerRule => ({ ...rule, output })

/**
 * An aggregate (a sum over rows) cannot be cut after the fact: its handler asks the
 * access scope for the caller's projects and aggregates only those
 * (`ownedProjectIds` in owner-gate.ts). The gate leaves the result as it is.
 */
export const SCOPED_IN_HANDLER: OutputFilter = async (data) => data

const res = (kind: ResourceKind, id: unknown): OwnedResource | null =>
  typeof id === 'string' && id ? { kind, id } : null

const isResource = (r: OwnedResource | null): r is OwnedResource => r !== null

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** The session, tab or task a direct-link target reaches, by its `kind`. */
const directTargetResource = (t: unknown): OwnedResource | null =>
  !isRecord(t)
    ? null
    : t.kind === 'pty'
      ? res('session', t.sessionId)
      : t.kind === 'chat'
        ? res('tab', t.tabId)
        : t.kind === 'task'
          ? res('taskRunner', t.taskId)
          : null

// ── output filters ────────────────────────────────────────────────────────────

/** An array of rows, each naming its resource in `field`. A row with no value there
 *  has no owner path and is dropped — unless `keepNull` (a hub-wide row, e.g. a global
 *  AI-config item). */
const rows =
  (field: string, kind: ResourceKind, keepNull = false): OutputFilter =>
  async (data, scope) => {
    if (!Array.isArray(data)) return data
    // Decided in bulk first (a board's tasks: a few queries, not three per row).
    await scope.prime(
      data.flatMap((row) => {
        const r = isRecord(row) ? res(kind, row[field]) : null
        return r ? [r] : []
      })
    )
    const out: unknown[] = []
    for (const row of data) {
      const id = isRecord(row) ? row[field] : undefined
      if (id === null || id === undefined) {
        if (keepNull) out.push(row)
        continue
      }
      const r = res(kind, id)
      if (r && (await scope.allows(r))) out.push(row)
    }
    return out
  }

/**
 * A stream whose every event is a full snapshot (a list): each subscriber gets its
 * cut of it, but only when that cut differs from the last one it got. Another user's
 * change leaves the cut as it was, so it reaches this subscriber as nothing at all —
 * not as a repeat that would reveal that something happened. The first cut is always
 * sent: it is the subscriber's initial state.
 */
const snapshotRows = (field: string, kind: ResourceKind): EventFilter => {
  const last = new WeakMap<StreamState, string>()
  const cut = rows(field, kind)
  return async (event, state) => {
    const out = await cut(event, state.scope)
    const key = JSON.stringify(out)
    if (last.get(state) === key) return DROP
    last.set(state, key)
    return out
  }
}

/**
 * A terminal session a computer still runs from a previous hub run (terminal
 * unattached-sessions): its computer's owner manages it — and when it belongs to a
 * task (`<taskId>:<tabId>`), only one who may access that task too. A session with no
 * task has its computer as its only owner (review L2).
 */
const TASK_TAB_SESSION = /^[^:]+:[^:]+$/
const unattachedResources = (row: unknown): OwnedResource[] => {
  if (!isRecord(row)) return []
  const out: OwnedResource[] = []
  const computer = res('computer', row.computerId)
  if (computer) out.push(computer)
  if (typeof row.sessionId === 'string' && TASK_TAB_SESSION.test(row.sessionId)) {
    const session = res('session', row.sessionId)
    if (session) out.push(session)
  }
  return out
}
const unattachedTarget: CustomRef = {
  pick: unattachedResources,
  sample: { kind: 'computer', input: (id) => ({ computerId: id, sessionId: 'no-task-session' }) }
}
const unattachedRows: OutputFilter = async (data, scope) => {
  if (!Array.isArray(data)) return data
  const out: unknown[] = []
  for (const row of data) {
    const resources = unattachedResources(row)
    if (resources.length > 0 && (await scope.allowsAll(resources))) out.push(row)
  }
  return out
}
/** {@link unattachedRows} for a stream of full snapshots (see `snapshotRows`). */
const unattachedSnapshots = (): EventFilter => {
  const last = new WeakMap<StreamState, string>()
  return async (event, state) => {
    const out = await unattachedRows(event, state.scope)
    const key = JSON.stringify(out)
    if (last.get(state) === key) return DROP
    last.set(state, key)
    return out
  }
}

/** Rows of a process list: the task when set, else the project. */
/**
 * A task's artifact links (`artifacts.linksByTask`, `{ links, artifacts, folders }`):
 * a link grants nothing, so each link, linked artifact and linked folder is kept only
 * when the caller may access that entry itself (its owning task, or a grant on it).
 * Shared with the REST list (`http-owner-policy.ts`).
 */
export async function cutArtifactLinks(data: unknown, scope: AccessScope): Promise<unknown> {
  if (!isRecord(data)) return data
  const keep = async (
    list: unknown,
    toResource: (row: Record<string, unknown>) => OwnedResource | null
  ): Promise<unknown[]> => {
    const out: unknown[] = []
    for (const row of Array.isArray(list) ? list : []) {
      if (!isRecord(row)) continue
      const r = toResource(row)
      if (r && (await scope.allows(r))) out.push(row)
    }
    return out
  }
  return {
    ...data,
    links: await keep(data.links, (row) =>
      row.artifact_id ? res('artifact', row.artifact_id) : res('artifactFolder', row.folder_id)
    ),
    artifacts: await keep(data.artifacts, (row) => res('artifact', row.id)),
    folders: await keep(data.folders, (row) => res('artifactFolder', row.id))
  }
}
const artifactLinks: OutputFilter = cutArtifactLinks

const processRows: OutputFilter = async (data, scope) => {
  if (!Array.isArray(data)) return data
  const out: unknown[] = []
  for (const row of data) {
    if (!isRecord(row)) continue
    const r = res('process', row.id)
    if (r && (await scope.allows(r))) out.push(row)
  }
  return out
}

/** An array of ids. */
const ids =
  (kind: ResourceKind): OutputFilter =>
  (data, scope) =>
    Array.isArray(data) ? scope.filter(data, (id) => res(kind, id)) : Promise.resolve(data)

/** `taskMoves.redirects` / `projectRedirects`: id → { hubId, moveId }; the move decides each entry. */
const redirectsByMove: OutputFilter = async (data, scope) => {
  if (!isRecord(data)) return data
  const out: Record<string, unknown> = {}
  for (const [taskId, v] of Object.entries(data)) {
    const r = isRecord(v) ? res('taskMove', v.moveId) : null
    if (r && (await scope.allows(r))) out[taskId] = v
  }
  return out
}

/** A record keyed by ids. */
const keyed =
  (kind: ResourceKind): OutputFilter =>
  async (data, scope) => {
    if (!isRecord(data)) return data
    await scope.prime(Object.keys(data).flatMap((k) => res(kind, k) ?? []))
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(data)) {
      const r = res(kind, k)
      if (r && (await scope.allows(r))) out[k] = v
    }
    return out
  }

/** One id or null: null when not accessible. */
const oneOrNull =
  (kind: ResourceKind): OutputFilter =>
  async (data, scope) => {
    const r = res(kind, data)
    return r && (await scope.allows(r)) ? data : null
  }

/** `taskColumns` (`encoding: 'columns'`): each row its values in `keys` order — cut
 *  like `tasks`, by the `id` column. No `id` column: no row can be decided, none kept. */
const taskColumns: OutputFilter = async (data, scope) => {
  if (!isRecord(data) || !Array.isArray(data.keys) || !Array.isArray(data.values)) return null
  const at = data.keys.indexOf('id')
  if (at < 0) return { ...data, values: [] }
  return {
    ...data,
    values: await scope.filter(data.values as unknown[], (v) =>
      Array.isArray(v) ? res('task', v[at]) : null
    )
  }
}

/** Each field a board (or its rows) answers with, and how it is cut to the caller. */
const BOARD_FIELDS: Record<string, OutputFilter> = {
  tasks: rows('id', 'task'),
  taskColumns,
  projects: rows('id', 'project'),
  tags: rows('project_id', 'project'),
  taskTags: keyed('task'),
  blockedTaskIds: ids('task'),
  nextTaskIds: (d, scope) => successors(d, scope),
  // A flag on the whole board, no row in it.
  archivedExcluded: async (d) => d,
  // The board revision it is up to (`board-revisions`): hub-wide counters, no row.
  epoch: async (d) => d,
  revision: async (d) => d
}

/** `task.loadBoardChanges`: a board delta, cut like the board. The changed task ids
 *  are cut as the live `tasks-changed` event cuts them (`tasksChangedEvents`): a task
 *  the caller may not see is not named, nor is its row sent. */
const BOARD_CHANGES_FIELDS: Record<string, OutputFilter> = {
  ...BOARD_FIELDS,
  taskIds: ids('artifactOwner'),
  allTaskTags: keyed('task'),
  // Which board lists changed, and why a whole board is due: names, no rows.
  parts: async (d) => d,
  full: async (d) => d,
  reason: async (d) => d
}

const filterFields =
  (fields: Record<string, OutputFilter>): OutputFilter =>
  async (data, scope) => {
    if (!isRecord(data)) return data
    const out: Record<string, unknown> = {}
    for (const [key, cut] of Object.entries(fields)) {
      if (key in data) out[key] = await cut(data[key], scope)
    }
    return out
  }

/** `task.loadBoardData` / `task.loadBoardRows`: the board (or a few of its rows),
 *  cut to the caller's projects. Fails closed: a field not in {@link BOARD_FIELDS}
 *  is dropped, so a new one (as `taskColumns` once was) cannot pass every row
 *  through uncut. */
const board = filterFields(BOARD_FIELDS)
const boardChanges = filterFields(BOARD_CHANGES_FIELDS)

/** `reports.recentSince`: the rows and refs of tasks the caller may see (an asked task
 *  it may not see answers no ref: the client drops its rows, as for a deleted one). */
const recentReportsPage = filterFields({
  reports: rows('taskId', 'task'),
  refs: keyed('task'),
  full: async (d) => d,
  cursor: async (d) => d
})

const visibleRow =
  (kind: ResourceKind): OutputFilter =>
  async (data, scope) => {
    const resource = isRecord(data) ? res(kind, data.id) : null
    return resource && (await scope.allows(resource)) ? data : null
  }

const taskOpenDetails = filterFields({
  // The input gate already checks the requested task. Its assigned tags use the
  // same access rule as tags.getForTask, including on an individually shared task.
  task: SCOPED_IN_HANDLER,
  taskTags: SCOPED_IN_HANDLER,
  project: visibleRow('project'),
  tags: BOARD_FIELDS.tags,
  parentTask: visibleRow('task'),
  subTasks: BOARD_FIELDS.tasks
})

/** `loadBoardRows`' `nextTaskIds`: a row's successor is the next row of the WHOLE
 *  board, which may be another owner's task. An entry stays only when both its
 *  row and its successor are the caller's; a dropped entry makes the client
 *  refuse the patch and reload its (filtered) board instead. */
const successors: OutputFilter = async (data, scope) => {
  if (!isRecord(data)) return data
  await scope.prime(
    Object.entries(data).flatMap(([k, v]) => [res('task', k), res('task', v)].filter(isResource))
  )
  const out: Record<string, string | null> = {}
  for (const [k, v] of Object.entries(data)) {
    const row = res('task', k)
    if (!row || !(await scope.allows(row))) continue
    if (v === null) {
      out[k] = null
      continue
    }
    const next = res('task', v)
    if (next && (await scope.allows(next))) out[k] = v as string
  }
  return out
}

/** Project folders: a group shows when it is empty or holds one of the caller's
 *  projects (`projectGroup` in access.ts). Every group mutation answers a
 *  `{ projects, groups }` snapshot of the whole sidebar; both halves are cut. */
const groups: OutputFilter = async (data, scope) => {
  const cutGroups = (g: unknown) => rows('id', 'projectGroup')(g, scope)
  if (Array.isArray(data)) return cutGroups(data)
  if (!isRecord(data)) return data
  return {
    ...data,
    ...('projects' in data ? { projects: await rows('id', 'project')(data.projects, scope) } : {}),
    ...('groups' in data ? { groups: await cutGroups(data.groups) } : {})
  }
}

/** `integrations.getConnectionUsage`: which projects use a (hub-wide) connection —
 *  cut to the caller's, counts recomputed from what is left. */
const connectionUsage: OutputFilter = async (data, scope) => {
  if (!isRecord(data) || !Array.isArray(data.projects)) return data
  const projects = (await rows('project_id', 'project')(data.projects, scope)) as {
    has_mapping?: boolean
    linked_task_count?: number
  }[]
  return {
    ...data,
    projects,
    mapped_project_count: projects.filter((p) => p.has_mapping).length,
    linked_task_count: projects.reduce((n, p) => n + (p.linked_task_count ?? 0), 0)
  }
}

/**
 * A project-keyed hub setting (`ai_providers:<projectId>`, `ai_instruction_variant:…`)
 * is its project's (T-108): named by `key`, it must be accessible; in a settings map,
 * one whose project is not is cut. Every other key is the caller's own view or
 * hub-wide (T-16 `settingScope`) and passes.
 */
const settingKey = (at: string): CustomRef => ({
  pick: (raw) => {
    const key = isRecord(raw) ? raw[at] : undefined
    const r = res('project', typeof key === 'string' ? settingProjectId(key) : null)
    return r ? [r] : []
  },
  sample: { kind: 'project', input: (id) => ({ key: `ai_providers:${id}`, value: '[]' }) }
})

/** `settings.getMany`: each key's project, as {@link settingKey} picks one. */
const settingKeys = (at: string): CustomRef => ({
  pick: (raw) => {
    const keys = isRecord(raw) && Array.isArray(raw[at]) ? raw[at] : []
    return keys.flatMap((key) => {
      const r = res('project', typeof key === 'string' ? settingProjectId(key) : null)
      return r ? [r] : []
    })
  },
  sample: { kind: 'project', input: (id) => ({ keys: [`ai_providers:${id}`] }) }
})

/**
 * `taskMoves.import`: the project the tasks arrive in decides. A project move brings
 * its project, new here (the import refuses an id that exists), so it names nothing
 * owned, like `projects.create`: the importer becomes the project's owner.
 */
const importTarget: CustomRef = {
  pick: (raw) => {
    if (!isRecord(raw) || (isRecord(raw.bundle) && raw.bundle.project !== undefined)) return []
    const r = res('project', raw.targetProjectId)
    return r ? [r] : []
  },
  sample: {
    kind: 'project',
    input: (id) => ({
      sourceHubId: 'hub',
      targetProjectId: id,
      bundle: { moveId: 'move', rootTaskIds: [], rows: {} }
    })
  }
}

const settingsMap: OutputFilter = async (data, scope) => {
  if (!isRecord(data)) return data
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(data)) {
    const r = res('project', settingProjectId(key))
    if (!r || (await scope.allows(r))) out[key] = value
  }
  return out
}

// ── event filters ─────────────────────────────────────────────────────────────

const decide = (
  r: OwnedResource | null,
  event: unknown,
  scope: AccessScope
): unknown | Promise<unknown> => {
  if (!r) return DROP
  const ok = scope.allows(r)
  return typeof ok === 'boolean' ? (ok ? event : DROP) : ok.then((y) => (y ? event : DROP))
}

/** The event names its resource in `field`; an event without one is dropped. */
const on =
  (field: string, kind: ResourceKind): EventFilter =>
  (event, { scope }) =>
    decide(isRecord(event) ? res(kind, event[field]) : null, event, scope)

/**
 * The event names the PATH SCOPE it was opened under (§9 Phase 7b): its task, else
 * its project — on a computer, so their OWNER's (T-100). One naming neither is dropped.
 */
const onScopeOwner: EventFilter = (event, ctx) =>
  isRecord(event) && typeof event.taskId === 'string'
    ? on('taskId', 'taskOwner')(event, ctx)
    : on('projectId', 'projectOwner')(event, ctx)

/**
 * A git watch's event (T-100): each person watches their own checkout, so one naming
 * its watcher reaches that user only, who must still run work on the scope. One
 * naming no watcher (a hub without login) is its scope owner's.
 */
const onWatcher: EventFilter = (event, ctx) => {
  if (!isRecord(event) || typeof event.userId !== 'string') return onScopeOwner(event, ctx)
  if (event.userId !== ctx.userId) return DROP
  return typeof event.taskId === 'string'
    ? on('taskId', 'taskRunner')(event, ctx)
    : on('projectId', 'projectRunner')(event, ctx)
}

/** The event IS the id. */
const onValue =
  (kind: ResourceKind): EventFilter =>
  (event, { scope }) =>
    decide(res(kind, event), event, scope)

/** The event is a snapshot keyed by ids (per-session stats): cut to the caller's. A
 *  snapshot of nothing but other users' ids is not sent at all (the samplers never send
 *  an empty one either, and every client replaces its map with the next). */
const onKeys =
  (kind: ResourceKind): EventFilter =>
  async (event, { scope }) => {
    if (!isRecord(event)) return DROP
    const out = (await keyed(kind)(event, scope)) as Record<string, unknown>
    return Object.keys(out).length > 0 ? out : DROP
  }

/** The first of these fields the event carries decides; none → dropped. */
const onFirst =
  (...fields: [string, ResourceKind][]): EventFilter =>
  (event, { scope }) => {
    if (!isRecord(event)) return DROP
    for (const [field, kind] of fields) {
      const r = res(kind, event[field])
      if (r) return decide(r, event, scope)
    }
    return DROP
  }

/**
 * A signal that names nothing (refetch pings, menu commands). Attributed to who
 * CAUSED it — the user on the async context when the emitter fired (tRPC sets it
 * for every call; `runWithSecurityContext`). Another user's → dropped. No user
 * (the hub itself: a timer, an automation, a REST call until T-18 attributes REST)
 * → delivered: the signal carries no content, and every subscriber refetches only
 * what it may see.
 */
const byActor: EventFilter = (event, { userId }) => {
  const actor = currentSecurityContext()?.actor
  return actor && actor !== userId ? DROP : event
}

/**
 * `notify.onTasksChanged`: a refetch ping, which may name the changed task ids
 * (`TasksChangedEvent`). Named ids are cut to the tasks the caller may see, whoever
 * caused the change — a ping naming none of them is not sent (nothing the caller can
 * see changed). One naming nothing (`taskIds` absent or null: unknown scope) is
 * attributed like {@link byActor}: the actor's own, and so are its named board
 * `parts` (another user's are stripped, the visible rows still sent).
 */
const tasksChangedEvents: EventFilter = async (event, state) => {
  // A ping naming its tasks goes to everyone who may see one of them — whoever
  // caused it: a member of a shared project sees another's edit live (T-100).
  if (isRecord(event) && Array.isArray(event.taskIds)) {
    // Named board parts (tag definitions, projects, groups) carry no content and no
    // owner: attributed like a ping naming nothing. Decided before the await, while
    // the acting user is still on the async context.
    const named = Array.isArray(event.parts) && event.parts.length > 0
    const partsReach = named && byActor(event, state) !== DROP
    // `artifactOwner`: a task as `task`, or one of the subscriber's views (a write to a
    // view's artifacts names its owner id, so its panels refresh like a task's).
    const taskIds = (await ids('artifactOwner')(event.taskIds, state.scope)) as unknown[]
    if (partsReach) return { ...event, taskIds }
    if (taskIds.length === 0) return DROP
    const { parts: _parts, ...rows } = event
    return { ...rows, taskIds }
  }
  // Naming nothing: attributed to its actor (byActor reads the async context, so it
  // runs before any await).
  return byActor(event, state)
}

// ── reasons for `no-owned-input` ──────────────────────────────────────────────

const HOST =
  'a desktop window capability (Electron host). A hub with login runs standalone, where it is a no-op or a stub that refuses'
const HUB_CONFIG = 'hub-wide configuration with no owner column'
const LIBRARY = 'the global AI-config library and its registries: hub-wide by design'
const CONNECTION =
  'integration connections are hub-wide (no owner column); the credential is never served'
const COMPUTER =
  "computer management (metadata, lifecycle): decided in the handler — the computer's owner, or an admin (computer-access.ts, T-19)"
const SELF = "the caller's own settings or client diagnostics (T-16 scopes settings per user)"
const DIRECT_GRANT =
  'a direct-link grant id: brokered only for a live grant the hub issued to this caller, matched in the handler (hub direct-link.ts rtcConnect)'
const FEEDBACK = 'feedback threads to the SlayZone team: no owner column (hub-wide)'
const TEST = 'test-only (PLAYWRIGHT=1); refused in production'
const META = 'app or hub metadata'
/** Task 557ebb72: client-local on each device now (its client host); the path stays,
 *  answering a constant and streaming nothing, for older desktops. */
const RETIRED = 'retired: client-local (theme mode, labs, shortcuts, menu, zoom, updates)'
const HUB_HOST = "the hub host's own CLI config (~/.claude, ~/.codex …), not a project"
const BACKUP =
  "the hub's database backups (T-101, O-22): files on the hub's disk under its state directory, which no route serves (access.ts refuses that directory as a `path`); this answers their names and sizes only, and restore is refused off the desktop's own hub"
const IMPORT = 'creates projects owned by the caller from a bundle the hub opens; reads nothing'
const SLACK_APP =
  "the hub's Slack app (tokens, main project, channel links): hub-wide config, admin only (admin-policy.ts); the tokens are never served"
const OWN_PHONES =
  "the caller's own phones (`push_devices`, keyed by their user id): another user's device id reads and changes nothing"
const OWN_VIEWS =
  "the caller's own views (`viewState`, per user, T-16): the view id is looked up among theirs only (`view_artifact_owners` keyed by their user id)"
const OWN_TABS =
  "the caller's own open-tab rows (`open_task_tabs`, keyed by their user id): an id that is not one of them changes nothing"
const OWN_SLAY_MODE =
  "the caller's own Slay Mode history (`slay_mode_sessions` / `slay_mode_events`, keyed by their user id): another user's session or entry id reads and changes nothing; an entry holds a task id only, never task content"
const OWN_REST =
  "the caller's own rest log, rest state and calendar (`rest_log`, the calendar tables and the refresh-token ref, keyed by their user id): nothing of another user's is named or reached"

// ── the policy ────────────────────────────────────────────────────────────────

const taskRows = rows('id', 'task')
/** `task.search`: its `tasks` cut to what the caller may see (the handler already
 *  searched the caller's projects only; this cuts private tasks in them). */
const searchHits: OutputFilter = async (data, scope) =>
  isRecord(data) && Array.isArray(data.tasks)
    ? { ...data, tasks: await taskRows(data.tasks, scope) }
    : data
const chatOpts = checked(tab('tabId'), task('taskId'))

/**
 * `history.slayMode.listSessions` (`{ sessions: [{ titles: { [taskId]: title } }] }`):
 * the caller's own history, but an entry's task id is whatever their client sent, and
 * the hub fills `titles` from its own task rows. Each title is kept only for a task the
 * caller may see, so naming someone else's task id in an entry reveals nothing.
 */
const slayModeTitles: OutputFilter = async (data, scope) => {
  if (!isRecord(data) || !Array.isArray(data.sessions)) return data
  const sessions: unknown[] = []
  for (const session of data.sessions) {
    if (!isRecord(session) || !isRecord(session.titles)) {
      sessions.push(session)
      continue
    }
    const titles: Record<string, unknown> = {}
    for (const [taskId, title] of Object.entries(session.titles)) {
      const r = res('task', taskId)
      if (r && (await scope.allows(r))) titles[taskId] = title
    }
    sessions.push({ ...session, titles })
  }
  return { ...data, sessions }
}

export const TRPC_OWNER_POLICY: Record<string, OwnerRule> = {
  // ── agent lifecycle / prompts / sessions / turns ──
  // A session's event is its one owner's; one naming only its task, the task's main runtime's.
  'agentLifecycle.onEvent': streamed(onFirst(['sessionId', 'session'], ['taskId', 'taskOwner'])),
  'agentPrompts.list': checked(taskRunner('taskId')),
  'agentPrompts.onChanged': streamed(onValue('taskRunner')),
  'agentSessions.list': checked(taskRunner('taskId')),
  'agentSessions.forTab': checked(taskRunner('taskId'), tab('tabId')),
  'agentSessions.onChanged': streamed(onValue('taskRunner')),
  'agentSessions.current': checked(taskRunner('taskId')),
  'agentSessions.recordDetected': checked(taskRunner('taskId')),
  'agentSessions.testLedger': checked(taskRunner('taskId')),
  'agentTurns.list': then(checked(taskRunner('taskId')), rows('task_id', 'taskRunner')),
  // A turn is its tab's (T-100): its owner refreshes; one naming no tab, the task's runtime.
  'agentTurns.onChanged': streamed(onFirst(['tabId', 'tab'], ['taskId', 'taskOwner'])),

  // ── AI config ──
  // Disk procedures name their PATH SCOPE (§9 Phase 7c): the project (or task) the
  // hub authorizes; the computer confines every path the ops touch to its folders, so
  // no path is checked here. The computer-level files (`projectPath: ''`) are judged
  // by that computer against its provider folders (§9 7e: no path rule here).
  'aiConfig.listItems': then(checked(project('projectId')), rows('project_id', 'project', true)),
  'aiConfig.getItem': checked(aiItem('id')),
  'aiConfig.createItem': checked(project('projectId')),
  'aiConfig.updateItem': checked(aiItem('id'), project('projectId')),
  'aiConfig.deleteItem': checked(aiItem('id')),
  'aiConfig.listProjectSelections': checked(project('projectId')),
  'aiConfig.setProjectSelection': checked(project('projectId'), aiItem('itemId')),
  'aiConfig.removeProjectSelection': checked(project('projectId'), aiItem('itemId')),
  'aiConfig.discoverContextFiles': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.getComputerFiles': none(HUB_HOST),
  'aiConfig.readContextFile': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.writeContextFile': checked(projRunner('projectId'), taskRunner('taskId')),
  // The caller's own computer's provider folders: that computer confines the path.
  'aiConfig.deleteComputerFile': none(HUB_HOST),
  'aiConfig.createComputerFile': none(HUB_HOST),
  'aiConfig.writeComputerSkill': none(HUB_HOST),
  'aiConfig.getContextTree': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.loadLibraryItem': checked(
    projRunner('projectId'),
    taskRunner('taskId'),
    aiItem('itemId')
  ),
  'aiConfig.syncLinkedFile': checked(
    projRunner('projectId'),
    taskRunner('taskId'),
    aiItem('itemId')
  ),
  'aiConfig.unlinkFile': checked(projRunner('projectId'), aiItem('itemId')),
  'aiConfig.renameContextFile': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.deleteContextFile': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.getRootInstructions': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.getLibraryInstructions': checked(aiItem('variantId')),
  'aiConfig.saveLibraryInstructions': checked(aiItem('variantId')),
  'aiConfig.listInstructionVariants': none(LIBRARY),
  'aiConfig.getProjectInstructionVariant': checked(project('projectId')),
  'aiConfig.setProjectInstructionVariant': checked(
    projRunner('projectId'),
    taskRunner('taskId'),
    aiItem('variantItemId')
  ),
  'aiConfig.saveInstructionsContent': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.saveRootInstructions': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.readProviderInstructions': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.pushProviderInstructions': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.pullProviderInstructions': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.getProjectSkillsStatus': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.readProviderSkill': checked(
    projRunner('projectId'),
    taskRunner('taskId'),
    aiItem('itemId')
  ),
  // The library item's content as a provider expects it: no project file is read.
  'aiConfig.getExpectedSkillContent': checked(aiItem('itemId')),
  'aiConfig.pullProviderSkill': checked(
    projRunner('projectId'),
    taskRunner('taskId'),
    aiItem('itemId')
  ),
  'aiConfig.listProviders': none(HUB_CONFIG),
  'aiConfig.toggleProvider': none(HUB_CONFIG),
  'aiConfig.reconcileProjectSkills': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.getProjectProviders': checked(project('projectId')),
  'aiConfig.setProjectProviders': checked(project('projectId')),
  'aiConfig.needsSync': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.getProjectStaleSkillCount': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.getProjectsStaleSkillCounts': checked(projRunner('[].projectId')),
  'aiConfig.syncAll': checked(projRunner('projectId'), taskRunner('taskId'), aiItem('itemId')),
  'aiConfig.checkSyncStatus': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.discoverMcpConfigs': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.writeMcpServer': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.removeMcpServer': checked(projRunner('projectId'), taskRunner('taskId')),
  'aiConfig.discoverComputerMcpConfigs': none(HUB_HOST),
  'aiConfig.writeComputerMcpServer': none(HUB_HOST),
  'aiConfig.removeComputerMcpServer': none(HUB_HOST),
  'aiConfig.checkSlayConfigured': {
    ...checked(projRunner('projectId'), taskRunner('taskId')),
    needsOne: ['projectId', 'taskId']
  },
  'aiConfig.setupSlay': {
    ...checked(projRunner('projectId'), taskRunner('taskId')),
    needsOne: ['projectId', 'taskId']
  },
  'aiConfig.marketplace.listRegistries': none(LIBRARY),
  'aiConfig.marketplace.ensureFresh': none(LIBRARY),
  'aiConfig.marketplace.refreshRegistry': none(LIBRARY),
  'aiConfig.marketplace.refreshAll': none(LIBRARY),
  'aiConfig.marketplace.listEntries': checked(project('projectId')),
  'aiConfig.marketplace.installSkill': checked(project('projectId')),
  'aiConfig.marketplace.checkUpdates': listed(rows('itemId', 'aiConfigItem')),
  'aiConfig.marketplace.unlinkSkill': checked(aiItem('itemId')),
  'aiConfig.marketplace.updateSkill': checked(aiItem('itemId')),

  // ── app: host capabilities, export, feedback, metadata ──
  'app.clipboard.writeFilePaths': none(HOST),
  'app.clipboard.readFilePaths': none(HOST),
  'app.clipboard.hasFiles': none(HOST),
  'app.leaderboard.getLocalStats': listed(SCOPED_IN_HANDLER),
  'app.exportImport.exportProject': needing('view', checked(project('projectId'))),
  // O-22: the caller's own projects only (export-import.ts scopes the query); the
  // whole hub is backed up at server level, never through the app.
  'app.exportImport.exportAll': listed(SCOPED_IN_HANDLER),
  'app.exportImport.testExportAllToPath': then(checked(owned('filePath')), SCOPED_IN_HANDLER),
  'app.exportImport.testExportProjectToPath': checked(project('projectId'), owned('filePath')),
  'app.exportImport.testSetTaskParent': checked(taskOwner('taskId'), taskOwner('parentId')),
  'app.usage.fetch': none(HOST),
  'app.usage.test': none(HOST),
  'app.files.pathExists': checked(owned('filePath')),
  'app.files.saveTempImage': none(HOST),
  'app.shell.openExternal': none('a URL to open'),
  'app.shell.openPath': checked(owned('absPath')),
  'app.feedback.listThreads': none(FEEDBACK),
  'app.feedback.createThread': none(FEEDBACK),
  'app.feedback.getMessages': none(FEEDBACK),
  'app.feedback.addMessage': none(FEEDBACK),
  'app.feedback.updateThreadDiscordId': none(FEEDBACK),
  'app.feedback.deleteThread': none(FEEDBACK),
  'app.meta.getVersion': none(META),
  'app.meta.getTrpcPort': none(META),
  'app.meta.isTestsPanelEnabled': none(RETIRED),
  'app.meta.setLabFlag': none(RETIRED),
  'app.meta.isLoopModeEnabled': none(RETIRED),
  'app.meta.getZoomFactor': none(RETIRED),
  'app.meta.getProtocolClientStatus': none(HOST),
  'app.meta.getRendererZoomFactor': none(HOST),
  'app.meta.checkCliInstalled': none(META),
  'app.meta.installCli': none(HOST),
  'app.meta.adjustZoom': none(RETIRED),
  'app.meta.restartForUpdate': none(RETIRED),
  'app.meta.checkForUpdates': none(RETIRED),
  'app.meta.getSidecarStatus': none(META),
  'app.meta.revealSidecarLog': none(HOST),
  'app.window.getContentBounds': none(HOST),
  'app.window.getDisplayScaleFactor': none(HOST),
  'app.window.close': none(HOST),
  'app.window.setTrafficLightPosition': none(HOST),
  'app.window.setWindowButtonVisibility': none(HOST),
  'app.window.focusRenderer': none(HOST),
  'app.window.raise': none(HOST),
  'app.shortcuts.changed': none(RETIRED),
  'app.auth.githubSystemSignIn': none('starts a GitHub sign-in for the caller'),
  'app.auth.onCallback': none(`${HOST} (fed only by the supervised hub's sidecar socket)`),
  'app.dialog.showOpenDialog': none(HOST),
  'app.browserRelay.serve': checked(taskRunner('taskId')),
  'app.browserRelay.sync': none('a browser host the caller opened (bound to its user)'),
  'app.browserRelay.reply': none('a browser host the caller opened (bound to its user)'),
  'app.browserRelay.engaged': checked(taskRunner('taskId')),
  'app.browserRelay.present': none('marks the caller as a connected desktop app'),
  'app.browserRelay.progress': none('a browser host the caller opened (bound to its user)'),
  'app.floatingAgent.setEnabled': none(HOST),
  'app.floatingAgent.setSessionId': checked(session('sessionId')),
  'app.floatingAgent.setPanelOpen': none(HOST),
  'app.floatingAgent.toggleCollapse': none(HOST),
  'app.floatingAgent.resetSize': none(HOST),
  'app.floatingAgent.detach': none(HOST),
  'app.floatingAgent.reattach': none(HOST),
  'app.floatingAgent.getState': none(HOST),
  'app.floatingAgent.getSession': none(HOST),
  'app.floatingAgent.getConfig': none(HOST),
  'app.floatingAgent.onState': none(HOST),
  'app.floatingAgent.onSessionChanged': none(HOST),
  'app.floatingAgent.onCollapseChanged': none(HOST),
  'app.taskWindows.open': needing('view', checked(task('taskId'))),
  'app.taskWindows.close': needing('view', checked(task('taskId'))),
  'app.taskWindows.list': listed(ids('task')),
  'app.taskWindows.setPrimaryActive': needing('view', checked(task('taskId'))),
  'app.taskWindows.getPrimaryActive': listed(oneOrNull('task')),
  'app.taskWindows.claimPanel': needing('view', checked(task('taskId'))),
  'app.taskWindows.releasePanel': needing('view', checked(task('taskId'))),
  'app.taskWindows.releaseAllForTask': needing('view', checked(task('taskId'))),
  'app.taskWindows.getOwnership': checked(task('taskId')),
  'app.taskWindows.getWindowId': none(HOST),
  'app.taskWindows.claimAndCloseOther': needing('view', checked(task('taskId'))),
  'app.taskWindows.claimSession': checked(session('sessionId')),
  // The whole list of open task windows: an update that held only other users'
  // tasks is not sent (desktop host only; a hub with login never emits it).
  'app.taskWindows.onListChanged': streamed(async (event, { scope }) => {
    if (!Array.isArray(event)) return DROP
    const own = (await ids('task')(event, scope)) as unknown[]
    return own.length > 0 || event.length === 0 ? own : DROP
  }),
  'app.taskWindows.onPrimaryActiveChanged': streamed((event, state) =>
    event === null ? byActor(event, state) : onValue('task')(event, state)
  ),
  'app.taskWindows.onOwnershipChanged': streamed(on('taskId', 'task')),
  'app.taskWindows.onPanelsReleasedOnClose': streamed(async (event, { scope }) => {
    if (!isRecord(event) || !Array.isArray(event.released)) return DROP
    const released = await rows('taskId', 'task')(event.released, scope)
    return (released as unknown[]).length > 0 ? { ...event, released } : DROP
  }),
  'app.taskWindows.onPanelCloseRequest': streamed(on('taskId', 'task')),

  // ── artifacts ──
  'artifacts.getByTask': checked(artOwner('taskId')),
  'artifacts.get': checked(artifact('id')),
  // A reference's candidates (`@slayzone/refs`): cut to the caller's before one is picked.
  'artifacts.resolveRef': listed(rows('id', 'artifact')),
  'artifacts.create': checked(artOwner('taskId'), folder('folderId')),
  'artifacts.update': checked(artifact('id'), folder('folderId')),
  'artifacts.delete': checked(artifact('id')),
  'artifacts.reorder': checked(artifact('[]'), artifact('artifactIds[]'), folder('folderId')),
  'artifacts.readBytesChunk': checked(artifact('id')),
  'artifacts.readContent': checked(artifact('id')),
  'artifacts.readText': checked(artifact('id')),
  'artifacts.getFilePath': checked(artifact('id')),
  'artifacts.getMtime': checked(artifact('id')),
  'artifacts.listArchive': checked(artifact('id')),
  'artifacts.readBase64': checked(artifact('id')),
  'artifacts.upload': checked(artOwner('taskId'), owned('sourcePath')),
  'artifacts.uploadBlob': checked(artOwner('taskId'), folder('folderId')),
  'artifacts.uploadChatChunk': checked(task('taskId'), tab('chatTabId')),
  'artifacts.copy': checked(
    artifact('artifactIds[]'),
    artOwner('destTaskId'),
    folder('destFolderId')
  ),
  'artifacts.move': checked(
    artifact('artifactIds[]'),
    folder('folderIds[]'),
    artOwner('sourceTaskId'),
    artOwner('destTaskId'),
    folder('destFolderId')
  ),
  'artifacts.pasteFiles': checked(
    artOwner('destTaskId'),
    folder('destFolderId'),
    owned('sourcePaths[]')
  ),
  // A directory upload walks the whole tree: every root under it must be the caller's.
  'artifacts.uploadDir': checked(artOwner('taskId'), tree('dirPath'), folder('parentFolderId')),
  'artifacts.cleanupTask': checked(task('taskId')),
  'artifacts.versionsList': checked(artifact('artifactId')),
  'artifacts.versionsRead': checked(artifact('artifactId')),
  'artifacts.versionsCreate': checked(artifact('artifactId')),
  'artifacts.versionsRename': checked(artifact('artifactId')),
  'artifacts.versionsDiff': checked(artifact('artifactId')),
  'artifacts.versionsPrune': checked(artifact('artifactId')),
  'artifacts.versionsSetCurrent': checked(artifact('artifactId')),
  'artifacts.foldersGetByTask': checked(artOwner('taskId')),
  'artifacts.foldersGetOrCreateByName': checked(artOwner('taskId')),
  'artifacts.foldersCreate': checked(artOwner('taskId'), folder('parentId')),
  'artifacts.foldersUpdate': checked(folder('id'), folder('parentId')),
  'artifacts.foldersDelete': checked(folder('id')),
  'artifacts.foldersReorder': checked(folder('parentId'), folder('folderIds[]')),
  'artifacts.onContentChanged': streamed(onValue('artifact')),
  // Links (task-artifacts links.ts): the task's own access, and each shown entry cut
  // to the caller's (a link grants nothing). Linking needs the task's edit and each
  // entry's (mutation default); unlinking touches the task's rows only.
  'artifacts.linksByTask': then(checked(task('taskId')), artifactLinks),
  'artifacts.link': checked(task('taskId'), artifact('artifactIds[]'), folder('folderIds[]')),
  'artifacts.unlink': checked(task('taskId')),
  // One of the CALLER's views, by its id among their own (keyed by their user id in the
  // handler): no other user's view can be named.
  'artifacts.viewOwner': none(OWN_VIEWS),
  'artifacts.deleteView': none(OWN_VIEWS),

  // ── chat ──
  'chat.backups.list': checked(computer('computerId')),
  'chat.backups.create': checked(computer('computerId')),
  'chat.backups.delete': checked(computer('computerId')),
  'chat.backups.restore': checked(computer('computerId')),
  'chat.backups.settings': checked(computer('computerId')),
  'chat.backups.configure': checked(computer('computerId')),
  'chat.storage.status': checked(computer('computerId')),
  'chat.storage.compact': checked(computer('computerId')),
  'chat.storage.cancel': checked(computer('computerId')),
  'chat.archives.list': checked(computer('computerId')),
  'chat.archives.conversations': checked(computer('computerId')),
  'chat.archives.read': checked(computer('computerId')),
  'chat.archives.records': checked(computer('computerId')),
  'chat.archives.attachment': checked(computer('computerId')),
  'chat.archives.blob': checked(computer('computerId')),
  'chat.archives.file': checked(computer('computerId')),
  'chat.availability': checked(tab('tabId')),
  'chat.supports': none('an agent id'),
  'chat.workspaceChanges.get': checked(tab('tabId')),
  'chat.workspaceChanges.getFileDiff': checked(tab('tabId')),
  'chat.testSetWatchdogTimings': none(TEST),
  'chat.testSeedEvents': checked(tab('tabId')),
  'chat.testStorageSlack': checked(tab('tabId')),
  'chat.testReadEvents': checked(tab('tabId')),
  'chat.testProviderConfig': checked(tab('tabId')),
  'chat.testProjection': checked(tab('tabId')),
  'chat.testSeedPrompts': checked(taskRunner('taskId')),
  'chat.hydrate': chatOpts,
  'chat.start': chatOpts,
  'chat.restart': chatOpts,
  'chat.send': checked(tab('tabId')),
  'chat.sendToolResult': checked(tab('tabId')),
  'chat.respondPermission': checked(tab('tabId')),
  'chat.interrupt': chatOpts,
  'chat.abortAndPop': chatOpts,
  'chat.rewindPreview': chatOpts,
  'chat.rewind': chatOpts,
  'chat.fork': chatOpts,
  'chat.pinnedMessages.list': chatOpts,
  'chat.pinnedMessages.pin': chatOpts,
  'chat.pinnedMessages.unpin': chatOpts,
  'chat.threads.list': chatOpts,
  'chat.threads.create': chatOpts,
  'chat.threads.setClosed': chatOpts,
  'chat.sideQuestion.ask': chatOpts,
  'chat.sideQuestion.cancel': checked(tab('tabId')),
  'chat.switchConversation': chatOpts,
  'chat.continueInTerminal': chatOpts,
  'chat.continueInChat': chatOpts,
  'chat.takeOver': chatOpts,
  'chat.kill': checked(tab('tabId')),
  'chat.hibernate': checked(tab('tabId')),
  'chat.moveNow': checked(tab('tabId')),
  'chat.remove': checked(tab('tabId')),
  'chat.reset': chatOpts,
  'chat.conversationPreview': checked(tab('tabId')),
  'chat.getBufferSince': checked(tab('tabId')),
  'chat.getReplay': checked(tab('tabId')),
  'chat.readBlob': checked(tab('tabId')),
  'chat.openTimeline': checked(tab('tabId')),
  'chat.timelinePages': checked(tab('tabId')),
  'chat.toolDetail': checked(tab('tabId')),
  'chat.searchTimeline': checked(tab('tabId')),
  'chat.commandTaskOutput': checked(tab('tabId')),
  'chat.stopCommandTask': checked(tab('tabId')),
  'chat.backgroundCommandTask': checked(tab('tabId')),
  'chat.stopSubAgent': checked(tab('tabId')),
  'chat.getInfo': checked(tab('tabId')),
  'chat.inspectPermissions': checked(taskRunner('taskId')),
  'chat.getMode': checked(taskRunner('taskId')),
  'chat.getAutoEligibility': checked(taskRunner('taskId'), tab('tabId')),
  'chat.setMode': chatOpts,
  'chat.getModel': checked(taskRunner('taskId')),
  'chat.setModel': chatOpts,
  'chat.getEffort': checked(taskRunner('taskId')),
  'chat.setEffort': chatOpts,
  'chat.getCollaboration': checked(taskRunner('taskId')),
  'chat.setCollaboration': chatOpts,
  'chat.decidePlan': chatOpts,
  'chat.getFastMode': checked(taskRunner('taskId')),
  'chat.setFastMode': chatOpts,
  // The folder is judged on the computer, inside the named task's own folders (§9 7c).
  'chat.listSkills': {
    ...checked(taskRunner('taskId'), tab('tabId')),
    needsOne: ['taskId', 'tabId']
  },
  'chat.listCommands': {
    ...checked(taskRunner('taskId'), tab('tabId')),
    needsOne: ['taskId', 'tabId']
  },
  'chat.listAgents': {
    ...checked(taskRunner('taskId'), tab('tabId')),
    needsOne: ['taskId', 'tabId']
  },
  'chat.listFiles': {
    ...checked(taskOwner('taskId'), tab('tabId')),
    needsOne: ['taskId', 'tabId']
  },
  'chat.bumpAutocompleteUsage': checked(taskRunner('taskId'), tab('tabId')),
  'chat.getAutocompleteUsage': checked(taskRunner('taskId'), tab('tabId')),
  'chat.getCliSnapshot': checked(taskRunner('taskId')),
  'chat.getCliCommandDetails': checked(taskRunner('taskId')),
  'chat.getModels': checked(taskRunner('taskId')),
  'chat.queue.list': checked(tab('tabId')),
  'chat.queue.push': checked(tab('tabId')),
  'chat.queue.remove': checked(tab('tabId')),
  'chat.queue.update': checked(tab('tabId')),
  'chat.queue.move': checked(tab('tabId')),
  'chat.queue.hold': checked(tab('tabId')),
  'chat.queue.release': checked(tab('tabId')),
  'chat.queue.steer': checked(tab('tabId')),
  'chat.queue.clear': checked(tab('tabId')),
  'chat.tabState.get': checked(tab('tabId')),
  'chat.tabState.saveDraft': checked(tab('tabId')),
  'chat.tabState.saveScroll': checked(tab('tabId')),
  'chat.onEvent': streamed(on('tabId', 'tab')),
  'chat.onExit': streamed(on('tabId', 'tab')),
  'chat.onReplayRequired': { ...checked(tab('tabId')), events: on('tabId', 'tab') },
  'chat.onQueueChanged': streamed(on('tabId', 'tab')),
  // A bare signal (no payload to filter): the tab named in the input is checked instead.
  'chat.threads.onChanged': checked(tab('tabId')),
  'chat.settings.onChanged': checked(taskRunner('taskId')),
  'chat.pinnedMessages.onChanged': checked(tab('tabId')),
  'chat.onQueueDrained': streamed(on('tabId', 'tab')),

  // ── computers (T-19): binding work needs the task/project AND the computer to be
  // the caller's (so the computer is the work owner's); managing one is the owner's
  // or an admin's, decided in the handler ──
  'computers.list': none(COMPUTER),
  'computers.setTaskComputer': checked(taskRunner('taskId'), computer('computerId')),
  'computers.setProjectDefaultComputer': checked(projOwner('projectId'), computer('computerId')),
  'computers.resolveTaskComputer': checked(taskRunner('taskId')),
  // A direct-link target is a computer target (its task, and computer when named) plus
  // the one session or chat tab in it, by `target.kind`. The issuer refuses a resource
  // outside the task.
  'computers.issueDirectLink': {
    ...checked(...TARGET, {
      pick: (raw) => {
        const r = isRecord(raw) ? directTargetResource(raw.target) : null
        return r ? [r] : []
      },
      sample: { kind: 'session', input: (id) => ({ target: { kind: 'pty', sessionId: id } }) }
    }),
    // The task the resource lies in (the issuer refuses one outside it).
    needsOne: ['target.taskId']
  },
  // A renewal names each grant's target, checked exactly as at issue (the issuer
  // renews only a grant it holds for that caller AND that target).
  'computers.extendDirectLinks': {
    ...checked(
      taskRunner('grants[].target.taskId'),
      projRunner('grants[].target.projectId'),
      ref('computer')('grants[].target.computerId'),
      {
        pick: (raw) =>
          (isRecord(raw) && Array.isArray(raw.grants) ? raw.grants : []).flatMap((g) => {
            const r = isRecord(g) ? directTargetResource(g.target) : null
            return r ? [r] : []
          }),
        sample: {
          kind: 'session',
          input: (id) => ({ grants: [{ grantId: 'g', target: { kind: 'pty', sessionId: id } }] })
        }
      }
    ),
    needsOne: ['grants[].target.taskId']
  },
  'computers.directRtcConnect': none(DIRECT_GRANT),
  'computers.rename': none(COMPUTER),
  // Needs attention: the computer's manager or, for the hub itself, the admin (handler).
  'computers.listFaults': none(COMPUTER),
  'computers.faultedTasks': none(COMPUTER),
  'computers.retryFault': none(COMPUTER),
  'computers.discardFault': none(COMPUTER),
  'computers.renameMachine': none(COMPUTER),
  'computers.setVisibility': none(COMPUTER),
  'computers.delete': none(COMPUTER),
  // Both computers' manager (handler); the offers list only computers the caller manages.
  'computers.replace': none(COMPUTER),
  'computers.takeovers': none(COMPUTER),
  'computers.onStatusChange': none(COMPUTER),
  'computers.revokeComputer': none(COMPUTER),
  'computers.setDisabled': none(COMPUTER),

  // ── diagnostics, feedback ──
  'diagnostics.recordClientError': none(SELF),
  'diagnostics.recordClientEvent': none(SELF),
  'feedback.listThreads': none(FEEDBACK),
  'feedback.getMessages': none(FEEDBACK),
  'feedback.createThread': none(FEEDBACK),
  'feedback.addMessage': none(FEEDBACK),
  'feedback.updateThreadDiscordId': none(FEEDBACK),
  'feedback.deleteThread': none(FEEDBACK),

  // ── file editor + workspace (filesystem of a computer) ──
  'fileEditor.readDir': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'fileEditor.readFile': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'fileEditor.listAllFiles': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'fileEditor.writeFile': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'fileEditor.createFile': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'fileEditor.createDir': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'fileEditor.rename': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'fileEditor.delete': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'fileEditor.copyIn': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'fileEditor.copy': checked(taskRunner('taskId'), projRunner('projectId'), computer('computerId')),
  'fileEditor.gitStatus': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'fileEditor.searchFiles': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'fileEditor.showInFinder': checked(owned('rootPath')),
  'fileEditor.watch': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'workspace.listRoots': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'workspace.listDir': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'workspace.mkdir': checked(taskRunner('taskId'), projRunner('projectId'), computer('computerId')),
  'workspace.setAllowedRoots': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'workspace.resolveProjectPath': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'workspace.setProjectPath': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'workspace.forgetProjectPath': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),
  'workspace.pathExists': checked(
    taskRunner('taskId'),
    projRunner('projectId'),
    computer('computerId')
  ),

  // ── history, usage ──
  'history.listForTask': checked(task('taskId')),
  // ── Slay Mode's history ── the caller's own (user_id = the caller).
  'history.slayMode.addEvents': none(OWN_SLAY_MODE),
  'history.slayMode.listSessions': listed(slayModeTitles),
  'history.slayMode.prune': none(OWN_SLAY_MODE),
  'history.slayMode.setUndo': none(OWN_SLAY_MODE),
  'history.slayMode.startSession': none(OWN_SLAY_MODE),
  'history.slayMode.updateSession': none(OWN_SLAY_MODE),
  'reports.listForTask': checked(task('taskId')),
  'reports.add': checked(task('taskId')),
  // Across tasks: only the rows of tasks the caller may see.
  'reports.asks': listed(rows('taskId', 'task')),
  'reports.recent': listed(rows('taskId', 'task')),
  'reports.recentSince': listed(recentReportsPage),
  'reports.digest': listed(rows('taskId', 'task')),
  'reports.handoff': checked(task('taskId'), task('toTaskId')),
  'findings.listForTask': checked(task('taskId')),
  'findings.record': checked(task('taskId')),
  'findings.dismiss': checked(task('taskId')),
  'findings.resolve': checked(task('taskId')),
  'findings.delegate': checked(task('taskId')),
  'findings.changedFiles': checked(task('taskId')),
  'findings.switchBack': checked(task('taskId')),
  'findings.moveToWorktree': checked(task('taskId')),
  'agentMessage.send': checked(task('taskId')),
  'agentMessage.target': checked(task('taskId')),
  // Links between tasks the caller may see, and only those.
  'controls.list': listed(rows('taskId', 'task')),
  'controls.set': checked(task('taskId'), task('controllerId')),
  // One row per task: the caller's tasks only.
  'timeline.lanes': listed(rows('taskId', 'task')),
  // The review inbox. `list` names nothing: it asks GitHub as the caller's OWN default
  // computer's account (placement picks among the caller's computers).
  'reviews.list': none(
    "the caller's GitHub account via gh on the caller's chosen or default computer, among their own (placement.callerComputers)"
  ),
  // The caller's own computers, and their own per-user choice among them.
  'reviews.ghComputers': none("the caller's own computers (placement.callerComputers)"),
  'reviews.setGhComputer': none(
    "the caller's own per-user setting; used only among their own computers"
  ),
  // One row per project / task: the caller's only.
  'reviews.projectRepos': listed(rows('projectId', 'project')),
  'reviews.taskLinks': listed(rows('taskId', 'task')),
  'history.getAutomationActionRuns': checked(ref('automationRun')('runId')),
  // Records with no task have no owner and are left out of the caller's sums.
  'usageAnalytics.query': listed(SCOPED_IN_HANDLER),
  'usageAnalytics.refresh': listed(SCOPED_IN_HANDLER),
  'usageAnalytics.taskCost': checked(taskOwner('taskId')),

  // ── integrations ──
  'integrations.connectGithub': needing('manage', checked(project('projectId'))),
  'integrations.connectLinear': needing('manage', checked(project('projectId'))),
  'integrations.connectJira': needing('manage', checked(project('projectId'))),
  'integrations.getJiraTransitions': checked(task('taskId')),
  'integrations.updateConnection': none(CONNECTION),
  'integrations.listConnections': none(CONNECTION),
  'integrations.getConnectionUsage': listed(connectionUsage),
  'integrations.disconnect': none(CONNECTION),
  'integrations.clearProjectProvider': needing('manage', checked(project('projectId'))),
  'integrations.getProjectConnection': checked(project('projectId')),
  'integrations.setProjectConnection': needing('manage', checked(project('projectId'))),
  'integrations.clearProjectConnection': needing('manage', checked(project('projectId'))),
  'integrations.listGithubRepositories': none(CONNECTION),
  'integrations.listGithubProjects': none(CONNECTION),
  'integrations.listGithubIssues': checked(project('projectId')),
  'integrations.importGithubIssues': checked(project('projectId')),
  'integrations.listGithubRepositoryIssues': checked(project('projectId')),
  'integrations.importGithubRepositoryIssues': checked(project('projectId')),
  'integrations.listLinearTeams': none(CONNECTION),
  'integrations.listLinearProjects': none(CONNECTION),
  'integrations.listLinearIssues': checked(project('projectId')),
  'integrations.importLinearIssues': checked(project('projectId')),
  'integrations.setProjectMapping': needing('manage', checked(project('projectId'))),
  'integrations.getProjectMapping': checked(project('projectId')),
  // Without a project or task it syncs every linked task on the hub.
  'integrations.syncNow': {
    ...checked(project('projectId'), task('taskId')),
    needsOne: ['projectId', 'taskId']
  },
  'integrations.getTaskSyncStatus': checked(task('taskId')),
  'integrations.getBatchTaskSyncStatus': checked(task('taskIds[]')),
  'integrations.pushTask': checked(task('taskId')),
  'integrations.pullTask': checked(task('taskId')),
  'integrations.getLink': checked(task('taskId')),
  'integrations.unlinkTask': checked(task('taskId')),
  'integrations.pushUnlinkedTasks': checked(project('projectId')),
  'integrations.fetchProviderStatuses': none(CONNECTION),
  'integrations.applyStatusSync': checked(project('projectId')),
  'integrations.resyncProviderStatuses': checked(project('projectId')),
  'integrations.listProviderGroups': none(CONNECTION),
  'integrations.listProviderScopes': none(CONNECTION),
  'integrations.listProviderIssues': checked(project('projectId')),
  'integrations.importProviderIssues': checked(project('projectId')),
  'integrations.testSeedGithubConnection': none(TEST),
  'integrations.testSetGithubRepositories': none(TEST),
  'integrations.testSetGithubRepositoryIssues': none(TEST),
  'integrations.testClearGithubMocks': none(TEST),

  // ── menu commands (desktop native menu; on a hub, a few REST routes emit) ──
  'menu.testEmit': none(RETIRED),
  'menu.onGoHome': none(RETIRED),
  'menu.onToggleGlobalAgentPanel': none(RETIRED),
  'menu.onToggleAgentStatusPanel': none(RETIRED),
  'menu.onOpenSettings': none(RETIRED),
  'menu.onOpenProjectSettings': none(RETIRED),
  'menu.onNewTemporaryTask': none(RETIRED),
  'menu.onOpenTask': streamed(on('taskId', 'task')),
  'menu.onCloseTask': streamed(onValue('task')),
  'menu.onOpenArtifact': streamed(on('taskId', 'task')),
  'menu.onScreenshotTrigger': none(RETIRED),
  'menu.onCloseCurrentFocus': none(RETIRED),
  'menu.onCloseActiveTask': none(RETIRED),
  'menu.onSyncSessionId': none(RETIRED),
  'menu.onReloadBrowser': none(RETIRED),
  'menu.onReloadApp': none(RETIRED),
  'menu.onZoomFactorChanged': none(RETIRED),
  'menu.onUpdateStatus': none(RETIRED),
  'menu.onBrowserEnsurePanelOpen': streamed(on('taskId', 'task')),
  'menu.onBrowserCreateTab': streamed(on('taskId', 'task')),
  'menu.onBrowserAgentTouched': streamed(on('taskId', 'task')),

  // ── refresh signals ──
  'notify.onTasksChanged': streamed(tasksChangedEvents),
  'notify.onSettingsChanged': streamed(byActor),
  'notify.onEmbeddedServerFailed': none(`${HOST} (the desktop's sidecar supervisor)`),

  // ── openTabs ── the caller's own tab rows (user_id = the caller): opening one needs
  // view on its task; the list is cut to the tasks they may still see. Closing and
  // reordering touch only their own rows, so a task they lost access to can still be
  // closed (an id check would refuse it and strand the tab).
  'openTabs.list': listed(ids('task')),
  'openTabs.open': needing('view', checked(task('taskId'))),
  'openTabs.close': none(OWN_TABS),
  'openTabs.reorder': none(OWN_TABS),
  'openTabs.onChanged': streamed(byActor),
  'settings.onThemeChanged': none(RETIRED),
  'telemetry.onIpcEvent': none(`${HOST} (the desktop main process's IPC telemetry)`),

  // ── processes ──
  // A process attached to neither project nor task would be nobody's. Its cwd is
  // judged on the computer, inside that task's / project's own folders (§9 Phase 7c).
  'processes.create': {
    ...checked(project('projectId'), task('taskId')),
    needsOne: ['projectId', 'taskId']
  },
  'processes.spawn': {
    ...checked(project('projectId'), task('taskId')),
    needsOne: ['projectId', 'taskId']
  },
  'processes.update': checked(
    proc('processId'),
    projRunner('updates.projectId'),
    taskRunner('updates.taskId')
  ),
  'processes.stop': checked(proc('processId')),
  'processes.remove': checked(proc('processId')),
  'processes.restart': checked(proc('processId')),
  'processes.listForTask': then(
    checked(taskRunner('taskId'), projRunner('projectId')),
    processRows
  ),
  'processes.listAll': listed(processRows),
  'processes.removeForTask': checked(taskRunner('taskId')),
  'processes.onLog': streamed(on('id', 'process')),
  'processes.onStatus': streamed(on('id', 'process')),
  'processes.onTitle': streamed(on('id', 'process')),
  'processes.onStats': streamed(onKeys('process')),

  // ── projects + folders ──
  'projects.list': listed(rows('id', 'project')),
  // The default computer is where the project's agents run and its folder lives:
  // never someone else's computer.
  'projects.create': checked(path('path'), computer('computerId')),
  'projects.update': needing('manage', checked(project('id'), path('path'))),
  'projects.relocate': checked(
    project('id'),
    computer('computerId'),
    path('path'),
    path('sourcePath')
  ),
  'projects.cloneFolder': needing(
    'manage',
    checked(project('id'), computer('computerId'), path('path'))
  ),
  'projects.delete': checked(projOwner('id')),
  'projects.uploadIcon': needing('manage', checked(project('projectId'), owned('sourcePath'))),
  'projects.reorder': checked(project('projectIds[]')),
  'projectGroups.list': listed(groups),
  'projectGroups.create': listed(groups),
  'projectGroups.createFolderWithProjects': then(checked(projOwner('projectIds[]')), groups),
  'projectGroups.update': then(checked(group('id')), groups),
  'projectGroups.delete': then(checked(group('id')), groups),
  'projectGroups.moveProject': then(checked(projOwner('projectId'), group('groupId')), groups),
  'projectGroups.reorderTopLevel': then(
    checked({
      pick: (raw) =>
        isRecord(raw) && Array.isArray(raw.entries)
          ? raw.entries.flatMap((e) =>
              isRecord(e)
                ? [res(e.kind === 'group' ? 'projectGroup' : 'projectOwner', e.id)].filter(
                    (r): r is OwnedResource => r !== null
                  )
                : []
            )
          : [],
      sample: { kind: 'projectOwner', input: (id) => ({ entries: [{ kind: 'project', id }] }) }
    }),
    groups
  ),
  'projectGroups.reorderProjectsInGroup': then(
    checked(group('groupId'), projOwner('projectIds[]')),
    groups
  ),

  // ── rest ── Slay Mode's rest: the caller's own log, state and calendar.
  'rest.calendar.app': none(`${META}: the Google app this hub signs in with`),
  'rest.calendar.calendars': none(OWN_REST),
  'rest.calendar.clearApp': none(`${META}: the hub's Google app (admin only)`),
  'rest.calendar.config': none(`${META}: whether this hub can connect Google Calendar`),
  'rest.calendar.connect': none(OWN_REST),
  'rest.calendar.disconnect': none(OWN_REST),
  'rest.calendar.events': none(OWN_REST),
  'rest.calendar.select': none(OWN_REST),
  'rest.calendar.setApp': none(`${META}: the hub's Google app (admin only)`),
  'rest.calendar.status': none(OWN_REST),
  'rest.calendar.sync': none(OWN_REST),
  'rest.log.close': none(OWN_REST),
  'rest.log.list': none(OWN_REST),
  'rest.log.open': none(OWN_REST),
  'rest.log.touch': none(OWN_REST),
  'rest.onState': none(OWN_REST),
  'rest.state': none(OWN_REST),

  // ── push ── the caller's own phones (user_id = the caller). What a phone is later
  // told is decided by the hub (the agent's tab owner), never by these calls.
  'push.status': none(OWN_PHONES),
  'push.register': none(OWN_PHONES),
  'push.unregister': none(OWN_PHONES),
  'push.setPrefs': none(OWN_PHONES),

  // ── slack ── the hub's Slack app (admin only).
  'slack.channelLinks': none(SLACK_APP),
  'slack.clearTokens': none(SLACK_APP),
  'slack.setMainProject': none(SLACK_APP),
  'slack.setTokens': none(SLACK_APP),
  'slack.status': none(SLACK_APP),
  'slack.unlinkChannel': none(SLACK_APP),

  // ── pty ──
  'pty.agentsList': none(`${HUB_CONFIG}: agents`),
  'pty.agentsSyncCcs': none(`${HUB_CONFIG}: agent profiles from the caller’s computer`),
  'pty.agentsTest': none(`${HUB_CONFIG}: agents`),
  'pty.agentsGet': none(`${HUB_CONFIG}: agents`),
  'pty.agentsCreate': none(`${HUB_CONFIG}: agents`),
  'pty.agentsUpdate': none(`${HUB_CONFIG}: agents`),
  'pty.agentsDelete': none(`${HUB_CONFIG}: agents`),
  'pty.agentsRestoreDefaults': none(`${HUB_CONFIG}: agents`),
  'pty.agentsResetToDefaultState': none(`${HUB_CONFIG}: agents`),
  // The key of a new session is `taskId:tabId`: its task decides.
  // Its cwd is judged on the computer, inside the task's own folders (§9 Phase 7c).
  'pty.create': checked(session('sessionId')),
  'pty.testSetPtyCreateCapture': none(TEST),
  'pty.testTakePtyCreateOpts': none(TEST),
  'pty.testTakePtyKillCalls': none(TEST),
  'pty.testExecutionContext': none(TEST),
  'pty.testWarmStatus': none(TEST),
  'pty.write': keystroke(checked(session('sessionId'))),
  'pty.submit': checked(session('sessionId')),
  'pty.resize': keystroke(checked(session('sessionId'))),
  'pty.kill': checked(session('sessionId')),
  'pty.killTask': checked(taskRunner('taskId')),
  'pty.pauseTask': checked(taskRunner('taskId')),
  'pty.touch': checked(session('sessionId')),
  'pty.interrupt': checked(session('sessionId')),
  'pty.prioritize': checked(session('sessionId')),
  'pty.requestMove': checked(session('sessionId')),
  'pty.ackEnsureAlive': none(
    'a correlation number for an ensure-alive request the caller was sent (onEnsureAlive is filtered)'
  ),
  'pty.attach': checked(session('sessionId')),
  'pty.exists': checked(session('sessionId')),
  'pty.getBuffer': checked(session('sessionId')),
  'pty.clearBuffer': checked(session('sessionId')),
  'pty.getBufferSince': checked(session('sessionId')),
  'pty.list': listed(rows('sessionId', 'session')),
  // A previous hub run's sessions still running on a computer: the computer's owner's.
  // (A session that maps to no task has no other owner path.)
  'pty.unattachedList': listed(unattachedRows),
  'pty.unattachedAttach': checked(unattachedTarget),
  'pty.unattachedKill': checked(unattachedTarget),
  'pty.onUnattachedChange': streamed(unattachedSnapshots()),
  'pty.chatList': listed(rows('sessionId', 'session')),
  'pty.getState': checked(session('sessionId')),
  'pty.sessionList': listed(rows('sessionId', 'session')),
  'pty.sessionGetState': checked(session('sessionId')),
  'pty.setTheme': none(`${HUB_CONFIG}: the terminal colours answered to OSC queries`),
  // `taskId` (optional): Doctor also asks that task's computer about its node-pty install.
  'pty.validate': checked(taskRunner('taskId')),
  'pty.setShellOverride': none(`${HUB_CONFIG}: the shell override`),
  'pty.warmSetProjectTabCounts': checked(projOwner('counts{}'), projOwner('focusedProjectId')),
  'pty.onData': streamed(on('sessionId', 'session')),
  'pty.onStateChange': streamed(on('sessionId', 'session')),
  'pty.onOutputAvailability': streamed(on('sessionId', 'session')),
  // A full snapshot of starting agents: cut to the caller's sessions. An empty cut is
  // still sent when it changes the caller's view ("none of yours are starting").
  'pty.onAgentStarts': streamed(snapshotRows('sessionId', 'session')),
  'pty.onBackgroundJobs': streamed(on('sessionId', 'session')),
  'pty.onWaitingOn': streamed(on('sessionId', 'session')),
  'pty.onResize': streamed(on('sessionId', 'session')),
  'pty.onTitleChange': streamed(on('sessionId', 'session')),
  'pty.onExit': streamed(on('sessionId', 'session')),
  'pty.onPrompt': streamed(on('sessionId', 'session')),
  'pty.onSessionDetected': streamed(on('sessionId', 'session')),
  'pty.testEmitSessionDetected': checked(session('sessionId')),
  'pty.testEmitExit': checked(session('sessionId')),
  'pty.onDevServerDetected': streamed(on('sessionId', 'session')),
  'pty.onRespawnSuggested': streamed(on('taskId', 'taskOwner')),
  'pty.onEnsureAlive': streamed(on('taskId', 'taskOwner')),
  'pty.onHibernateWarn': streamed(on('sessionId', 'session')),
  'pty.onHibernateCancelled': streamed(on('sessionId', 'session')),
  'pty.onHibernated': streamed(on('sessionId', 'session')),
  'pty.onMoveReady': streamed(on('sessionId', 'session')),
  'pty.onStats': streamed(onKeys('session')),
  'pty.onResizeNeeded': streamed(on('sessionId', 'session')),

  // ── settings (T-16 keyed them per user) ──
  'settings.get': checked(settingKey('key')),
  // Every key as `settings.get` checks one: a refusal refuses the read (the client
  // then reads the keys one by one).
  'settings.getMany': checked(settingKeys('keys')),
  'settings.set': checked(settingKey('key')),
  'settings.getAll': listed(settingsMap),
  // Project overrides of hub settings: a project's own values, so its access applies.
  'settings.effective': checked(settingKey('key'), project('projectId'), task('taskId')),
  'settings.projectOverrides': checked(project('projectId')),
  'settings.overridesOfKey': listed(rows('projectId', 'project')),
  'settings.setProjectOverride': needing('manage', checked(project('projectId'))),
  'settings.clearProjectOverride': needing('manage', checked(project('projectId'))),
  'settings.getEffectiveTheme': none(RETIRED),
  'settings.getThemeSource': none(RETIRED),
  'settings.setTheme': none(RETIRED),

  // ── sharing (T-100): reading who is in needs `view`; every change `manage` ──
  'sharing.status': none("whether the hub has login, and the caller's own id"),
  'sharing.directory': none(
    "the hub's enabled accounts (id, name, email): whom one can share with — listed to every user by design (T-100)"
  ),
  'sharing.myRoles': none(
    "the caller's own role on each named resource, decided by the access function; null hides whether it exists"
  ),
  'sharing.projectMembers': checked(project('projectId')),
  'sharing.setProjectMember': needing('manage', checked(project('projectId'))),
  'sharing.removeProjectMember': needing('manage', checked(project('projectId'))),
  'sharing.taskSharing': checked(task('taskId')),
  'sharing.setTaskVisibility': needing('manage', checked(task('taskId'))),
  'sharing.setTaskGrant': needing('manage', checked(task('taskId'))),
  'sharing.removeTaskGrant': needing('manage', checked(task('taskId'))),
  'sharing.artifactGrants': checked(artifact('artifactId')),
  'sharing.setArtifactGrant': needing('manage', checked(artifact('artifactId'))),
  'sharing.removeArtifactGrant': needing('manage', checked(artifact('artifactId'))),
  // Artifacts shared with the caller on their own: each one the caller may open (the
  // project's people only — a grant to anyone else opens nothing, see access.ts).
  'sharing.artifactsSharedWithMe': listed(rows('id', 'artifact')),
  // Only the caller's own grant row is touched; one they cannot see does not exist.
  'sharing.markArtifactOpened': needing('view', checked(artifact('artifactId'))),
  // Each event names the users it concerns: only theirs (who may now see more or less).
  'sharing.onChanged': streamed((event, { userId }) =>
    isRecord(event) && Array.isArray(event.userIds) && event.userIds.includes(userId) ? event : DROP
  ),

  // ── tags ──
  'tags.list': listed(rows('project_id', 'project')),
  'tags.create': checked(project('projectId')),
  'tags.update': checked(tag('id')),
  'tags.delete': checked(tag('id')),
  'tags.reorder': checked(tag('tagIds[]')),
  'tags.getForTask': checked(task('taskId')),
  'tags.getAllTaskTagIds': listed(keyed('task')),
  'tags.setForTask': checked(task('taskId'), tag('tagIds[]')),

  // ── tasks ──
  'task.getAll': listed(taskRows),
  'task.getByProject': then(checked(project('projectId')), taskRows),
  'task.getSiblingBrowserUrl': checked(project('projectId')),
  'task.getDeleted': then(checked(project('projectId')), taskRows),
  'task.get': checked(task('id')),
  'task.openDetails': then(checked(task('id')), taskOpenDetails),
  // Every section is read through its own procedure with the caller's context, so its
  // own entry here filters it (task-page.ts); the details are `task.openDetails`'.
  'task.openPage': checked(task('id')),
  'task.paths': checked(taskRunner('taskIds[]')),
  'task.testRecordPendingSpawn': checked(taskRunner('taskId')),
  'task.create': checked(project('projectId'), task('parentId'), template('templateId')),
  'task.getSubTasks': then(checked(task('parentId')), taskRows),
  // A worktree or base dir is judged by the computer holding the task's folders
  // (§9 7e): never inside another task's or project's folder there.
  'task.update': checked(task('id'), project('projectId'), task('parentId'), task('duplicateOfId')),
  'task.triage': checked(task('id'), task('duplicateOfId')),
  'task.resetConversation': checked(taskOwner('id'), tab('tabId')),
  'task.switchConversation': checked(taskOwner('id'), tab('tabId')),
  'task.deleteConversation': checked(taskOwner('id')),
  'task.updateMany': checked(task('ids[]'), project('updates.projectId'), task('updates.parentId')),
  'task.moveToProject': checked(task('taskIds[]'), project('targetProjectId')),
  'task.duplicate': checked(task('taskId'), project('targetProjectId')),
  // ── moving tasks to another hub (this hub's journal) ──
  // The target project is on the other hub: that hub checks it on import.
  'taskMoves.copy': checked(taskOwner('taskIds[]'), project('targetProjectId')),
  'taskMoves.copyProject': checked(projOwner('projectId')),
  'taskMoves.begin': checked(taskOwner('taskIds[]')),
  'taskMoves.preview': checked(taskOwner('taskIds[]')),
  'taskMoves.beginProject': checked(projOwner('projectId')),
  'taskMoves.projectPreview': checked(projOwner('projectId')),
  // Keyed by project id; each answer names its move, which decides.
  'taskMoves.projectRedirects': listed(redirectsByMove),
  'taskMoves.finishLocal': checked(taskMove('id'), projOwner('projectId')),
  'taskMoves.resolveTarget': checked(taskMove('id')),
  'taskMoves.clearAction': checked(taskMove('id')),
  'taskMoves.get': checked(taskMove('id')),
  'taskMoves.list': listed(rows('id', 'taskMove')),
  'taskMoves.onChanged': streamed(byActor),
  'taskMoves.advance': checked(taskMove('id')),
  'taskMoves.progress': checked(taskMove('id')),
  'taskMoves.pause': checked(taskMove('id')),
  'taskMoves.resume': checked(taskMove('id')),
  'taskMoves.skipSessions': checked(taskMove('id')),
  'taskMoves.fail': checked(taskMove('id')),
  'taskMoves.cancel': checked(taskMove('id')),
  'taskMoves.release': checked(taskMove('id')),
  // Keyed by task id; each answer names its move, which decides.
  'taskMoves.redirects': listed(redirectsByMove),
  'taskMoves.export': checked(taskMove('id')),
  // The tasks do not exist here yet: the project they arrive in decides (importTarget).
  'taskMoves.import': checked(importTarget),
  'taskMoves.commit': checked(taskMove('id')),
  'taskMoves.abort': checked(taskMove('id')),
  'taskMoves.addRemoteBlockers': checked(taskMove('moveId'), task('links[].taskId')),
  'taskMoves.remoteBlockers': checked(task('taskId')),
  'taskMoves.removeRemoteBlocker': checked(task('taskId')),
  // A moved task's agent sessions: the move decides, and each names its task.
  'taskMoves.sessionsExport': checked(taskMove('moveId'), taskOwner('taskId')),
  'taskMoves.sessionsRead': checked(taskMove('moveId'), taskOwner('taskId')),
  'taskMoves.sessionsReadAttachment': checked(taskMove('moveId'), taskOwner('taskId')),
  'taskMoves.sessionsDiscard': checked(taskMove('moveId')),
  'taskMoves.sessionsBegin': checked(taskMove('moveId'), taskOwner('taskId')),
  'taskMoves.sessionsChunk': checked(taskMove('moveId'), taskOwner('taskId')),
  'taskMoves.sessionsFinish': checked(taskMove('moveId'), taskOwner('taskId')),
  'taskMoves.sessionsPutAttachment': checked(taskMove('moveId'), taskOwner('taskId')),
  'taskMoves.sessionsActivate': checked(taskMove('moveId'), taskOwner('taskId')),
  'taskMoves.sessionsImportLedger': checked(taskMove('moveId'), taskOwner('taskId')),
  'taskMoves.sessionsRegister': checked(taskMove('moveId'), taskOwner('taskId')),
  'taskMoves.sessionsFiles': checked(taskMove('moveId'), taskOwner('taskId')),
  'taskMoves.sessionsFileRead': checked(taskMove('moveId'), taskOwner('taskId')),
  'taskMoves.sessionsFilesMissing': checked(taskMove('moveId'), taskOwner('taskId')),
  'taskMoves.sessionsFileWrite': checked(taskMove('moveId'), taskOwner('taskId')),
  // A move's artifact bytes: the move decides (its tasks; once gone, who began it).
  'artifacts.moveManifest': checked(taskMove('moveId')),
  'artifacts.moveRead': checked(taskMove('moveId')),
  'artifacts.moveMissing': checked(taskMove('moveId')),
  'artifacts.moveWrite': checked(taskMove('moveId')),
  'artifacts.moveClearStaging': checked(taskMove('moveId')),
  'task.movePreview': checked(task('taskIds[]'), project('targetProjectId')),
  'task.computerMovePreview': checked(task('taskId'), computer('computerId')),
  'task.computerMove': checked(task('taskId')),
  'task.beginComputerMove': checked(task('taskId'), computer('computerId')),
  'task.runComputerMove': checked(task('taskId')),
  'task.cancelComputerMove': checked(task('taskId')),
  'task.cloneForComputerMove': checked(task('taskId'), computer('computerId')),
  'task.delete': checked(task('id')),
  'task.deleteMany': checked(task('ids[]')),
  'task.restore': checked(task('id')),
  'task.archive': checked(task('id')),
  'task.archiveMany': checked(task('ids[]')),
  'task.complete': checked(task('ids[]')),
  'task.completionLinks': checked(task('ids[]')),
  'task.applyLinkedPrs': checked(task('choices[].taskId')),
  'task.removeCompletedWorktree': checked(task('id')),
  'task.acknowledge': checked(task('ids[]')),
  'task.backToTodo': checked(task('ids[]')),
  'task.setBlocked': checked(task('ids[]')),
  'task.snooze': checked(task('ids[]')),
  'task.unarchive': checked(task('id')),
  'task.reorder': checked(task('taskIds[]')),
  'task.reorderPinned': checked(task('taskIds[]')),
  'task.setBrowserTabLocked': checked(task('taskId')),
  // Starts the task's agent where the task's computer is (placement gates that too).
  'task.startMainAgent': checked(taskOwner('taskId')),
  // Stops the task's main agent and stores the new mode.
  'task.switchMode': checked(taskOwner('taskId')),
  'task.promoteMainAgent': checked(taskOwner('taskId'), tab('tabId')),
  // Blockers can cross projects: the other side is filtered too.
  'task.getBlockers': then(checked(task('taskId')), taskRows),
  'task.getAllBlockedTaskIds': listed(ids('task')),
  'task.getBlocking': then(checked(task('taskId')), taskRows),
  'task.addBlocker': checked(task('taskId'), task('blockerTaskId')),
  'task.setBlockerState': checked(task('taskId'), task('blockerTaskId')),
  'task.setBlockerWaits': checked(task('taskId'), task('blockers[].blockerTaskId')),
  'task.getBlockerWaits': then(checked(task('taskId')), rows('blockerTaskId', 'task')),
  'task.removeBlocker': checked(task('taskId'), task('blockerTaskId')),
  'task.setBlockers': checked(task('taskId'), task('blockerTaskIds[]')),
  'task.loadBoardData': listed(board),
  'task.loadBoardRows': listed(board),
  'task.loadBoardChanges': listed(boardChanges),
  'task.search': listed(searchHits),
  // Backlinks: the task must be the caller's; each mention only from a task they may see.
  'task.mentions': then(checked(task('taskId')), rows('taskId', 'task')),
  'task.loadArchivedRows': then(checked(project('projectId')), board),
  'task.onChanged': streamed(on('taskId', 'task')),
  'task.onPathsChanged': streamed(on('taskId', 'taskRunner')),
  'task.onLayoutChanged': streamed(on('taskId', 'task')),

  // ── templates, terminal tabs ──
  'template.getByProject': checked(project('projectId')),
  'template.get': checked(template('id')),
  'template.create': checked(project('projectId')),
  'template.update': checked(template('id')),
  'template.delete': checked(template('id')),
  'template.setDefault': checked(project('projectId'), template('templateId')),
  'taskTerminals.list': then(checked(taskRunner('taskId')), rows('id', 'tab')),
  'taskTerminals.listHibernatedSessions': listed(ids('session')),
  'taskTerminals.listAutoRestoreTasks': listed(ids('taskOwner')),
  'taskTerminals.create': checked(taskRunner('taskId')),
  'taskTerminals.split': checked(tab('tabId')),
  'taskTerminals.moveToGroup': checked(tab('tabId')),
  'taskTerminals.update': checked(tab('id')),
  'taskTerminals.delete': checked(tab('tabId')),
  'taskTerminals.ensureMain': checked(taskOwner('taskId')),
  // A task's tabs changed: everyone running it refetches their own; a tab to focus is
  // named only to its owner (T-100).
  'taskTerminals.onChanged': streamed(async (event, { scope }) => {
    if (!isRecord(event)) return DROP
    const task = res('taskRunner', event.taskId)
    if (!task || !(await scope.allows(task))) return DROP
    const focus = res('tab', event.focusTabId)
    return focus && !(await scope.allows(focus)) ? { ...event, focusTabId: null } : event
  }),

  // ── tests panel ──
  'testPanel.getCategories': checked(project('projectId')),
  'testPanel.createCategory': checked(project('project_id')),
  'testPanel.updateCategory': checked(ref('testCategory')('id')),
  'testPanel.deleteCategory': checked(ref('testCategory')('id')),
  'testPanel.reorderCategories': checked(ref('testCategory')('ids[]')),
  'testPanel.getProfiles': none(`${HUB_CONFIG}: test profiles (a hub-wide setting)`),
  'testPanel.applyProfile': checked(project('projectId')),
  'testPanel.scanFiles': checked(projRunner('projectId')),
  'testPanel.getLabels': checked(project('projectId')),
  'testPanel.createLabel': checked(project('project_id')),
  'testPanel.updateLabel': checked(ref('testLabel')('id')),
  'testPanel.deleteLabel': checked(ref('testLabel')('id')),
  'testPanel.getFileLabels': checked(project('projectId')),
  'testPanel.toggleFileLabel': checked(project('projectId'), ref('testLabel')('labelId')),
  'testPanel.getFileNotes': checked(project('projectId')),
  'testPanel.setFileNote': checked(project('projectId')),

  // ── worktrees / git (a path names the repo) ──
  'worktrees.watchStart': checked(...TARGET),
  'worktrees.watchStop': checked(...TARGET),
  'worktrees.isGitRepo': checked(...TARGET),
  'worktrees.listProjectRepos': checked(projRunner('projectId'), taskRunner('taskId')),
  'worktrees.detectChildRepos': checked(projRunner('projectId'), taskRunner('taskId')),
  'worktrees.detectWorktrees': checked(...TARGET),
  'worktrees.createWorktree': checked(projRunner('projectId'), taskRunner('taskId')),
  'worktrees.onCreateWorktreePhase': none(
    "phase names for the caller's own request id; no content"
  ),
  'worktrees.removeWorktree': checked(...TARGET),
  'worktrees.init': checked(...TARGET),
  'worktrees.getCurrentBranch': checked(...TARGET),
  'worktrees.listBranches': checked(...TARGET),
  'worktrees.checkoutBranch': checked(...TARGET),
  'worktrees.createBranch': checked(...TARGET),
  'worktrees.hasUncommittedChanges': checked(...TARGET),
  'worktrees.mergeIntoParent': checked(...TARGET),
  'worktrees.abortMerge': checked(...TARGET),
  'worktrees.mergeWithAI': checked(...TARGET),
  'worktrees.isMergeInProgress': checked(...TARGET),
  'worktrees.getConflictedFiles': checked(...TARGET),
  'worktrees.getWorkingDiff': checked(...TARGET),
  'worktrees.stageFile': checked(...TARGET),
  'worktrees.unstageFile': checked(...TARGET),
  'worktrees.discardFile': checked(...TARGET),
  'worktrees.stageAll': checked(...TARGET),
  'worktrees.unstageAll': checked(...TARGET),
  'worktrees.getFileDiff': checked(...TARGET),
  'worktrees.getUntrackedFileDiff': checked(...TARGET),
  'worktrees.getUntrackedFileDiffs': checked(...TARGET),
  'worktrees.getFileDiffsPage': checked(...TARGET),
  'worktrees.readGitText': checked(...TARGET),
  'worktrees.getConflictContent': checked(...TARGET),
  'worktrees.writeResolvedFile': checked(...TARGET),
  'worktrees.commitFiles': checked(...TARGET),
  'worktrees.analyzeConflict': none('the conflict text the caller sends; names no stored repo'),
  'worktrees.isRebaseInProgress': checked(...TARGET),
  'worktrees.getRebaseProgress': checked(...TARGET),
  'worktrees.abortRebase': checked(...TARGET),
  'worktrees.continueRebase': checked(...TARGET),
  'worktrees.skipRebaseCommit': checked(...TARGET),
  'worktrees.getMergeContext': checked(...TARGET),
  'worktrees.getRecentCommits': checked(...TARGET),
  'worktrees.getAheadBehind': checked(...TARGET),
  'worktrees.getStatusSummary': checked(...TARGET),
  'worktrees.revealInFinder': checked(owned('path')),
  'worktrees.isDirty': checked(...TARGET),
  'worktrees.getRemoteUrl': checked(...TARGET),
  'worktrees.getAheadBehindUpstream': checked(...TARGET),
  'worktrees.fetch': checked(...TARGET),
  'worktrees.push': checked(...TARGET),
  'worktrees.pull': checked(...TARGET),
  'worktrees.getDefaultBranch': checked(...TARGET),
  'worktrees.listBranchesDetailed': checked(...TARGET),
  'worktrees.listRemoteBranches': checked(...TARGET),
  'worktrees.getMergeBase': checked(...TARGET),
  'worktrees.getCommitsSince': checked(...TARGET),
  'worktrees.getCommitsBeforeRef': checked(...TARGET),
  'worktrees.deleteBranch': checked(...TARGET),
  'worktrees.pruneRemote': checked(...TARGET),
  'worktrees.rebaseOnto': checked(...TARGET),
  'worktrees.mergeFrom': checked(...TARGET),
  'worktrees.getDiffStats': checked(...TARGET),
  'worktrees.getWorktreeMetadata': checked(...TARGET),
  'worktrees.getCommitDag': checked(...TARGET),
  'worktrees.resolveChildBranches': checked(...TARGET),
  'worktrees.resolveCopyBehavior': checked(projRunner('projectId')),
  'worktrees.getIgnoredFileTree': checked(...TARGET),
  'worktrees.openIgnoredTree': checked(...TARGET),
  'worktrees.listIgnoredTree': checked(...TARGET),
  'worktrees.matchIgnoredTree': checked(...TARGET),
  'worktrees.copyIgnoredFiles': checked(...TARGET),
  'worktrees.getResolvedCommitDag': checked(...TARGET),
  'worktrees.getResolvedForkGraph': checked(...TARGET),
  'worktrees.getResolvedUpstreamGraph': checked(...TARGET),
  'worktrees.getBranchGraph': checked(...TARGET),
  'worktrees.getGitSummary': checked(...TARGET),
  'worktrees.getResolvedRecentCommits': checked(...TARGET),
  'worktrees.listStashes': checked(...TARGET),
  'worktrees.createStash': checked(...TARGET),
  'worktrees.applyStash': checked(...TARGET),
  'worktrees.popStash': checked(...TARGET),
  'worktrees.dropStash': checked(...TARGET),
  'worktrees.branchFromStash': checked(...TARGET),
  'worktrees.getStashDiff': checked(...TARGET),
  'worktrees.checkGhInstalled': checked(...TARGET),
  'worktrees.hasGithubRemote': checked(...TARGET),
  'worktrees.listOpenPrs': checked(...TARGET),
  'worktrees.getPrByUrl': checked(...TARGET),
  'worktrees.getPrForCheckout': checked(...TARGET),
  'worktrees.createPr': checked(...TARGET),
  'worktrees.getPrComments': checked(...TARGET),
  'worktrees.addPrComment': checked(...TARGET),
  'worktrees.mergePr': checked(...TARGET),
  'worktrees.getPrDiff': checked(...TARGET),
  'worktrees.getGhUser': checked(...TARGET),
  'worktrees.editPrComment': checked(...TARGET),
  'worktrees.getPrDetail': checked(...TARGET),
  'worktrees.getPrBehindBy': checked(...TARGET),
  'worktrees.getPrRangeDiff': checked(...TARGET),
  'worktrees.submitPrReview': checked(...TARGET),
  'worktrees.setPrThreadResolved': checked(...TARGET),
  'worktrees.replyToPrThread': checked(...TARGET),
  'worktrees.addPrLineComment': checked(...TARGET),
  'worktrees.addPrDraftComment': checked(...TARGET),
  'worktrees.discardPrPendingReview': checked(...TARGET),
  'worktrees.deletePrReviewComment': checked(...TARGET),
  'worktrees.updatePrBranch': checked(...TARGET),
  'worktrees.setPrAutoMerge': checked(...TARGET),
  'worktrees.markPrReady': checked(...TARGET),
  // Watch PR: a hub row of the task (no checkout touched).
  'worktrees.getPrWatch': checked(taskOwner('taskId')),
  'worktrees.setPrWatch': checked(taskOwner('taskId')),
  'worktrees.setPrFileViewed': checked(...TARGET),
  'worktrees.requestPrReviewers': checked(...TARGET),
  'worktrees.onDiffChanged': streamed(onWatcher),
  'worktrees.onDiffWatchFailed': streamed(onWatcher),

  // ── `admin` procedures (T-106): management, never another user's content (O-6) ──
  'aiConfig.marketplace.addRegistry': none(LIBRARY),
  'aiConfig.marketplace.removeRegistry': none(LIBRARY),
  'aiConfig.marketplace.toggleRegistry': none(LIBRARY),
  'app.backup.create': none(BACKUP),
  'app.backup.delete': none(BACKUP),
  'app.backup.getSettings': none(BACKUP),
  'app.backup.list': none(BACKUP),
  'app.backup.rename': none(BACKUP),
  'app.backup.restore': none(BACKUP),
  'app.backup.restoreStatus': none(BACKUP),
  'app.backup.revealInFinder': none(BACKUP),
  'app.backup.setSettings': none(BACKUP),
  'app.exportImport.import': none(IMPORT),
  // Reads a file on the hub host: only inside one of the caller's roots (N1).
  'app.exportImport.testImportFromPath': checked(owned('filePath')),
  // Automations are their project's: an admin manages only those in its own projects.
  'automations.getByProject': checked(projOwner('projectId')),
  'automations.get': checked(automation('id')),
  'automations.resolveRef': listed(rows('id', 'automation')),
  'automations.create': {
    ...checked(projOwner('project_id'), task('task_id')),
    needsOne: ['project_id']
  },
  'automations.update': checked(automation('id'), task('task_id')),
  'automations.delete': checked(automation('id')),
  'automations.toggle': checked(automation('id')),
  'automations.reorder': checked(automation('ids[]')),
  'automations.getRuns': checked(automation('automationId')),
  'automations.runManual': checked(automation('id')),
  'automations.clearRuns': checked(automation('automationId')),
  'automations.onChanged': streamed(byActor),
  'computers.claim': none(COMPUTER),
  'computers.mintJoinToken': none(COMPUTER),
  'computers.unrevoke': none(COMPUTER),
  // Events naming another user's task, session or project are dropped in the handler.
  'diagnostics.exportBundle': listed(SCOPED_IN_HANDLER),
  'diagnostics.getConfig': none(HUB_CONFIG),
  'diagnostics.setConfig': none(HUB_CONFIG),
  'hub.setLabel': none(HUB_CONFIG),
  'hub.users.list': none('account management metadata only; no user content'),
  'hub.users.access': none('the current caller role only; no other account or content'),
  'hub.connections.list': none("the caller's own connected-app metadata only; no content"),
  'hub.connections.revoke': none("disconnects the caller's own apps only; no content"),
  'hub.users.create': none('account creation; returns the new account and its password only'),
  'hub.users.disable': none('account access revocation, without content access'),
  'hub.users.enable': none('account access restoration, without content access'),
  'hub.users.setRole': none('account role change, without content access'),
  'hub.users.previewErasure': none('disabled-user erasure counts only; checked in handler'),
  'hub.users.eraseContent': none(
    'erase only a disabled user, checked in handler; never returns content'
  ),
  'hub.users.erasureReports': none('erasure operation metadata only; checked in handler'),
  'hub.users.retryErasure': none('retry confirmed disabled-user erasure; checked in handler'),
  'hub.users.erasureReceipt': none(
    'operation metadata only; owner or disabled-user admin authority checked in handler'
  ),
  'hub.erasure.reports': none(
    'operation metadata only; owner or disabled-user admin authority checked in handler'
  ),
  'hub.erasure.retry': none(
    'operation metadata only; owner or disabled-user admin authority checked in handler'
  ),
  'hub.erasure.receipt': none(
    'operation metadata only; owner or disabled-user admin authority checked in handler'
  ),
  'testPanel.saveProfile': none(`${HUB_CONFIG}: test profiles (a hub-wide setting)`),
  'testPanel.deleteProfile': none(`${HUB_CONFIG}: test profiles (a hub-wide setting)`)
}

// ── reading ids out of a raw input ────────────────────────────────────────────

const isCustom = (r: Ref): r is CustomRef => 'pick' in r

/** Every string found at `at` (see {@link IdRef}). */
export function valuesAt(raw: unknown, at: string): string[] {
  if (at === '') return typeof raw === 'string' && raw ? [raw] : []
  const out: string[] = []
  const walk = (node: unknown, segs: string[]): void => {
    if (node === null || node === undefined) return
    if (segs.length === 0) {
      if (typeof node === 'string' && node) out.push(node)
      return
    }
    const [seg, ...rest] = segs
    if (seg === '[]') {
      if (Array.isArray(node)) for (const item of node) walk(item, rest)
      return
    }
    if (seg === '{}') {
      if (isRecord(node) && rest.length === 0) for (const k of Object.keys(node)) if (k) out.push(k)
      return
    }
    if (isRecord(node)) walk(node[seg], rest)
  }
  // `ids[]` → ['ids', '[]']; `[].projectId` → ['[]', 'projectId']; `counts{}` → ['counts', '{}']
  const segs = at
    .split('.')
    .flatMap((s) =>
      s.endsWith('[]') ? [s.slice(0, -2), '[]'] : s.endsWith('{}') ? [s.slice(0, -2), '{}'] : [s]
    )
    .filter((s) => s !== '')
  walk(raw, segs)
  return out
}

/** The resources a raw input names, per the rule. */
export function resourcesIn(raw: unknown, rule: OwnerRule): OwnedResource[] {
  const out: OwnedResource[] = []
  for (const r of rule.ids ?? []) {
    if (isCustom(r)) out.push(...r.pick(raw))
    else for (const id of valuesAt(raw, r.at)) out.push({ kind: r.kind, id })
  }
  return out
}

/** Whether one of `needsOne` is present. */
export function hasOneOf(raw: unknown, ats: readonly string[]): boolean {
  return ats.some((at) => valuesAt(raw, at).length > 0)
}

export { isCustom as isCustomRef }
