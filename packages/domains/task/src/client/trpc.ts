import { typedTrpc } from '@slayzone/transport/client'
// Type-only: erased from the client bundle. The routers' runtime stays server-side.
import type { AgentPromptsMounts } from '@slayzone/agent-turns/server'
import type { ComputersMounts } from '@slayzone/computers/server'
import type { WorkspaceMounts } from '@slayzone/file-editor/server'
import type { HistoryMounts } from '@slayzone/history/server'
import type {
  AppMetaMounts,
  AppShellMounts,
  AppTaskWindowsMounts,
  AppWindowMounts,
  MenuMounts
} from '@slayzone/host-capabilities/server'
import type { NotifyMounts } from '@slayzone/notify/server'
import type { ProcessesMounts } from '@slayzone/processes/server'
import type { ProjectsMounts } from '@slayzone/projects/server'
import type { RestMounts } from '@slayzone/rest/server'
import type { SettingsMounts } from '@slayzone/settings-core/server'
import type { TagsMounts } from '@slayzone/tags/server'
import type { ChatMounts, PtyMounts } from '@slayzone/terminal/server'
import type { TaskMounts } from '../server/router-mounts'
import type { ReportsMounts } from '../server/reports-router'
import type { FindingsMounts } from '../server/findings-router'
import type { AgentMessageMounts } from '../server/agent-message-router'
import type { ControlsMounts } from '../server/controls-router'
import type { TimelineMounts } from '../server/timeline-router'

/**
 * Every router task's UI calls: its own `task`, `agentSessions` and `template`, plus
 * `tags`, `history`, `rest`, `workspace`, `projects`, `settings`, `computers`, `processes`,
 * `pty`, `chat` (the chat tab's Sessions picker), `menu`, `notify` and
 * `app.{meta,screenshot,shell,taskWindows,window}`.
 */
type TaskClientMounts = TaskMounts &
  ReportsMounts &
  FindingsMounts &
  AgentMessageMounts &
  ControlsMounts &
  TimelineMounts &
  AgentPromptsMounts &
  TagsMounts &
  HistoryMounts &
  RestMounts &
  WorkspaceMounts &
  ProjectsMounts &
  SettingsMounts &
  ComputersMounts &
  ProcessesMounts &
  PtyMounts &
  ChatMounts &
  MenuMounts &
  NotifyMounts &
  AppMetaMounts &
  AppShellMounts &
  AppTaskWindowsMounts &
  AppWindowMounts

/**
 * This domain's typed view of the shared tRPC client (one runtime, one socket per hub),
 * typed against only the routers task calls. Domain client code imports these, never
 * the whole-app view of `@slayzone/transport/client`.
 */
export const {
  useTRPC,
  useTRPCClient,
  getTrpcClient,
  getHubClient,
  getClientForTask,
  useClientForProject,
  useClientForTask
} = typedTrpc<TaskClientMounts>()

/** A vanilla client typed against this domain's view. */
export type TaskTrpcClient = ReturnType<typeof getTrpcClient>
