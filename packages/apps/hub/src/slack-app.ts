import { canAccess, sendToTaskAgent, type RestApiDeps } from '@slayzone/api'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import { findHubUser, type HubAuth } from '@slayzone/hub-auth/server'
import { deleteCredential, findCredential, storeCredential } from '@slayzone/integrations/server'
import type { SlayzoneDb } from '@slayzone/platform'
import { hubIntegrationsEnabled } from '@slayzone/platform/hub-switch-refusal'
import { runWithSecurityContext } from '@slayzone/platform/security-log'
import { readEffectiveSettingValue } from '@slayzone/settings-core/server'
import { createSlackService, slackRunChatMode, type SlackService } from '@slayzone/slack/server'
import { createTaskOp, resolveDefaultAgentId } from '@slayzone/task/server'
import type { ProviderConfig, TasksChange } from '@slayzone/task-contracts'
import {
  chatAgentIdForTerminal,
  defaultChatModeSettingKey,
  isChatSupported,
  resolveDefaultChatMode
} from '@slayzone/terminal-contracts'
import type { EventEmitter } from 'node:events'

/**
 * The hub's Slack app (`@slayzone/slack`), given what it needs from this hub: its
 * accounts (a Slack user is the hub account with the same email), the access check
 * the app uses, task creation and agent start as that account, and the Needs-you
 * watch.
 *
 * It runs only on a hub with sign-in: without it there are no accounts to match, and
 * every access check passes, so anyone in the Slack workspace would act as the owner.
 * `SLAYZONE_HUB_ENABLE_INTEGRATIONS=0` turns it off too (its tokens are integration
 * credentials).
 *
 * @module hub/slack-app
 */
export function createHubSlackApp(deps: {
  db: SlayzoneDb
  requireLogin: boolean
  getAuth: () => HubAuth | null
  restDeps: RestApiDeps
  taskBus: EventEmitter
  notifyTasksChanged: (change?: TasksChange) => void
  isInNeedsYou: (taskId: string) => boolean
}): SlackService {
  const { db } = deps
  const asUser = <T>(userId: string, fn: () => Promise<T>): Promise<T> =>
    runWithSecurityContext({ actor: userId, ip: null, route: 'slack' }, fn)

  /**
   * A run's chat starts in the mode `slackRunChatMode` allows (never bypass): written
   * as the chat's starting value, which its computer takes when it first starts it.
   * The task is new and not opened, so no computer holds its chat yet and no warm
   * agent was booted for it (`openAfterCreate` unset).
   */
  async function setRunChatMode(
    task: { id: string; project_id: string; provider_config: ProviderConfig },
    agentId: string
  ): Promise<void> {
    const entry = task.provider_config[agentId] ?? {}
    const start =
      typeof entry.chatMode === 'string'
        ? entry.chatMode
        : resolveDefaultChatMode(
            agentId,
            await readEffectiveSettingValue(db, defaultChatModeSettingKey(agentId), task.project_id)
          )
    const config = {
      ...task.provider_config,
      [agentId]: { ...entry, chatMode: slackRunChatMode(agentId, start) }
    }
    await db.run('UPDATE tasks SET provider_config = ? WHERE id = ?', [
      JSON.stringify(config),
      task.id
    ])
  }

  return createSlackService({
    db,
    unavailableReason() {
      if (!deps.requireLogin || !deps.getAuth()) {
        return 'The Slack app needs a hub with sign-in. On a hub without it, anyone in the Slack workspace could act as its owner.'
      }
      if (!hubIntegrationsEnabled()) {
        return 'Integrations are turned off on this hub (SLAYZONE_HUB_ENABLE_INTEGRATIONS=0).'
      }
      return null
    },
    async findUser(email) {
      const auth = deps.getAuth()
      if (!auth) return null
      const user = await findHubUser(auth, email)
      if (!user || user.disabledAt !== null) return null
      return { id: user.id, name: user.name || user.email, email: user.email }
    },
    mayUseProject(userId, projectId, need) {
      return canAccess(
        db,
        { authRequired: true, principal: { userId } },
        need === 'run'
          ? { kind: 'projectRunner', id: projectId }
          : { kind: 'project', id: projectId },
        need === 'manage' ? 'manage' : 'edit'
      )
    },
    async createTask(userId, input) {
      const task = await asUser(userId, () =>
        createTaskOp(
          db,
          {
            projectId: input.projectId,
            title: input.title,
            description: input.description,
            assigneeUserId: userId,
            isTemporary: input.temporary,
            agentId: input.agentId,
            // A capture is triaged like anything else that arrives from outside: the
            // project's triage column. A run is the sender's own work in progress.
            intake: input.temporary ? 'board' : 'triage'
          },
          { ipcMain: deps.taskBus, onMutation: deps.notifyTasksChanged },
          { userId }
        )
      )
      if (!task) throw new Error('The task could not be created.')
      if (input.temporary && input.agentId) await setRunChatMode(task, input.agentId)
      return { id: task.id, title: task.title }
    },
    async runAgentId(projectId) {
      // A random default picks here, once: the run's task is created with this agent.
      const configured = await resolveDefaultAgentId(db, projectId)
      if (isChatSupported(configured)) return configured
      return chatAgentIdForTerminal(configured) ?? 'claude-chat'
    },
    async startAgent(userId, taskId, prompt) {
      await asUser(userId, () =>
        sendToTaskAgent(deps.restDeps, taskId, prompt, { startIfCold: true })
      )
    },
    async latestReply(taskId) {
      const row = await db.get<{ text: string | null }>(
        `SELECT text FROM task_reports WHERE task_id = ? AND type = 'reply'
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
        [taskId]
      )
      return row?.text?.trim() || null
    },
    isInNeedsYou: deps.isInNeedsYou,
    taskLink: (taskId) => `slayzone://task/${taskId}`,
    credentials: {
      find: (ref) => findCredential(db, ref),
      store: (ref, secret) => storeCredential(db, ref, secret),
      remove: (ref) => deleteCredential(db, ref)
    },
    record(level, message, payload) {
      recordDiagnosticEvent({ level, source: 'server', event: 'slack', message, payload })
    }
  })
}
