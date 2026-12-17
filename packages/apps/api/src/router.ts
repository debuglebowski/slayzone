import {
  router,
  type AssertSlice,
  type IsMountedSlice,
  type RouterMounts
} from '@slayzone/trpc-server'
// The composition root: register the per-procedure tables with the gate chain, and wire
// the host seams of domain-owned routers, before any router is served.
import './procedure-policy'
import './settings-host-wiring'
import './domain-router-deps'
import { telemetryRouter, type TelemetryMounts } from '@slayzone/telemetry/server'
import {
  agentLifecycleRouter,
  chatRouter,
  ptyRouter,
  type AgentLifecycleMounts,
  type ChatMounts,
  type PtyMounts
} from '@slayzone/terminal/hub'
import { processesRouter, type ProcessesMounts } from '@slayzone/processes/server'
import { appLevelRouter } from './routers/app'
import {
  menuRouter,
  type MenuMounts,
  type AppAuthMounts,
  type AppClipboardMounts,
  type AppDialogMounts,
  type AppFilesMounts,
  type AppMetaMounts,
  type AppShellMounts,
  type AppShortcutsMounts,
  type AppTaskWindowsMounts,
  type AppWindowMounts
} from '@slayzone/host-capabilities/server'
import type { AppBackupMounts, AppExportImportMounts } from '@slayzone/settings/server'
import {
  usageAnalyticsRouter,
  type AppLeaderboardMounts,
  type UsageAnalyticsMounts
} from '@slayzone/usage-analytics/server'
import type { AppUsageMounts } from '@slayzone/terminal/hub'
import type { AppFeedbackMounts } from '@slayzone/feedback/server'
import type { AppBrowserRelayMounts } from '@slayzone/task-browser/server'
import type { AppFloatingAgentMounts } from '@slayzone/agent-panels/server'
import { aiConfigRouter, type AiConfigMounts } from '@slayzone/ai-config/server'
import {
  agentPromptsRouter,
  agentTurnsRouter,
  type AgentTurnsMounts
} from '@slayzone/agent-turns/server'
import { automationsRouter, type AutomationsMounts } from '@slayzone/automations/server'
import { diagnosticsRouter, type DiagnosticsMounts } from '@slayzone/diagnostics/server'
import { feedbackRouter, type FeedbackMounts } from '@slayzone/feedback/server'
import {
  fileEditorRouter,
  workspaceRouter,
  type FileEditorMounts,
  type WorkspaceMounts
} from '@slayzone/file-editor/hub'
import { historyRouter, type HistoryMounts } from '@slayzone/history/server'
import { hubRouter } from './routers/hub'
import { restRouter, type RestMounts } from '@slayzone/rest/server'
import { integrationsRouter, type IntegrationsMounts } from '@slayzone/integrations/server'
import { notifyRouter, type NotifyMounts } from '@slayzone/notify/server'
import {
  projectsRouter,
  projectGroupsRouter,
  sharingRouter,
  type ProjectGroupsMounts,
  type ProjectsMounts
} from '@slayzone/projects/server'
import { computersRouter, type ComputersMounts } from '@slayzone/computers/server'
import { settingsRouter, type SettingsMounts } from '@slayzone/settings-core/server'
import { openTabsRouter, type OpenTabsMounts } from '@slayzone/tabs-state/server'
import { pushRouter, type PushMounts } from '@slayzone/push/server'
import { slackRouter, type SlackMounts } from '@slayzone/slack/server'
import { tagsRouter, type TagsMounts } from '@slayzone/tags/server'
import {
  taskRouter,
  reportsRouter,
  findingsRouter,
  agentMessageRouter,
  controlsRouter,
  timelineRouter,
  taskMovesRouter,
  agentSessionsRouter,
  templateRouter,
  type AgentSessionsMounts,
  type ReportsMounts,
  type FindingsMounts,
  type AgentMessageMounts,
  type ControlsMounts,
  type TimelineMounts,
  type TemplateMounts,
  type TaskMounts,
  setTaskPageReads
} from '@slayzone/task/server'
import { artifactsRouter, type ArtifactsMounts } from '@slayzone/task-artifacts/server'
import { taskTerminalsRouter, type TaskTerminalsMounts } from '@slayzone/task-terminals/server'
import { testPanelRouter, type TestPanelMounts } from '@slayzone/test-panel/server'
import {
  worktreesRouter,
  reviewsRouter,
  type WorktreesMounts,
  type ReviewsMounts
} from '@slayzone/worktrees/hub'

export const appRouter = router({
  app: appLevelRouter,
  agentLifecycle: agentLifecycleRouter,
  aiConfig: aiConfigRouter,
  agentPrompts: agentPromptsRouter,
  agentSessions: agentSessionsRouter,
  agentTurns: agentTurnsRouter,
  automations: automationsRouter,
  artifacts: artifactsRouter,
  chat: chatRouter,
  diagnostics: diagnosticsRouter,
  feedback: feedbackRouter,
  fileEditor: fileEditorRouter,
  history: historyRouter,
  hub: hubRouter,
  integrations: integrationsRouter,
  menu: menuRouter,
  notify: notifyRouter,
  // The signed-in user's open task tabs of this hub's tasks, shared by their clients.
  openTabs: openTabsRouter,
  processes: processesRouter,
  projects: projectsRouter,
  projectGroups: projectGroupsRouter,
  pty: ptyRouter,
  // The signed-in user's phones for push notifications (plans/mobile-push-notifications.md).
  push: pushRouter,
  slack: slackRouter,
  // Slay Mode's breaks: the signed-in user's rest log and the rest state from it.
  rest: restRouter,
  computers: computersRouter,
  settings: settingsRouter,
  // Who else may reach a project, task or artifact (T-100, projects domain).
  sharing: sharingRouter,
  workspace: workspaceRouter,
  tags: tagsRouter,
  task: taskRouter,
  // Agent reports (`slay report`): notes, asks, todos, answers (docs/plans/spaces-and-views.md).
  reports: reportsRouter,
  // Task findings: what an agent did outside SlayZone, offered for linking.
  findings: findingsRouter,
  // A message typed to a task's agent without its page (Slay Mode's message window).
  agentMessage: agentMessageRouter,
  // Who controls which task (orchestrators, phase 4).
  controls: controlsRouter,
  // Agents over time: the Timeline view panel's lanes (state history, asks, reports).
  timeline: timelineRouter,
  // The review inbox: my PRs across GitHub (account-level, the default computer's gh).
  reviews: reviewsRouter,
  // Moving tasks to another hub: this hub's journal of its tasks' moves.
  taskMoves: taskMovesRouter,
  telemetry: telemetryRouter,
  template: templateRouter,
  taskTerminals: taskTerminalsRouter,
  testPanel: testPanelRouter,
  usageAnalytics: usageAnalyticsRouter,
  worktrees: worktreesRouter
})

export type AppRouter = typeof appRouter

// `task.openPage` reads each section through the procedure that owns it, with the
// caller's own context, so every gate (scope, role, owner, move lock) decides each
// section as if the client had called it (task-page.ts). A caller inside a procedure
// on purpose: re-running those gates is the point.
setTaskPageReads((ctx) => {
  const call = appRouter.createCaller(ctx)
  return {
    details: (input) => call.task.openDetails(input),
    tabs: (taskId) => call.taskTerminals.list({ taskId }),
    effective: (key, taskId) => call.settings.effective({ key, taskId }),
    attach: (sessionId) => call.pty.attach({ sessionId, afterSeq: -1 }),
    exists: (sessionId) => call.pty.exists({ sessionId }),
    state: (sessionId) => call.pty.getState({ sessionId }),
    chatAvailability: (tabId) => call.chat.availability({ tabId })
  }
})

// ---------------------------------------------------------------------------
// Domain router slices. A domain's client is typed against the routers it mounts
// (`typedTrpc<XMounts>()` in `@slayzone/transport/client`), not the whole
// AppRouter. That view shares the one runtime client, and tRPC calls are path-based,
// so it is sound exactly when the slice IS this router's slice at the same keys.
// One line per migrated domain: a wrong mount key, a renamed key here, or a slice
// type that drifted from what is mounted fails `pnpm typecheck`. A mount may be
// nested (`{ app: { meta: MetaRouter } }`): the router at `app.meta`, without the
// rest of `app` (see `IsMountedSlice` in `@slayzone/trpc-server`).
// ---------------------------------------------------------------------------

type IsAppSlice<TMounts extends RouterMounts> = IsMountedSlice<TMounts, AppRouter>
type AssertAppSlice<T extends true> = AssertSlice<T>

export type DomainRouterSlices = [
  // The `app.*` routers, each owned by its package (`./routers/app.ts`).
  AssertAppSlice<IsAppSlice<AppAuthMounts>>,
  AssertAppSlice<IsAppSlice<AppBackupMounts>>,
  AssertAppSlice<IsAppSlice<AppBrowserRelayMounts>>,
  AssertAppSlice<IsAppSlice<AppClipboardMounts>>,
  AssertAppSlice<IsAppSlice<AppDialogMounts>>,
  AssertAppSlice<IsAppSlice<AppExportImportMounts>>,
  AssertAppSlice<IsAppSlice<AppFeedbackMounts>>,
  AssertAppSlice<IsAppSlice<AppFilesMounts>>,
  AssertAppSlice<IsAppSlice<AppFloatingAgentMounts>>,
  AssertAppSlice<IsAppSlice<AppLeaderboardMounts>>,
  AssertAppSlice<IsAppSlice<AppMetaMounts>>,
  AssertAppSlice<IsAppSlice<AppShellMounts>>,
  AssertAppSlice<IsAppSlice<AppShortcutsMounts>>,
  AssertAppSlice<IsAppSlice<AppTaskWindowsMounts>>,
  AssertAppSlice<IsAppSlice<AppUsageMounts>>,
  AssertAppSlice<IsAppSlice<AppWindowMounts>>,
  // The domains:
  AssertAppSlice<IsAppSlice<AgentLifecycleMounts>>,
  AssertAppSlice<IsAppSlice<AiConfigMounts>>,
  AssertAppSlice<IsAppSlice<AgentSessionsMounts>>,
  AssertAppSlice<IsAppSlice<AgentTurnsMounts>>,
  AssertAppSlice<IsAppSlice<ArtifactsMounts>>,
  AssertAppSlice<IsAppSlice<AutomationsMounts>>,
  AssertAppSlice<IsAppSlice<ChatMounts>>,
  AssertAppSlice<IsAppSlice<ComputersMounts>>,
  AssertAppSlice<IsAppSlice<DiagnosticsMounts>>,
  AssertAppSlice<IsAppSlice<FeedbackMounts>>,
  AssertAppSlice<IsAppSlice<FileEditorMounts>>,
  AssertAppSlice<IsAppSlice<HistoryMounts>>,
  AssertAppSlice<IsAppSlice<RestMounts>>,
  AssertAppSlice<IsAppSlice<IntegrationsMounts>>,
  AssertAppSlice<IsAppSlice<MenuMounts>>,
  AssertAppSlice<IsAppSlice<NotifyMounts>>,
  AssertAppSlice<IsAppSlice<OpenTabsMounts>>,
  AssertAppSlice<IsAppSlice<ProcessesMounts>>,
  AssertAppSlice<IsAppSlice<ProjectGroupsMounts>>,
  AssertAppSlice<IsAppSlice<ProjectsMounts>>,
  AssertAppSlice<IsAppSlice<PtyMounts>>,
  AssertAppSlice<IsAppSlice<PushMounts>>,
  AssertAppSlice<IsAppSlice<SlackMounts>>,
  AssertAppSlice<IsAppSlice<ReportsMounts>>,
  AssertAppSlice<IsAppSlice<FindingsMounts>>,
  AssertAppSlice<IsAppSlice<AgentMessageMounts>>,
  AssertAppSlice<IsAppSlice<ControlsMounts>>,
  AssertAppSlice<IsAppSlice<TimelineMounts>>,
  AssertAppSlice<IsAppSlice<SettingsMounts>>,
  AssertAppSlice<IsAppSlice<TagsMounts>>,
  AssertAppSlice<IsAppSlice<TaskMounts>>,
  AssertAppSlice<IsAppSlice<TaskTerminalsMounts>>,
  AssertAppSlice<IsAppSlice<TelemetryMounts>>,
  AssertAppSlice<IsAppSlice<TemplateMounts>>,
  AssertAppSlice<IsAppSlice<TestPanelMounts>>,
  AssertAppSlice<IsAppSlice<UsageAnalyticsMounts>>,
  AssertAppSlice<IsAppSlice<WorkspaceMounts>>,
  AssertAppSlice<IsAppSlice<WorktreesMounts>>,
  AssertAppSlice<IsAppSlice<ReviewsMounts>>
]
