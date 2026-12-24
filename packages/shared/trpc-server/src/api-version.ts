/**
 * Client ↔ hub API compatibility contract (docs/plans/client-hub-compat.md).
 *
 * A remote hub and the apps that connect to it (desktop, web shell, mobile, CLI)
 * update independently, so a client can be newer or older than its hub. Covers the
 * tRPC surface (every app's socket); the CLI's REST routes are not part of it yet. This module
 * is the one place both sides read to decide whether they can work together:
 *
 * - {@link HUB_API_VERSION}: the API surface's version. Bumped by the release that
 *   changes the API in a way {@link MIN_CLIENT_API} or {@link MIN_HUB_API} must
 *   exclude — `pnpm check:api-compat` (scripts/check-api-compat.mjs) says when.
 * - {@link MIN_CLIENT_API}: the oldest client API a hub of this release serves. A
 *   client below it gets `CLIENT_TOO_OLD` on every call but `hub.describe`.
 * - {@link MIN_HUB_API}: the oldest hub API a client of this release works with. A
 *   hub below it reads `incompatible` in the client (banner, Hubs card) and the
 *   client sends it nothing but `hub.describe`.
 *
 * A side that predates this contract sends no version and counts as API 0.
 *
 * Client-safe: no Node, no tRPC server imports (`@slayzone/trpc-server/api-version`).
 *
 * @module trpc-server/api-version
 */

/** This release's API version. Raise only with the minimums the compat check asks for. */
export const HUB_API_VERSION = 1

/** Oldest client API a hub of this release serves. 0 = every client, incl. pre-contract ones. */
export const MIN_CLIENT_API = 0

/**
 * Oldest hub API a client of this release works with. 0 would be every hub, incl.
 * pre-contract ones. 1: this app calls procedures a pre-contract hub (≤ v0.43) lacks
 * (open-tabs sync, the batched git panel reads, …) and reads fields it does not send,
 * with no feature flag such a hub could have announced — so it says "update the hub"
 * up front instead (`pnpm check:api-compat`).
 */
export const MIN_HUB_API = 1

/**
 * Optional hub features a client must check before using (`hub.describe` → `features`).
 * A new procedure or behaviour a client depends on goes here, so a client hides it on
 * an older hub instead of calling into a NOT_FOUND. Append-only.
 */
export const HUB_FEATURES = [
  /** A `Uint8Array` in an input may come as base64 (`bytes:base64`, ./wire-bytes). */
  'compact-bytes',
  /** Chat history carries tool previews (`chatDisplay` = display version). */
  'tool-previews',
  /** `app.backup.restore` stages the restore and the hub restarts itself (it answers a
   *  `RestoreResult`); `app.backup.restoreStatus` says when it is back; `hub.describe`
   *  carries `dataGeneration`. Older hubs relaunched the desktop app and answered
   *  nothing. */
  'hub-restart-restore',
  /** `task.search`: title + description search on the hub, archived tasks included. */
  'task-search',
  /** `task.loadBoardData` takes `archived: 'exclude'` (answers `archivedExcluded`);
   *  `task.loadArchivedRows` loads a project's archived tasks on demand. */
  'board-archived-scope',
  /** `taskMoves.onChanged`: a push when a task move changes (no need to poll `list`). */
  'task-moves-push',
  /** Task panel layouts (`tasks.panel_layout`) and `task.onLayoutChanged`, the event
   *  for layout changes made outside the task view (REST / `slay panels layout`). */
  'task-layout',
  /** Views own artifacts: `artifacts.viewOwner` / `artifacts.deleteView`, and every
   *  artifact procedure takes a view's owner id where it takes a task id. */
  'view-artifacts',
  /** Agents' reports and orchestration (docs/plans/spaces-and-views.md): `reports.*`
   *  (notes, turn-end replies, todos, the board's digest; asks and handoffs until
   *  v0.47, when they were removed: `reports.asks` answers [] and `reports.handoff`
   *  refuses, for older apps) and `controls.*` (Controlled by). An older hub stores
   *  none: Activity and the board's report properties say to update it. */
  'task-reports',
  /** `timeline.lanes`: agent state history for a view's Timeline. */
  'agent-timeline',
  /** `taskTerminals.split` takes `mode`: a split pane may be an agent, not only a
   *  terminal. An older hub drops `mode` and would open a terminal. */
  'split-agent-pane',
  /** `reviews.list` / `reviews.projectRepos` / `reviews.taskLinks`: the review inbox —
   *  my PRs across GitHub from the default computer's gh, repos, task links. */
  'reviews',
  /** `reviews.ghComputers` / `reviews.setGhComputer`: which computer's gh reads the
   *  review inbox (the user's choice, else automatic with fallback), and `reviews.list`
   *  answers which computer it passed over (`computer.fallbackFrom`). */
  'reviews-gh-computer',
  /** The PR panel's reads and actions: `worktrees.getPrDetail` / `getPrBehindBy` /
   *  `getPrRangeDiff` and its review, thread, reviewer, auto-merge, ready, update-branch
   *  and file-viewed mutations. An older hub has the PR tab's old reads only. */
  'pr-detail',
  /** `worktrees.getPrWatch` / `setPrWatch`: Watch PR wakes the task's agent when its PR
   *  changes. */
  'pr-watch',
  /** `findings.*`: what an agent did outside SlayZone (PRs, worktrees, branch switches,
   *  links), shown on the task with its actions. */
  'task-findings',
  /** `task.triage`: accept / snooze / decline a task in triage in one step. */
  'task-triage',
  /** `artifacts.link` / `unlink` / `linksByTask`: a task shows another task's artifact
   *  entries, live. */
  'artifact-links',
  /** `pty.pauseTask`: hibernate a task's main agent now (it resumes on open). */
  'agent-pause',
  /** References in text (`@slayzone/refs`): `artifacts.resolveRef` and
   *  `automations.resolveRef` find one by whole id or short prefix; `task.mentions` lists
   *  the tasks whose text names one. An older hub shows
   *  those references as written. */
  'refs',
  /** "Blocked by" links that wait for a state of their blocker and clear themselves
   *  (`task.getBlockerWaits` / `task.setBlockerState`, `task.addBlocker`'s `state`). An
   *  older hub ignores the state: the app does not offer it there. */
  'blocker-waits',
  /** A task blocked on several tasks unblocked by the first one there
   *  (`task.setBlockerWaits`'s `match`, `tasks.blocker_match`); an older hub strips it. */
  'blocker-match',
  /** Blocked that comes back on its own: `blocked_until` on a block by hand (`task.update`'s
   *  `blockedUntil`), lifted by the hub's waker, and `task.setBlockerWaits` (the Blocked
   *  popover's links). An older hub drops the time and has no such procedure: the app
   *  marks the task blocked as before there. */
  'blocked-until',
  /** `agentMessage.send`: type to a task's agent without its page (Slay Mode's message
   *  window), the message named so its wait in a chat agent's queue can be followed. */
  'agent-message',
  /** `hub.connections.list` / `revoke`: the account's AI-app connections (the Claude
   *  app over MCP OAuth). An older hub has none: Settings hides Connected apps. */
  'mcp-connections',
  /** `agentMessage.send` takes `attachments` (sent before the text) and
   *  `agentMessage.target` says where a message goes (the chat tab files upload to, the
   *  mode that says how they travel): Slay Mode's message window attaches images. An
   *  older hub drops `attachments`, so the window offers none there. */
  'agent-message-files',
  /** `history.slayMode.*`: Slay Mode sessions and their entries kept on the hub (the
   *  History panel's past sessions, Keep history's prune). An older hub keeps none: the
   *  session running stays in its window and the panel lists no earlier ones. */
  'slay-mode-history',
  /** `pty.onWaitingOn`: what an agent waits on the user for, pushed as it changes (and
   *  `waitingOn` / `awaitingUser` in `pty.sessionList`). An older hub has neither: the
   *  app does not subscribe there and nothing shows as waiting. */
  'agent-waiting-on',
  /** `rest.log.*` / `rest.state` / `rest.onState`: Slay Mode's rest log on the hub and
   *  the rest state it pushes (the meter, breaks due). An older hub has neither: the app
   *  logs no rest there and shows no meter or break. */
  'rest',
  /** `rest.calendar.*`: Google Calendar (read only) for Slay Mode's rest. An older hub has
   *  none: Settings › Rest shows no Calendar section there. */
  'rest-calendar',
  /** `task.acknowledge` / `task.setBlocked` / `task.snooze`: the named task actions, one
   *  op each, single or bulk (ops/task-actions.ts). An older hub has none: the app writes
   *  the same fields with `task.updateMany` there. */
  'task-actions',
  /** A running agent moves to its task's new folder once its work ended: `pty.requestMove`
   *  / `pty.onMoveReady` (terminal), `chat.moveNow` and the chat's `session-move` events.
   *  An older hub has none: the app restarts a terminal agent there at once, as before. */
  'agent-folder-move',
  /** The shared agent tabs can set the task's main agent and browse prior conversations. */
  'shared-agent-tabs',
  /** `rest.calendar.app` / `setApp` / `clearApp`: the Google app saved in Settings › Rest ›
   *  Calendar. An older hub has only its environment's: the app offers no field there. */
  'rest-calendar-app',
  /** Task scope, recurring triggers and native task actions in project automations. */
  'task-automations',
  /** `slack.*`: the hub's Slack app (tokens, main project, linked channels). An older hub
   *  has none: Settings › Slack says to update it. */
  'slack-app',
  /** `history.slayMode.addEvents` accepts field edits and Not now queue actions.
   *  The app keeps those entries in its window when the hub predates them. */
  'slay-mode-history-edit-and-queue',
  /** task.openDetails reads hub-owned page data in one request. */
  'task-open-details',
  /** Board revisions (notify `board-journal.ts`): `task.loadBoardData` answers its
   *  `epoch` + `revision`, `notify.onTasksChanged({ revisions: true })` events carry
   *  `revision`, and `task.loadBoardChanges` answers what changed since one — the
   *  catch-up after a dropped socket instead of the whole board. */
  'board-revisions',
  /** `GET /api/trpc-sockets/status?sid=`: whether the hub has one `/trpc` socket and how
   *  many frames it got on it (./socket-status). An app checks a slow call's socket with
   *  it; on an older hub it never closes a socket for a slow call. */
  'trpc-socket-status',
  /** `computers.extendDirectLinks`: a direct-link renewal keeps the grant (one call per
   *  client for all its leases, one `direct.extend` per computer). An older hub has none:
   *  the client renews by a new grant per lease (`issueDirectLink`), as before. */
  'direct-link-extend',
  /** `pty.write` takes `order: { stream, seq }`: the hub applies one stream's writes in
   *  seq order whatever its checks take (terminal `pty-write-order.ts`), so a client may
   *  have several keys in flight. An older hub has none: one write at a time, as before. */
  'pty-write-order',
  /** `task.openPage`: a task page's data, tabs, settings and main agent's live state in
   *  one request (task/server/task-page.ts). An older hub: the page reads them one by
   *  one, as before. */
  'task-open-page',
  /** `settings.getMany`: several settings in one read, each as `settings.get` answers
   *  it. A client merges the single-key reads of one tick into it; an older hub gets
   *  them one by one, as before. */
  'settings-get-many',
  /** `notify.onTasksChanged({ changeKinds: true })` events say what of the named tasks
   *  changed (`TasksChangedEvent.kinds`: row, tags, artifacts, reports, findings,
   *  controls), and every report and control write names its task — a client refetches
   *  only what changed and needs no poll for reports. An older hub sends no kinds:
   *  everything of the named tasks is refetched, and reports are polled, as before. */
  'task-change-kinds',
  /** `reports.recentSince`: the newest reports across tasks as a delta (a cursor, the
   *  reports since it, and the current refs of asked tasks). An older hub has only
   *  `reports.recent`: the app re-reads the whole page, as before. */
  'reports-recent-delta',
  /** `task.backToTodo`: Back to Todo, each task to its project's Todo column, read
   *  (ops/task-actions.ts). An older hub has none: the app moves the tasks with
   *  `task.updateMany`, one write per target column. */
  'back-to-todo',
  /** `task.triage` accept takes `status`: the column to accept to (Slay Mode's In
   *  progress / Todo / Backlog). An older hub drops it and accepts to the project's
   *  default column; the app then moves the task with `task.update`. */
  'triage-accept-to',
  /** Slay Mode history keeps `triage` entries: a task in triage sorted from the queue
   *  (In progress / Todo / Backlog, Decline, Duplicate, Snooze). An older hub refuses
   *  the kind: the app keeps those entries in its window only. */
  'slay-mode-history-triage',
  /** Chat messages take files of any type (attachment kind `file`: the agent gets a path)
   *  and `artifacts.uploadChatChunk` uploads the big ones in parts. An older hub refuses
   *  the kind: the app attaches only images, PDFs and text there. */
  'chat-any-file'
] as const
export type HubFeature = (typeof HUB_FEATURES)[number]

/** Query parameter a client names its API version with, on its socket's url. */
export const CLIENT_API_QUERY = 'clientApi'

/** `data.appCode` of the refusal a hub sends a client below {@link MIN_CLIENT_API}. */
export const CLIENT_TOO_OLD = 'CLIENT_TOO_OLD'

/** The one procedure every hub answers whatever the versions: it is how they find out. */
export const VERSION_EXEMPT_PATH = 'hub.describe'

/** `url` with this client's API version added as {@link CLIENT_API_QUERY}. */
export function withClientApi(url: string, version: number = HUB_API_VERSION): string {
  const hashAt = url.indexOf('#')
  const base = hashAt === -1 ? url : url.slice(0, hashAt)
  const hash = hashAt === -1 ? '' : url.slice(hashAt)
  if (new RegExp(`[?&]${CLIENT_API_QUERY}=`).test(base)) return url
  return `${base}${base.includes('?') ? '&' : '?'}${CLIENT_API_QUERY}=${version}${hash}`
}

function parseVersion(raw: string | null | undefined): number | null {
  if (raw == null || !/^\d{1,6}$/.test(raw)) return null
  return Number(raw)
}

/**
 * The API version a request url names ({@link CLIENT_API_QUERY}). None (a client older
 * than the contract) = 0; a malformed value is treated the same, never as "current".
 */
export function parseClientApi(url: string | undefined): number {
  const q = url?.indexOf('?') ?? -1
  if (!url || q === -1) return 0
  return parseVersion(new URLSearchParams(url.slice(q + 1)).get(CLIENT_API_QUERY)) ?? 0
}

/** What `hub.describe` says about the API, as a client reads it. */
export type HubApiInfo = {
  /** The hub's API version; 0 for a hub older than the contract. */
  version: number
  /** The oldest client API it serves; 0 when it does not say. */
  minClient: number
  /** The hub's release (`0.43.0`), when it says. */
  release: string | null
  features: readonly string[]
}

/** Read {@link HubApiInfo} from any `hub.describe` answer, old or new. */
export function hubApiInfoOf(describe: unknown): HubApiInfo {
  const d = (describe && typeof describe === 'object' ? describe : {}) as {
    version?: unknown
    api?: { version?: unknown; minClient?: unknown }
    features?: unknown
  }
  const int = (v: unknown): number =>
    typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0
  return {
    version: int(d.api?.version),
    minClient: int(d.api?.minClient),
    release: typeof d.version === 'string' ? d.version : null,
    features: Array.isArray(d.features)
      ? d.features.filter((f): f is string => typeof f === 'string')
      : []
  }
}

/** Why a client and a hub cannot work together; null when they can. */
export type ApiIncompatibility =
  | { side: 'hub'; hubApi: number; minHubApi: number; release: string | null }
  | { side: 'app'; clientApi: number; minClientApi: number; release: string | null }

/**
 * Can a client at `clientApi` that needs hubs ≥ `minHubApi` work with this hub?
 * The app is checked first: a hub refusing the app makes the hub's own age moot.
 */
export function apiIncompatibility(
  hub: HubApiInfo,
  client: { clientApi: number; minHubApi: number } = {
    clientApi: HUB_API_VERSION,
    minHubApi: MIN_HUB_API
  }
): ApiIncompatibility | null {
  if (client.clientApi < hub.minClient)
    return {
      side: 'app',
      clientApi: client.clientApi,
      minClientApi: hub.minClient,
      release: hub.release
    }
  if (hub.version < client.minHubApi)
    return { side: 'hub', hubApi: hub.version, minHubApi: client.minHubApi, release: hub.release }
  return null
}
