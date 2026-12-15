import { registerTransferRoutes } from './transfers'
import { registerFederationRoutes } from './federation'
import type { Express } from 'express'
import type { RestApiDeps } from './types'
import { withAdminGate } from './admin-routes'
import { withOwnerGate } from './owner-routes'
import { registerNotifyRoute } from './notify'
import { registerUsageRoute } from './usage'
import { registerAgentHookRoute } from './agent-hook'
// Re-exported so the hub composition root can feed a computer-RELAYED agent-hook
// envelope (arriving over the ws `event` channel) through the SAME authority as
// the loopback HTTP route.
export { processAgentHook, evictAgentTree, resetAgentHookStateForTest } from './agent-hook'
export { sendToTaskAgent, taskAgentTarget, type TaskAgentTarget } from './agent'
import { registerAuthDeepLinkRoute } from './auth-deep-link'
import { registerProcessesListRoute } from './processes/list'
import { registerProcessesLogsRoute } from './processes/logs'
import { registerProcessesDeleteRoute } from './processes/delete'
import { registerProcessesFollowRoute } from './processes/follow'
import { registerProcessesLifecycleRoutes } from './processes/lifecycle'
import { registerOpenTaskRoute } from './tasks/open'
import { registerCloseTaskRoute } from './tasks/close'
import { registerArchiveTaskRoute } from './tasks/archive'
import { registerArchiveManyTaskRoute } from './tasks/archive-many'
import { registerCreateTaskRoute } from './tasks/create'
import { registerDeleteTaskRoute } from './tasks/delete'
import { registerUnarchiveTaskRoute } from './tasks/unarchive'
import { registerUpdateTaskRoute } from './tasks/update'
import { registerDoneTaskRoute } from './tasks/done'
import { registerTriageTaskRoute } from './tasks/triage'
import { registerSnoozeTaskRoutes } from './tasks/snooze'
import { registerListTasksRoute } from './tasks/list'
import { registerSearchTasksRoute } from './tasks/search'
import { registerGetTaskRoute } from './tasks/get'
import { registerTaskPathsRoute } from './tasks/paths'
import { registerTaskSubtasksRoutes } from './tasks/subtasks'
import { registerTaskBlockersRoutes } from './tasks/blockers'
import { registerTaskBlockingRoute } from './tasks/blocking'
import { registerTaskBlockedRoutes } from './tasks/blocked'
import { registerTaskReportRoutes } from './tasks/reports'
import { registerTaskFindingRoutes } from './tasks/findings'
import { registerTaskControlRoutes } from './tasks/controls'
import { registerTaskWorktreeRoute } from './tasks/worktree'
import { registerTaskTagsRoutes } from './tasks/tags'
import { registerTaskResetConversationRoute } from './tasks/reset-conversation'
import { registerTaskProgressRoute } from './tasks/progress'
import { registerTaskLayoutRoutes } from './tasks/layout'
import { registerTagsCrudRoutes } from './tags/crud'
import { registerProjectsListRoute } from './projects/list'
import { registerProjectsResolveByPathRoute } from './projects/resolve-by-path'
import { registerProjectsCrudRoutes } from './projects/crud'
import { registerProjectSkillsRoute } from './projects/skills'
import { registerDefaultAgentRoutes } from './settings/default-agent'
import { registerTemplatesCrudRoutes } from './templates/crud'
import { registerPanelsCrudRoutes } from './panels/crud'
import { registerAutomationsCrudRoutes } from './automations/crud'
import { registerArtifactsListRoute } from './artifacts/list'
import { registerArtifactsContentRoutes } from './artifacts/content'
import { registerFilesRawRoute } from './files/raw'
import { registerArtifactsCrudRoutes } from './artifacts/crud'
import { registerArtifactLinkRoutes } from './artifacts/links'
import { registerArtifactsSearchRoute } from './artifacts/search'
import { registerArtifactsVersionsRoutes } from './artifacts/versions'
import { registerOpenArtifactRoute } from './artifacts/open'
import { registerViewRoutes } from './views/artifacts'
import { registerAutomationsRunRoute } from './automations/run'
import { registerPtyListRoute } from './pty/list'
import { registerPtyBufferRoute } from './pty/buffer'
import { registerPtyFollowRoute } from './pty/follow'
import { registerPtyWaitRoute } from './pty/wait'
import { registerPtyWriteRoute } from './pty/write'
import { registerPtySubmitRoute } from './pty/submit'
import { registerPtyKillRoute } from './pty/kill'
import { registerPtyUnattachedRoutes } from './pty/unattached'
import { registerPtyRespawnRoute } from './pty/respawn'
import { registerPtyStartRoute } from './pty/start'
import { registerChatRoutes } from './chat'
import { registerAgentRoutes } from './agent'
import { registerAgentsListRoute } from './agent/list'
import { registerRecentReportsRoute } from './tasks/reports-recent'
import { registerBrowserUrlRoute } from './browser/url'
import { registerBrowserNavigateRoute } from './browser/navigate'
import { registerBrowserClickRoute } from './browser/click'
import { registerBrowserTypeRoute } from './browser/type'
import { registerBrowserEvalRoute } from './browser/eval'
import { registerBrowserContentRoute } from './browser/content'
import { registerBrowserScreenshotRoute } from './browser/screenshot'
import { registerBrowserTabsRoute } from './browser/tabs'
import { registerBrowserNewTabRoute } from './browser/new-tab'
import { registerTabsCreateRoute } from './tabs/create'
import { registerTabsSplitRoute } from './tabs/split'
import { registerTabsRenameRoute } from './tabs/rename'
import { registerComputersJoinTokenRoute } from './computers/join-token'
import { registerComputersListRoute } from './computers/list'
import { registerComputersDirectAddressesRoute } from './computers/direct-addresses'
import { registerHubUsersRoutes } from './hub/users'
import { registerHubComputersRoute } from './hub/computers'
import { registerHubContentErasureRoutes } from './hub/content-erasure'
import { registerWebLoginRoute } from './hub/web-login'

import { withMoveLockGate } from '../move-lock-gates'

export type { RestApiDeps } from './types'

export function registerRestApi(rawApp: Express, deps: RestApiDeps): void {
  // Every route below gets the account-role guard for its own `METHOD path` (T-15),
  // then the owner guard (T-18): a `user` route touches only the caller's content.
  // Then the move lock: a write to a task moving to another hub is refused (409).
  const app = withMoveLockGate(withOwnerGate(withAdminGate(rawApp), deps.db), deps.db)

  registerTransferRoutes(app, deps)

  // `slay` across the desktop app's hubs: list them, forward task data to one.
  registerFederationRoutes(app)
  registerUsageRoute(app, deps)

  // Notify
  registerNotifyRoute(app, deps)

  // Agent lifecycle hooks
  registerAgentHookRoute(app, deps)

  // OAuth deep-link (HTTP entry — Linux `.desktop` handler; mac uses the socket)
  registerAuthDeepLinkRoute(app, deps)

  // Processes
  registerProcessesListRoute(app, deps)
  registerProcessesLogsRoute(app, deps)
  registerProcessesDeleteRoute(app, deps)
  registerProcessesFollowRoute(app, deps)
  registerProcessesLifecycleRoutes(app, deps)

  // Tasks
  registerOpenTaskRoute(app, deps)
  registerCloseTaskRoute(app, deps)
  registerCreateTaskRoute(app, deps)
  registerUpdateTaskRoute(app, deps)
  registerDeleteTaskRoute(app, deps)
  registerArchiveTaskRoute(app, deps)
  registerArchiveManyTaskRoute(app, deps)
  registerUnarchiveTaskRoute(app, deps)
  // `slay tasks done [--close]`. Separate from PATCH's status ALIAS resolution:
  // done is an intent the hub answers from the project's column CATEGORIES, not a
  // status name the caller supplies (see tasks/done.ts).
  registerDoneTaskRoute(app, deps)
  registerTriageTaskRoute(app, deps)
  registerSnoozeTaskRoutes(app, deps)

  // Tasks — CLI-parity read/CRUD surface (hub/computer split wave 1; dark until
  // the slay CLI cuts over from direct sqlite reads). ORDER MATTERS: the fixed
  // /api/tasks/search path must register before the /api/tasks/:id matcher.
  registerListTasksRoute(app, deps)
  registerSearchTasksRoute(app, deps)
  registerGetTaskRoute(app, deps)
  registerTaskPathsRoute(app, deps)
  registerTaskSubtasksRoutes(app, deps)
  registerTaskBlockersRoutes(app, deps)
  registerTaskBlockingRoute(app, deps)
  registerTaskBlockedRoutes(app, deps)
  registerTaskReportRoutes(app, deps)
  registerTaskFindingRoutes(app, deps)
  registerTaskControlRoutes(app, deps)
  registerTaskTagsRoutes(app, deps)
  registerTaskResetConversationRoute(app, deps)
  registerTaskProgressRoute(app, deps)
  // `slay tasks worktree`: create + link a worktree, same flow as auto-creation
  registerTaskWorktreeRoute(app, deps)
  // `slay panels layout …`: the task's panel layout (docs/plans/panel-model.md step 13)
  registerTaskLayoutRoutes(app, deps)

  // Tags
  registerTagsCrudRoutes(app, deps)

  // Projects
  registerProjectsListRoute(app, deps)
  registerProjectsResolveByPathRoute(app, deps)
  registerProjectsCrudRoutes(app, deps)
  // `slay init` / `slay init skills` — the hub-state half (skill rows + the
  // installedVersion content-hash comparison). The CLI keeps only its local
  // file writing.
  registerProjectSkillsRoute(app, deps)
  registerDefaultAgentRoutes(app, deps)

  // Templates
  registerTemplatesCrudRoutes(app, deps)

  // Panels
  registerPanelsCrudRoutes(app, deps)

  // Artifacts. ORDER MATTERS: the fixed /api/artifacts/search path must register
  // before the /api/artifacts/:id matcher in crud.ts, or `search` reads as an
  // artifact id prefix.
  registerOpenArtifactRoute(app, deps)
  registerArtifactsListRoute(app, deps)
  registerArtifactsSearchRoute(app, deps)
  registerArtifactsContentRoutes(app, deps)
  registerArtifactsVersionsRoutes(app, deps)
  registerArtifactsCrudRoutes(app, deps)
  registerArtifactLinkRoutes(app, deps)
  // Views (`slay views`): the caller's views and their artifacts.
  registerViewRoutes(app, deps)

  // Workspace files: raw bytes from the computer that owns the workspace (previews
  // the desktop's slz-file:// handler cannot read from its own disk).
  registerFilesRawRoute(app, deps)

  // Automations
  registerAutomationsRunRoute(app, deps)
  registerAutomationsCrudRoutes(app, deps)

  // PTY
  registerPtyListRoute(app, deps)
  registerPtyBufferRoute(app, deps)
  registerPtyFollowRoute(app, deps)
  registerPtyWaitRoute(app, deps)
  registerPtyWriteRoute(app, deps)
  registerPtySubmitRoute(app, deps)
  registerPtyKillRoute(app, deps)
  registerPtyUnattachedRoutes(app, deps)
  registerPtyRespawnRoute(app, deps)
  registerPtyStartRoute(app, deps)

  // Chat agents (`slay chat`)
  registerChatRoutes(app, deps)
  // A task's main agent, chat or terminal (`slay agent`)
  registerAgentRoutes(app, deps)
  // Every task's running main agent, and the newest reports across tasks (the Claude
  // app's agents_list / inbox / activity).
  registerAgentsListRoute(app, deps)
  registerRecentReportsRoute(app, deps)

  // Terminal tabs
  registerTabsCreateRoute(app, deps)
  registerTabsSplitRoute(app, deps)
  registerTabsRenameRoute(app, deps)

  // Computers (hub/computer split): loopback join-token mint for the MAIN process's
  // boot-time local-computer auto-enroll. 503 only if the computer init failed.
  registerComputersJoinTokenRoute(app, deps)
  registerComputersListRoute(app, deps)
  registerComputersDirectAddressesRoute(app, deps)

  // Hub accounts: loopback-only operator user management (`slay hub users`). The
  // only way to create an account now that public signup is closed. 503 where
  // hub-auth is absent (the Electron host) or its init failed.
  registerHubUsersRoutes(app, deps)
  // Erasing a disabled account's content (`slay hub users erase-content …`). Its own
  // path, behind the ordinary bearer gate: never reachable by a break-glass session.
  registerHubContentErasureRoutes(app, deps)
  // Revoke / unrevoke a computer (`slay hub computers`, a break-glass session). Admin only.
  registerHubComputersRoute(app, deps)

  // Scoped browser login. Gate-exempt (rest-auth.ts's AUTH_BOOTSTRAP_PATHS) —
  // a token-less browser must reach this to obtain one, same reasoning as
  // better-auth's own sign-in/get-session/sign-out. 503 where hub-auth is
  // absent or its init failed.
  registerWebLoginRoute(app, deps)

  // Browser
  registerBrowserUrlRoute(app, deps)
  registerBrowserNavigateRoute(app, deps)
  registerBrowserClickRoute(app, deps)
  registerBrowserTypeRoute(app, deps)
  registerBrowserEvalRoute(app, deps)
  registerBrowserContentRoute(app, deps)
  registerBrowserScreenshotRoute(app, deps)
  registerBrowserTabsRoute(app, deps)
  registerBrowserNewTabRoute(app, deps)
}
