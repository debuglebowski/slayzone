/**
 * Which user content each `user` and `admin` REST route and MCP tool touches, and how
 * the owner gates keep it to its owner on a hub that requires login (T-18) — the
 * `/api/*` and `/mcp` twin of `owner-policy.ts` (tRPC, T-17). `admin` items are owner
 * questions too (T-106): the role decides who may manage, never whose content. Same
 * marks, same decision:
 *
 *   id-checked      the request names user content (`ids`). Every id must pass the
 *                   access function (`access.ts` `canAccess`) before the handler runs;
 *                   one that does not — someone else's, missing, or ownerless —
 *                   answers 404 with one `authz.denied` line. Some also cut their
 *                   result (`output`).
 *   list-filtered   the result is cut to what the caller may access (`output`), and/or
 *                   the handler scopes its query to the caller's projects
 *                   (`scopedInHandler`) where a LIMIT or an aggregate makes cutting
 *                   after the fact wrong.
 *   no-owned-input  names nothing a user owns (`why` says what it touches instead).
 *
 * Keyed exactly like T-15's `REST_ADMIN_POLICY` (`METHOD /path` as registered) and
 * `MCP_ADMIN_POLICY` (tool name); `http-owner-policy.test.ts` cross-checks both maps
 * against the LIVE registrations, so an unmarked new route or tool fails there by
 * name — and is refused at runtime on a hub with login (fail closed).
 *
 * THE DECISION is never made here: an entry only says WHERE the ids are and how the
 * route reads them. Whether an id is accessible is `canAccess` — so sharing (T-100)
 * changes no entry.
 *
 * Inert without login: on the desktop app's hub (`SLAYZONE_HUB_REQUIRE_LOGIN=0`) the
 * gates return before reading these maps.
 *
 * @module api/http-owner-policy
 */
import type { AccessRole, AccessScope, OwnedResource, ResourceKind } from './access'
import { cutArtifactLinks, type OwnerMark } from './owner-policy'

/**
 * How a route reads an id it is given:
 *
 *   exact       a full id (`WHERE id = ?`).
 *   prefix      a full id OR a unique id prefix (`resolveByIdPrefix`, the slay CLI's
 *               addressing). The gate admits it when a row the caller may access
 *               matches; the route's own resolver then only ever sees the caller's
 *               rows (`resolve.ts`), so a prefix shared with someone else's row is
 *               neither ambiguous nor theirs.
 *   projectRef  a project's id OR a case-insensitive name substring, else a unique
 *               id prefix (`resolveProjectRef`); same rule.
 *   taskSession exact session ownership for `<taskId>:<tabId>` keys; other keys
 *               have no task owner and require a separate computer check.
 */
export type HttpIdMatch = 'exact' | 'prefix' | 'projectRef' | 'taskSession'

/**
 * Where an id sits. REST: `params.<name>`, `query.<name>` or `body.<path>` (dotted;
 * `x[]` an array). MCP: the tool argument's path. An absent or null value is skipped
 * (the handler decides whether it is required); an array where one id is expected is
 * checked element by element; any other non-string value is refused.
 */
export interface HttpIdRef {
  readonly at: string
  readonly kind: ResourceKind
  readonly match: HttpIdMatch
  /** Literal values that are not ids (a folder field's `'root'`). */
  readonly except?: readonly string[]
  /**
   * Checked only when the request carries a value at this path (same addressing as
   * `at`): a field that turns an ordinary change into one needing more (switching a
   * task's agent stops it, so it needs the task's owner, as tRPC `task.switchMode`).
   */
  readonly when?: string
}

/** The gate refuses the whole response (404 + audit) when an output filter returns this. */
export const DENY_RESPONSE: unique symbol = Symbol('http-owner-policy.deny')

/** Rewrites a JSON response body to what the scope allows (or {@link DENY_RESPONSE}). */
export type HttpOutputFilter = (body: unknown, scope: AccessScope) => Promise<unknown>

export interface HttpOwnerRule {
  readonly mark: OwnerMark
  readonly ids?: readonly HttpIdRef[]
  /** Cut the JSON body the handler sends (`res.json`). */
  readonly output?: HttpOutputFilter
  /** The handler scopes its own query to the caller's projects; says how. */
  readonly scopedInHandler?: string
  /** The ids are checked inside the handler, not by the gate; says how. */
  readonly checkedInHandler?: string
  /**
   * The role every named id needs (T-100). Unset: a REST GET needs `view`, any other
   * method `edit`; an MCP tool `edit` (owner-scope.ts `restNeedOf` / `mcpNeedOf`).
   */
  readonly need?: AccessRole
  readonly why?: string
}

// ── building blocks ───────────────────────────────────────────────────────────

const ref =
  (kind: ResourceKind, match: HttpIdMatch) =>
  (at: string, except?: readonly string[]): HttpIdRef => ({
    at,
    kind,
    match,
    ...(except ? { except } : {})
  })
const taskMove = ref('taskMove', 'exact')
const task = ref('task', 'exact')
const taskPrefix = ref('task', 'prefix')
const projectExact = ref('project', 'exact')
const projectRef = ref('project', 'projectRef')
const artifact = ref('artifact', 'exact')
const artifactPrefix = ref('artifact', 'prefix')
const folderPrefix = ref('artifactFolder', 'prefix')
const tagPrefix = ref('tag', 'prefix')
const template = ref('template', 'exact')
const templatePrefix = ref('template', 'prefix')
const session = ref('session', 'exact')
/** Task/tab keys require their task's owner; pooled keys have only a computer owner. */
const taskSession = ref('session', 'taskSession')
const tab = ref('tab', 'exact')
const proc = ref('process', 'exact')
const path = ref('path', 'exact')
const computer = ref('computer', 'exact')
const automation = ref('automation', 'exact')
const automationPrefix = ref('automation', 'prefix')
/** The computer side of a task / project (T-100): its one owner user, never shared. */
const taskOwner = ref('taskOwner', 'exact')
const taskOwnerPrefix = ref('taskOwner', 'prefix')
/** Running a task on one's OWN computer (T-100): anyone who may edit it. */
const taskRunnerPrefix = ref('taskRunner', 'prefix')
const projectOwnerExact = ref('projectOwner', 'exact')
const projectOwnerRef = ref('projectOwner', 'projectRef')

const checked = (...ids: HttpIdRef[]): HttpOwnerRule => ({ mark: 'id-checked', ids })
const needing = (need: AccessRole, rule: HttpOwnerRule): HttpOwnerRule => ({ ...rule, need })
const listed = (output: HttpOutputFilter, scopedInHandler?: string): HttpOwnerRule => ({
  mark: 'list-filtered',
  output,
  ...(scopedInHandler ? { scopedInHandler } : {})
})
const none = (why: string): HttpOwnerRule => ({ mark: 'no-owned-input', why })
const then = (rule: HttpOwnerRule, output: HttpOutputFilter): HttpOwnerRule => ({
  ...rule,
  output
})

/** A view named by a route (`:view`, `viewId`) is resolved among the CALLER's own. */
const OWN_VIEW =
  "`:view` / `viewId` is looked up among the caller's own views only (their `viewState` and `view_artifact_owners` rows, keyed by their user id): another user's view cannot be named; a folder is refused unless it is the view's"

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const res = (kind: ResourceKind, id: unknown): OwnedResource | null =>
  typeof id === 'string' && id ? { kind, id } : null

// ── output filters ────────────────────────────────────────────────────────────

/** Rows naming their resource in `field`; a row with none has no owner path: dropped. */
async function keepRows(
  rows: readonly unknown[],
  toResource: (row: Record<string, unknown>) => OwnedResource | null,
  scope: AccessScope
): Promise<unknown[]> {
  const out: unknown[] = []
  for (const row of rows) {
    if (!isRecord(row)) continue
    const r = toResource(row)
    if (r && (await scope.allows(r))) out.push(row)
  }
  return out
}

const byField =
  (field: string, kind: ResourceKind) =>
  (row: Record<string, unknown>): OwnedResource | null =>
    res(kind, row[field])

/** A bare JSON array (`/api/pty`, `/api/processes`). */
const bareRows =
  (toResource: (row: Record<string, unknown>) => OwnedResource | null): HttpOutputFilter =>
  async (body, scope) =>
    Array.isArray(body) ? keepRows(body, toResource, scope) : body

/** Unattached terminal sessions: on the caller's computer, and — when the session
 *  belongs to a task (`<taskId>:<tabId>`) — of a task the caller may access. */
const unattachedRows: HttpOutputFilter = async (body, scope) => {
  if (!Array.isArray(body)) return body
  const out: unknown[] = []
  for (const row of body) {
    if (!isRecord(row)) continue
    const resources = [res('computer', row.computerId)]
    if (typeof row.sessionId === 'string' && /^[^:]+:[^:]+$/.test(row.sessionId))
      resources.push(res('session', row.sessionId))
    const all = resources.filter((r): r is OwnedResource => r !== null)
    if (all.length > 0 && resources.every((r) => r !== null) && (await scope.allowsAll(all)))
      out.push(row)
  }
  return out
}

/** `{ ok, data: [...] }`. */
const dataRows =
  (field: string, kind: ResourceKind): HttpOutputFilter =>
  async (body, scope) =>
    isRecord(body) && Array.isArray(body.data)
      ? { ...body, data: await keepRows(body.data, byField(field, kind), scope) }
      : body

/** `{ ok, data: { <list>: [...] } }`: each named list inside `data` is cut. */
const nestedRows =
  (lists: readonly string[], field: string, kind: ResourceKind): HttpOutputFilter =>
  async (body, scope) => {
    if (!isRecord(body) || !isRecord(body.data)) return body
    const data: Record<string, unknown> = { ...body.data }
    for (const key of lists) {
      if (Array.isArray(data[key]))
        data[key] = await keepRows(data[key], byField(field, kind), scope)
    }
    return { ...body, data }
  }

/** `{ ok, data: { <field>: id } }` — one resource: refused outright when not the caller's. */
const dataOne =
  (field: string, kind: ResourceKind): HttpOutputFilter =>
  async (body, scope) => {
    if (!isRecord(body) || !isRecord(body.data)) return body
    const r = res(kind, body.data[field])
    return r && (await scope.allows(r)) ? body : DENY_RESPONSE
  }

/** `{ ok, data: { linked } }` (a task's artifact list): its links cut like `artifacts.linksByTask`. */
const linkedEntries: HttpOutputFilter = async (body, scope) =>
  isRecord(body) && isRecord(body.data) && isRecord(body.data.linked)
    ? { ...body, data: { ...body.data, linked: await cutArtifactLinks(body.data.linked, scope) } }
    : body

/** A process row: its task when set, else its project (`processes.list`, T-17). */
const processRow = (row: Record<string, unknown>): OwnedResource | null =>
  res('taskOwner', row.taskId) ?? res('projectOwner', row.projectId)

// ── reasons for `no-owned-input` ──────────────────────────────────────────────

const SELF =
  "the caller's own panel settings (per-user since T-16: SettingsService.forUser(principal))"
const SIGNAL =
  "a refresh ping: carries no content, and is attributed to the caller (the security context the gate re-enters) so T-17's stream filter delivers it to the caller only"
const DEEP_LINK =
  "the desktop app's own OAuth deep-link callback (app.auth.onCallback, a desktop-host event): names nothing a user owns"
const COMPUTER =
  "the computer roster: cut in the handler to the caller's own, or every one for an admin (management metadata; computer-access.ts, T-19)"
const DIRECT_ADDRESSES =
  "the listener addresses of the caller's own live direct-link grants (direct-link.ts issuedAddresses): cut in the handler to the caller"
const ACCOUNTS =
  'hub accounts (email, name, role, disabled): what the admin manages; no project content'
const ERASURE =
  "erasing a disabled account's content: decided by content-erasure admin.ts (admin + full session, disabled target, typed email); answers counts, ids and receipts, never content"

const FEDERATION =
  "the desktop app's other hubs: refused in the handler on a hub with login (rest-api/federation.ts); a forwarded call is authorized by the hub it reaches, as the app's sign-in there"

// ── REST ──────────────────────────────────────────────────────────────────────

const taskRowsById = dataRows('id', 'task')

export const REST_OWNER_POLICY: Record<string, HttpOwnerRule> = {
  // ── agent hooks ──
  'POST /api/agent-hook': {
    mark: 'id-checked',
    checkedInHandler:
      'processAgentHook resolves the envelope to its task / slay session and drops (with an audit line) any event the reporting principal may not access (agent-hook-owner.ts)'
  },

  // ── artifacts ──
  'POST /api/artifact-folders': checked(taskPrefix('body.taskId'), folderPrefix('body.parentId')),
  'DELETE /api/artifact-folders/:id': checked(folderPrefix('params.id')),
  'PATCH /api/artifact-folders/:id': checked(
    folderPrefix('params.id'),
    folderPrefix('body.parentId', ['root'])
  ),
  // JSON body, or raw bytes with the refs in the query string (createArtifactFromStream).
  'POST /api/artifacts': checked(
    taskPrefix('body.taskId'),
    folderPrefix('body.folderId'),
    taskPrefix('query.taskId'),
    folderPrefix('query.folderId', ['root'])
  ),
  'POST /api/artifacts/move': checked(
    taskPrefix('body.destTaskId'),
    taskPrefix('body.sourceTaskId'),
    artifactPrefix('body.artifactIds[]'),
    folderPrefix('body.folderIds[]'),
    folderPrefix('body.destFolderId', ['root'])
    // body.entryIds[] (artifact OR folder prefixes) are checked in the handler:
    // each resolves through resolveByIdPrefix, which sees only the caller's rows.
  ),
  'DELETE /api/artifacts/:id': checked(artifactPrefix('params.id')),
  'GET /api/artifacts/:id': checked(artifactPrefix('params.id')),
  'PATCH /api/artifacts/:id': checked(
    artifactPrefix('params.id'),
    folderPrefix('body.folderId', ['root'])
  ),
  'GET /api/artifacts/:id/content': checked(artifactPrefix('params.id')),
  'POST /api/artifacts/:id/content': checked(artifactPrefix('params.id')),
  'PUT /api/artifacts/:id/content': checked(artifactPrefix('params.id')),
  'GET /api/artifacts/:id/versions': checked(artifactPrefix('params.id')),
  'PATCH /api/artifacts/:id/versions': checked(artifactPrefix('params.id')),
  'POST /api/artifacts/:id/versions': checked(artifactPrefix('params.id')),
  'GET /api/artifacts/:id/versions/content': checked(artifactPrefix('params.id')),
  'GET /api/artifacts/:id/versions/current': checked(artifactPrefix('params.id')),
  'POST /api/artifacts/:id/versions/current': checked(artifactPrefix('params.id')),
  'GET /api/artifacts/:id/versions/diff': checked(artifactPrefix('params.id')),
  'POST /api/artifacts/:id/versions/prune': checked(artifactPrefix('params.id')),
  'GET /api/artifacts/search': {
    ...checked(taskPrefix('query.taskId'), folderPrefix('query.folderId', ['root'])),
    scopedInHandler:
      '`allTasks` scans only the caller’s projects (searchArtifacts `projectIds`), so neither the results, the scanned count nor the skipped-large titles name anyone else’s',
    checkedInHandler: OWN_VIEW
  },
  // Links: the task named; each entry prefix resolves through resolveByIdPrefix in the
  // handler, which sees only the caller's rows (as `move`'s entryIds).
  'POST /api/artifacts/link': checked(taskPrefix('body.taskId')),
  'POST /api/artifacts/unlink': checked(taskPrefix('body.taskId')),
  'POST /api/open-artifact/:id': checked(artifact('params.id')),
  'GET /api/tasks/:id/artifacts': then(checked(taskPrefix('params.id')), linkedEntries),
  'POST /api/tasks/:id/artifacts': checked(taskPrefix('params.id')),

  // ── views (docs/plans/spaces-and-views.md): the caller's own, and their artifacts ──
  'GET /api/views': none(
    "the caller's own views (their `viewState`, per user, T-16): read for their user id only"
  ),
  'GET /api/views/:view/artifacts': { mark: 'id-checked', checkedInHandler: OWN_VIEW },
  'POST /api/views/:view/artifacts': {
    ...checked(folderPrefix('query.folderId', ['root'])),
    checkedInHandler: OWN_VIEW
  },
  'POST /api/views/:view/artifact-folders': {
    ...checked(folderPrefix('body.parentId', ['root'])),
    checkedInHandler: OWN_VIEW
  },

  // ── auth ──
  'POST /api/auth/deep-link': none(DEEP_LINK),

  // ── browser panel (keyed by the task whose panel it is) ──
  'POST /api/browser/click': checked(taskOwner('body.taskId')),
  'GET /api/browser/content': checked(taskOwner('query.taskId')),
  'POST /api/browser/eval': checked(taskOwner('body.taskId')),
  'POST /api/browser/navigate': checked(taskOwner('body.taskId')),
  'POST /api/browser/screenshot': checked(taskOwner('body.taskId')),
  'GET /api/browser/tabs': checked(taskOwner('query.taskId')),
  'POST /api/browser/tabs': checked(taskOwner('body.taskId')),
  'POST /api/browser/type': checked(taskOwner('body.taskId')),
  'GET /api/browser/url': checked(taskOwner('query.taskId')),

  // ── workspace files (fileEditor.readFile's marks: the scope task / project and the
  // computer it may name) ──
  'GET /api/files/raw': checked(
    taskOwner('query.taskId'),
    projectOwnerExact('query.projectId'),
    computer('query.computerId')
  ),

  // ── app ──
  'POST /api/close-task/:id': needing('view', checked(task('params.id'))),
  'POST /api/tasks/:id/move': {
    ...checked(taskOwnerPrefix('params.id')),
    checkedInHandler:
      'resolveProjectRef checks local target ownership; the app checks cross-hub targets'
  },
  'POST /api/tasks/:id/copy': {
    ...checked(taskOwnerPrefix('params.id')),
    checkedInHandler:
      'resolveProjectRef checks local target ownership; the app checks cross-hub targets'
  },
  'POST /api/projects/:id/move': checked(projectOwnerRef('params.id')),
  'POST /api/projects/:id/copy': checked(projectOwnerRef('params.id')),
  'GET /api/task-moves': listed(dataRows('id', 'taskMove')),
  'GET /api/task-moves/:id': checked(taskMove('params.id')),
  'POST /api/task-moves/:id/pause': checked(taskMove('params.id')),
  'POST /api/task-moves/:id/resume': checked(taskMove('params.id')),
  'POST /api/task-moves/:id/cancel': checked(taskMove('params.id')),
  'POST /api/open-task/:id': needing('view', checked(taskPrefix('params.id'))),
  'POST /api/notify': none(SIGNAL),
  'GET /api/usage': none('rate-limit windows for providers configured on a local desktop app'),
  'GET /api/computers': none(COMPUTER),
  'GET /api/computers/direct-addresses': none(DIRECT_ADDRESSES),

  // ── panels ──
  'GET /api/panels': none(SELF),
  'POST /api/panels': none(SELF),
  'DELETE /api/panels/:idOrName': none(SELF),
  'PATCH /api/panels/:idOrName': none(SELF),

  // ── processes ──
  'GET /api/processes': listed(bareRows(processRow)),
  'DELETE /api/processes/:id': checked(proc('params.id')),
  'GET /api/processes/:id/follow': checked(proc('params.id')),
  'GET /api/processes/:id/logs': checked(proc('params.id')),
  'POST /api/processes/:id/restart': checked(proc('params.id')),
  'POST /api/processes/:id/start': checked(proc('params.id')),
  'POST /api/processes/:id/stop': checked(proc('params.id')),

  // ── projects ──
  'GET /api/projects': listed(dataRows('id', 'project')),
  // A project's path is a registered root (access.ts `path`): pointing one at someone
  // else's directory would make it yours.
  'POST /api/projects': checked(path('body.path'), computer('body.computerId')),
  'PATCH /api/projects/:id': needing(
    'manage',
    checked(projectRef('params.id'), path('body.path'), computer('body.computerId'))
  ),
  'POST /api/projects/:id/skills': checked(projectOwnerRef('params.id')),
  // A project's own default agent: as tRPC `settings.setProjectOverride`.
  'PUT /api/projects/:id/default-agent': needing('manage', checked(projectRef('params.id'))),
  'DELETE /api/projects/:id/default-agent': needing('manage', checked(projectRef('params.id'))),
  'GET /api/settings/default-agent': checked(projectRef('query.project')),
  'PUT /api/settings/default-agent': none('the hub-wide default agent setting'),
  'GET /api/projects/resolve-by-path': then(checked(path('query.path')), dataOne('id', 'project')),

  // ── pty (a runtime session key) ──
  'GET /api/pty': listed(bareRows(byField('sessionId', 'session'))),
  'DELETE /api/pty/:id': checked(session('params.id')),
  'GET /api/pty/:id/buffer': checked(session('params.id')),
  'GET /api/pty/:id/follow': checked(session('params.id')),
  'POST /api/pty/:id/submit': checked(session('params.id')),
  'GET /api/pty/:id/wait': checked(session('params.id')),
  'POST /api/pty/:id/write': checked(session('params.id')),
  'POST /api/pty/respawn': checked(taskOwner('body.taskId')),
  'POST /api/pty/start': checked(taskOwner('body.taskId')),
  // A previous hub run's sessions still running on a computer: its owner's.
  // And the task's, when the session belongs to one (same rule as tRPC/list).
  'GET /api/pty/unattached': listed(unattachedRows),
  'POST /api/pty/unattached/:computerId/:sessionId/attach': checked(
    computer('params.computerId'),
    taskSession('params.sessionId')
  ),
  'DELETE /api/pty/unattached/:computerId/:sessionId': checked(
    computer('params.computerId'),
    taskSession('params.sessionId')
  ),

  // ── chat (a task's chat tab: task by prefix, optional other tab of it) ──
  'GET /api/chat/:id/status': checked(taskOwnerPrefix('params.id'), tab('query.tab')),
  'GET /api/chat/:id/prompts': checked(taskOwnerPrefix('params.id'), tab('query.tab')),
  'GET /api/chat/:id/transcript': checked(taskOwnerPrefix('params.id'), tab('query.tab')),
  'GET /api/chat/:id/wait': checked(taskOwnerPrefix('params.id'), tab('query.tab')),
  'GET /api/chat/:id/follow': checked(taskOwnerPrefix('params.id'), tab('query.tab')),
  'POST /api/chat/:id/send': checked(taskOwnerPrefix('params.id'), tab('body.tab')),
  'POST /api/chat/:id/prompts/:requestId': checked(taskOwnerPrefix('params.id'), tab('body.tab')),
  'POST /api/chat/:id/interrupt': checked(taskOwnerPrefix('params.id'), tab('body.tab')),
  'POST /api/chat/:id/stop': checked(taskOwnerPrefix('params.id'), tab('body.tab')),
  'POST /api/chat/:id/restart': checked(taskOwnerPrefix('params.id'), tab('body.tab')),
  'POST /api/chat/:id/kill': checked(taskOwnerPrefix('params.id'), tab('body.tab')),
  'POST /api/chat/:id/reset': checked(taskOwnerPrefix('params.id'), tab('body.tab')),
  'GET /api/chat/:id/queue': checked(taskOwnerPrefix('params.id'), tab('query.tab')),
  'DELETE /api/chat/:id/queue': checked(taskOwnerPrefix('params.id'), tab('query.tab')),
  'DELETE /api/chat/:id/queue/:itemId': checked(taskOwnerPrefix('params.id'), tab('query.tab')),
  'POST /api/chat/:id/queue/:itemId/steer': checked(taskOwnerPrefix('params.id'), tab('body.tab')),
  'POST /api/chat/:id/settings': checked(taskOwnerPrefix('params.id'), tab('body.tab')),
  'POST /api/chat/:id/fork': checked(taskOwnerPrefix('params.id'), tab('body.tab')),
  'POST /api/chat/:id/rewind': checked(taskOwnerPrefix('params.id'), tab('body.tab')),
  'POST /api/chat/:id/handoff': checked(taskOwnerPrefix('params.id'), tab('body.tab')),

  // ── agent (a task's main agent, chat or terminal) ──
  'GET /api/agent/:id/status': checked(taskOwnerPrefix('params.id')),
  'POST /api/agent/:id/start': checked(taskOwnerPrefix('params.id')),
  'POST /api/agent/:id/send': checked(taskOwnerPrefix('params.id')),
  'GET /api/agent/:id/wait': checked(taskOwnerPrefix('params.id')),
  // Reads the agent state of the tasks `:id` controls (as the controller link shows them).
  'GET /api/agent/:id/controlled/wait': checked(taskPrefix('params.id')),
  'GET /api/agent/:id/read': checked(taskOwnerPrefix('params.id')),
  'POST /api/agent/:id/interrupt': checked(taskOwnerPrefix('params.id')),
  'POST /api/agent/:id/pause': checked(taskOwnerPrefix('params.id')),
  // Every running main agent: cut to the tasks whose agent the caller may drive (the
  // task's owner, as `GET /api/agent/:id/status`) — a project member sees no one
  // else's agent state.
  'GET /api/agents': listed(dataRows('taskId', 'taskOwner')),

  // ── terminal tabs ──
  'POST /api/tabs/create': checked(taskOwner('body.taskId')),
  'POST /api/tabs/rename': checked(tab('body.id')),
  'POST /api/tabs/split': checked(tab('body.tabId')),

  // ── tags ──
  'GET /api/tags': checked(projectRef('query.project')),
  'POST /api/tags': checked(projectRef('body.project')),
  'DELETE /api/tags/:id': checked(tagPrefix('params.id')),
  'PATCH /api/tags/:id': checked(tagPrefix('params.id')),

  // ── tasks ──
  'GET /api/tasks': listed(
    dataRows('id', 'task'),
    'the SQL itself is restricted to the caller’s projects, so `limit` counts only their rows'
  ),
  'GET /api/tasks/search': listed(
    taskRowsById,
    'the SQL itself is restricted to the caller’s projects, so `limit` counts only their rows'
  ),
  'POST /api/tasks': checked(
    projectRef('body.project'),
    projectRef('body.projectId'),
    task('body.parentId'),
    template('body.templateId')
  ),
  'DELETE /api/tasks/:id': checked(taskPrefix('params.id')),
  // A blocker or blocked-by can be in another project (cross-project dependency):
  // those rows are cut, the task itself is the caller's.
  'GET /api/tasks/:id': then(
    checked(taskPrefix('params.id')),
    nestedRows(['blockers', 'blocking'], 'id', 'task')
  ),
  'PATCH /api/tasks/:id': checked(
    taskPrefix('params.id'),
    projectExact('body.projectId'),
    // A project by name (the slay CLI's `--project`, the Claude app's tasks_update):
    // the handler resolves it after this gate, so the gate checks it too.
    projectRef('body.project'),
    // Switching the agent stops the running one and clears its conversations: the
    // task's owner only, as `task.switchMode` / `reset-conversation`.
    { ...taskOwnerPrefix('params.id'), when: 'body.agentId' },
    taskPrefix('body.parentId'),
    taskPrefix('body.duplicateOfId'),
    path('body.worktreePath'),
    path('body.baseDir')
  ),
  'POST /api/tasks/:id/archive': checked(taskPrefix('params.id')),
  'GET /api/tasks/:id/blocked': then(
    checked(taskPrefix('params.id')),
    nestedRows(['blockers'], 'id', 'task')
  ),
  'POST /api/tasks/:id/blocked': then(
    checked(taskPrefix('params.id')),
    nestedRows(['blockers'], 'id', 'task')
  ),
  'GET /api/tasks/:id/reports': checked(taskPrefix('params.id')),
  // The task's folders, read from its computer: the same rule as `task.paths`.
  'GET /api/tasks/:id/paths': checked(taskRunnerPrefix('params.id')),
  // The newest reports across tasks: cut to the caller's tasks.
  'GET /api/reports/recent': listed(
    dataRows('taskId', 'task'),
    'the SQL itself is restricted to the caller’s projects, so `limit` counts only their rows'
  ),
  'POST /api/tasks/:id/reports': checked(taskPrefix('params.id')),
  'GET /api/tasks/:id/findings': checked(taskPrefix('params.id')),
  'POST /api/tasks/:id/findings/dismiss': checked(taskPrefix('params.id')),
  'POST /api/tasks/:id/findings/resolve': checked(taskPrefix('params.id')),
  'POST /api/tasks/:id/findings/:findingId/move': checked(taskPrefix('params.id')),
  'GET /api/tasks/:id/controller': checked(taskPrefix('params.id')),
  'POST /api/tasks/:id/worktree': checked(taskPrefix('params.id')),
  'PUT /api/tasks/:id/controller': checked(
    taskPrefix('params.id'),
    taskPrefix('body.controllerId')
  ),
  'DELETE /api/tasks/:id/blockers': then(
    checked(taskPrefix('params.id'), taskPrefix('body.remove[]')),
    taskRowsById
  ),
  'GET /api/tasks/:id/blockers': then(checked(taskPrefix('params.id')), taskRowsById),
  'POST /api/tasks/:id/blockers': then(
    checked(taskPrefix('params.id'), taskPrefix('body.add[]'), taskPrefix('body.set[]')),
    taskRowsById
  ),
  'GET /api/tasks/:id/blocking': then(checked(taskPrefix('params.id')), taskRowsById),
  'POST /api/tasks/:id/done': checked(taskPrefix('params.id')),
  'POST /api/tasks/:id/triage': checked(taskPrefix('params.id'), taskPrefix('body.duplicateOf')),
  'POST /api/tasks/:id/snooze': checked(taskPrefix('params.id'), taskPrefix('body.wait[].task')),
  'DELETE /api/tasks/:id/snooze': checked(taskPrefix('params.id')),
  // The layout: reading and hiding/renaming like a task update; switching and opening
  // panels may start terminals (terminal_tabs rows), so the task's owner only, like
  // POST /api/tabs/create.
  'GET /api/tasks/:id/layout': checked(taskPrefix('params.id')),
  'PUT /api/tasks/:id/layout': checked(taskOwnerPrefix('params.id')),
  'POST /api/tasks/:id/panels': checked(taskOwnerPrefix('params.id')),
  'PATCH /api/tasks/:id/panels/:instanceId': checked(taskPrefix('params.id')),
  'DELETE /api/tasks/:id/panels/:instanceId': checked(taskPrefix('params.id')),
  'GET /api/tasks/:id/progress': checked(taskPrefix('params.id')),
  'POST /api/tasks/:id/reset-conversation': checked(taskOwnerPrefix('params.id')),
  'GET /api/tasks/:id/subtasks': then(checked(taskPrefix('params.id')), taskRowsById),
  'POST /api/tasks/:id/subtasks': checked(taskPrefix('params.id')),
  'DELETE /api/tasks/:id/tags': checked(taskPrefix('params.id')),
  'POST /api/tasks/:id/tags': checked(taskPrefix('params.id')),
  'POST /api/tasks/:id/unarchive': checked(task('params.id')),
  'POST /api/tasks/archive-many': checked(task('body.ids[]')),

  // ── templates ──
  'GET /api/templates': checked(projectRef('query.project')),
  'POST /api/templates': checked(projectRef('body.project')),
  'DELETE /api/templates/:id': checked(templatePrefix('params.id')),
  'GET /api/templates/:id': checked(templatePrefix('params.id')),
  'PATCH /api/templates/:id': checked(templatePrefix('params.id')),

  // ── `admin` routes (T-106): management, never another user's content (O-6) ──
  // Automations are their project's: an admin manages only those in its own projects.
  'GET /api/automations': checked(projectOwnerRef('query.project')),
  'POST /api/automations': checked(projectOwnerRef('body.project'), task('body.task_id')),
  'DELETE /api/automations/:id': checked(automationPrefix('params.id')),
  'GET /api/automations/:id': checked(automationPrefix('params.id')),
  'PATCH /api/automations/:id': checked(automationPrefix('params.id'), task('body.task_id')),
  'POST /api/automations/:id/run': checked(automation('params.id')),
  'GET /api/automations/:id/runs': checked(automationPrefix('params.id')),
  'POST /api/computers/join-token': none(COMPUTER),
  'DELETE /api/hub/users': none(ACCOUNTS),
  'GET /api/hub/users': none(ACCOUNTS),
  'PATCH /api/hub/users': none(ACCOUNTS),
  'POST /api/hub/users': none(ACCOUNTS),
  // Break-glass v2 (added): revoke / unrevoke. Metadata only; the handler asks T-19's
  // `mayManageComputer` (an admin: any existing computer), else 404.
  'PATCH /api/hub/computers': none(
    'computer lifecycle (revoked or not): management metadata, decided in the handler by computer-access.ts mayManageComputer (T-19); no content'
  ),
  // Replacing a re-enrolled computer: both computers' lifecycle, decided in the handler
  // by mayManageComputer (T-19), else 404. Offers name computers and counts; no content.
  'GET /api/hub/computers/takeovers': none(
    'computer lifecycle offers: management metadata (names, counts), filtered in the handler by computer-access.ts mayManageComputer (T-19); no content'
  ),
  'POST /api/hub/computers/replace': none(
    'computer lifecycle (one computer replaced by another): decided in the handler by computer-access.ts mayManageComputer for both (T-19); no content'
  ),
  // Content erasure (added): another account's content is ERASED, never read. The
  // service decides (content-erasure admin.ts: admin + full session, a disabled target,
  // the typed email); it answers counts, ids and receipts only.
  'GET /api/hub/content-erasure': none(ERASURE),
  'POST /api/hub/content-erasure': none(ERASURE),
  // `slay` across the desktop app's hubs (rest-api/federation.ts): only on a hub
  // without login (refused in the handler otherwise); the other hub decides.
  'GET /api/federation/hubs': none(FEDERATION),
  'GET /api/federation/hubs/:hubId/*rest': none(FEDERATION),
  'POST /api/federation/hubs/:hubId/*rest': none(FEDERATION),
  'PUT /api/federation/hubs/:hubId/*rest': none(FEDERATION),
  'PATCH /api/federation/hubs/:hubId/*rest': none(FEDERATION),
  'DELETE /api/federation/hubs/:hubId/*rest': none(FEDERATION)
}

// ── MCP ───────────────────────────────────────────────────────────────────────

export const MCP_OWNER_POLICY: Record<string, HttpOwnerRule> = {
  archive_many_task: checked(task('ids[]')),
  archive_task: checked(task('id')),
  create_subtask: checked(task('parent_task_id')),
  create_task: checked(projectExact('projectId'), task('parentId'), template('templateId')),
  delete_task: checked(task('id')),
  get_current_task_id: needing('view', checked(task('task_id'))),
  unarchive_task: checked(task('id')),
  update_task: checked(task('task_id'), task('parent_id'))
}
