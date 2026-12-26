import { defaultChatTransport, type ChatTransport } from './chat-transport-manager'
import type { IpcMainLike } from '../pty-host'
import type { SlayzoneDb } from '@slayzone/platform'
import type {
  ChatBlobChunk,
  ChatCreateOpts,
  ChatHistoryDisplay,
  ChatHistoryPageBudget,
  ChatReplayPage
} from '@slayzone/terminal-contracts'
import { assertHubLocalExecEnabled } from '@slayzone/platform/hub-switch-refusal'
import { getPtyHostBridge } from '../pty-host'
import {
  hydrateSession,
  killAll,
  shutdownAll,
  type TransportDeps,
  type ChatSessionInfo,
  type ChatTimelineOpenResult,
  type ShutdownOptions,
  type TransportShutdownResult
} from './chat-transport-manager'
import { resolveAgentFolder } from './spawn-target'
import type { ChatDataOps } from './chat-data-ops'
import { releaseConversation as defaultConversationRelease } from './live-conversations'
import { admitAttachments } from './chat-attachment-guard'
import {
  registerChatQueueHandlers,
  createChatQueueOps,
  notifyChatQueueChanged as defaultNotifyChatQueueChanged
} from './chat-queue-handlers'
import { notifyGlobalStateListeners } from './pty-manager'
import { parseShellArgs } from '../adapters/flag-parser'
import { getEnrichedPathAsync } from '../shell-env'
import { supportsChatMode } from '../agents/registry'
import { getAutoModeEligibility, type AutoModeEligibility } from '../auto-mode-eligibility'
import { resolveAccountDefaultModel } from '../account-default-model'
import { listSkills } from '../skills'
import { listCommands } from '../commands'
import { listAgents } from '../agents-registry'
import { listProjectFiles } from '../files-scan'
import type { UsageMap } from '../autocomplete-usage-store'
import type {
  SkillInfo,
  CommandInfo,
  AgentInfo,
  FileMatch,
  ChatTurnStatus
} from '@slayzone/terminal-contracts'
import type {
  AgentEvent,
  ChatPinnedMessage,
  ChatPinnedMessageInput,
  OutgoingUserMessage,
  PermissionDecision,
  SideAnswer,
  SideQuestionExchange
} from '@slayzone/terminal-contracts'
import {
  chatModeToFlags as chatModeToFlagsShared,
  chatModeToCliPermissionMode,
  claudeRefusesBypass,
  type ChatMode as ChatModeShared
} from '@slayzone/terminal-contracts'
import {
  chatBaseMode,
  chatModelToFlags,
  chatOwnsSpawnFlags,
  stripChatOwnedFlags
} from '@slayzone/terminal-contracts'
import {
  isCliListedMode,
  isValidModelForMode,
  modelsForMode,
  type ChatModelInfo
} from '@slayzone/terminal-contracts'
import {
  defaultChatEffortSettingKey,
  defaultChatModelSettingKey,
  isValidChatModeForMode,
  rawPermissionModeForMode
} from '@slayzone/terminal-contracts'
import {
  CODEX_EFFORT_ORDER,
  chatEffortToFlags,
  isChatEffort,
  nearestOfferedEffort,
  type ChatEffort
} from '@slayzone/terminal-contracts'
import {
  isChatCollaborationMode,
  modeSupportsCollaboration,
  type ChatCollaborationMode
} from '@slayzone/terminal-contracts'
import {
  chatCapabilitiesForMode,
  modeSupportsFastMode,
  terminalAgentIdForChat
} from '@slayzone/terminal-contracts'
import type { AgentEvent as ChatAgentEvent } from '@slayzone/terminal-contracts'
import { claudeSessionHistory } from '../agents/claude-session-import'
import { randomUUID } from 'node:crypto'
import type {
  RewindFilesPreview,
  RewindResult,
  RewindScope,
  StopResult
} from '@slayzone/terminal-contracts'
import {
  cliCommandDetailsFromList,
  cliCommandListFromTurnInit,
  sameCliCommandDetails,
  sameCliCommandList,
  type CliCommandDetails,
  type CliCommandList,
  type ChatDraft,
  type ChatScrollAnchor,
  type ChatTabState,
  type ChatTabStateScope
} from '@slayzone/terminal-contracts'

/** Who a persisted chat event belongs to (null when the tab has no live session). */
export interface ChatEventContext {
  taskId: string
  mode: string
  /** CLI conversation id of the session. */
  conversationId: string | null
}

export interface ChatHandlerOpts {
  /** Optional secondary subscriber to every persisted chat event. Used by the
   * agent-turns domain (turn boundaries; prompts live on the computer). */
  onChatEvent?: (tabId: string, event: AgentEvent, ctx: ChatEventContext | null) => void
  /** Data seam (hub/computer split). The composition root passes the local-DB
   * impl (`createDbChatDataOps(db, taskStore)`), which runs the same SQL the
   * handlers always ran. */
  dataOps: ChatDataOps
  transport?: ChatTransport
  onStateChange?: TransportDeps['onStateChange']
  conversations?: import('./live-conversations').ConversationRegistry
  sessionReader?: ClaudeSessionReader
  notifyQueueChanged?: (tabId: string) => void
}

/** What started an agent: a user action (default) or a workspace restore. */
export type ChatStartReason = 'user' | 'restore'

/**
 * Permission/operating mode for chat sessions. Live mode flips ride a
 * `control_request {subtype:'set_permission_mode', mode}` over stdin so the
 * subprocess (and warm conversation state) survives — see `chat:setMode`.
 * Claude spawns allow bypass (`chatModeToFlags`), so `bypass` flips live too —
 * except as root outside a declared sandbox, where the CLI would refuse to start
 * with that allow flag. A process the CLI refuses the switch for
 * (`bypass_not_launched`) falls back to a kill+respawn, as does any
 * control_request that can't apply.
 *
 * Inbound `tool_result` blocks (e.g. AskUserQuestion answer) ride the same
 * stdin channel — `chat:sendToolResult`.
 *
 * `auto` requires Max/Team/Enterprise + a one-time opt-in. Capability is
 * detected via `chat:getAutoEligibility` (reads ~/.claude.json + settings.json);
 * the UI hides the option when ineligible and disables it when not opted in.
 */
export type ChatMode = ChatModeShared

export const DEFAULT_CHAT_MODE_NEW_TASK: ChatMode = 'auto-accept'

/**
 * Spawn flags for a chat mode, for an agent THIS process spawns: the chat
 * runtime builds the flags on the computer that runs the agent (its procs are
 * in-process there), and the child's base env is this process's sanitized env,
 * which keeps `IS_SANDBOX`. So this process's uid and env are the ones the
 * CLI's root guard will read.
 */
export function chatModeToFlags(mode: string): string[] {
  const allowBypass = !claudeRefusesBypass({
    uid: process.getuid?.() ?? null,
    env: { IS_SANDBOX: process.env.IS_SANDBOX }
  })
  return chatModeToFlagsShared(mode, { allowBypass })
}

/**
 * Downgrade `auto` to `auto-accept` when the user is no longer eligible / opted
 * in. Covers a real edge case: a task saved with `chatMode: 'auto'` survives a
 * plan downgrade or opt-in revocation. Without the downgrade, `chatModeToFlags`
 * would still emit `--permission-mode auto`, which `claude-code` rejects → the
 * child crashes immediately on every chat spawn for that task. All other modes
 * pass through untouched.
 */
async function resolveSafeChatMode(mode: string, stored: string): Promise<string> {
  if (chatBaseMode(mode) !== 'claude-chat' || stored !== 'auto') return stored
  const cap = await getAutoModeEligibility()
  return cap.optedIn ? 'auto' : 'auto-accept'
}

// ProviderConfigEntry + the provider-config read/write helpers moved to
// ./chat-data-ops (hub/computer data seam). chat-handlers routes all data
// access through the injected `ChatDataOps` — see `ChatHandlerOpts.dataOps`.

// (writeChatConversationId removed — replaced by recordConversation w/
//  legacyJsonField:'chatConversationId' in task-conversations.ts. The dual-write
//  to provider_config.{mode}.chatConversationId still happens, but provenance
//  is checked first.)

/**
 * Check whether effective flags contain a non-interactive permission mode.
 * Chat mode has no prompt events; without this, tool calls fail silently.
 * Returns { ok, hasSkipPerms, hasPermissionMode }.
 */
export function inspectPermissionFlags(flags: string[]): {
  ok: boolean
  hasSkipPerms: boolean
  hasPermissionMode: boolean
  permissionModeValue: string | null
} {
  const hasSkipPerms = flags.includes('--allow-dangerously-skip-permissions')
  let hasPermissionMode = false
  let permissionModeValue: string | null = null
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] === '--permission-mode' && i + 1 < flags.length) {
      hasPermissionMode = true
      permissionModeValue = flags[i + 1]
      break
    }
  }
  // 'default' mode requires prompts — not safe for chat. Others auto-approve.
  const permissiveModes = ['acceptEdits', 'auto', 'bypassPermissions', 'dontAsk']
  const modeIsPermissive = permissionModeValue
    ? permissiveModes.includes(permissionModeValue)
    : false
  return {
    ok: hasSkipPerms || modeIsPermissive,
    hasSkipPerms,
    hasPermissionMode,
    permissionModeValue
  }
}

/**
 * Shared opts builder for `chat:hydrate` + `chat:reset` + `chat:start` + control
 * fast-paths.
 *
 * `fresh: true` forces a new session id (skips --resume) — used by reset to
 * guarantee a clean thread regardless of whatever was previously stored. PATH
 * enrichment + MCP env are identical across both paths, so factoring here
 * prevents drift.
 *
 * `chatModeOverride` short-circuits the DB lookup of provider_config.chatMode —
 * used by `chat:setMode` so the spawn flags reflect the user's intent before
 * the DB cache is updated. Lets us run the DB write *after* spawn succeeds
 * (transactional) without a race where the builder re-reads stale DB.
 */
async function buildHydrateOpts(
  data: ChatDataOps,
  opts: ChatCreateOpts,
  {
    fresh,
    chatModeOverride,
    chatModelOverride,
    chatEffortOverride,
    chatCollaborationOverride,
    chatFastModeOverride
  }: {
    fresh: boolean
    chatModeOverride?: string
    chatModelOverride?: string
    chatEffortOverride?: string | null
    chatCollaborationOverride?: ChatCollaborationMode | null
    chatFastModeOverride?: boolean
  }
): Promise<Parameters<typeof hydrateSession>[0]> {
  const thread = await data.threads?.get(opts.tabId)
  if (thread && (thread.taskId !== opts.taskId || thread.mode !== opts.mode))
    throw new Error('Thread does not belong to this task and provider')
  const providerCfg = await data.readProviderConfig(opts.taskId, opts.mode)
  const conversationId = thread
    ? thread.conversationId
    : fresh
      ? null
      : await data.getCurrentConversationId(opts.taskId, opts.mode, opts.tabId)

  // Flag-resolution priority for chat (non-Claude chat modes; Claude below):
  //   1. per-call override (`providerFlagsOverride`)
  //   2. per-task explicit flags (`providerCfg.flags`)
  //   3. chatMode (override > DB-cached > default)
  // agents default_flags is intentionally NOT consulted for chat — chat owns
  // its own permission UX through chatMode. Terminal still uses default_flags.
  let providerFlags: string[]
  let resolvedChatMode: string | null = null
  // Claude chat: the pills own permission mode, model and effort, so they
  // always decide the spawn; a task's own flags (or the main tab's per-call
  // override) are EXTRAS appended after them, minus the flags the pills set.
  // (Explicit flags used to win outright — the seeded
  // `--allow-dangerously-skip-permissions` then started every new task in the
  // CLI's `default` mode while the pill said Auto-accept.)
  const pillsOwnFlags = chatOwnsSpawnFlags(opts.mode)
  const isAntigravity = opts.mode === 'antigravity-chat'
  if (pillsOwnFlags) {
    resolvedChatMode = await resolveSafeChatMode(
      opts.mode,
      chatModeOverride ??
        providerCfg.chatMode ??
        (await data.getDefaultChatMode(opts.mode, opts.taskId))
    )
    providerFlags = chatModeToFlags(resolvedChatMode)
  } else if (isAntigravity) {
    resolvedChatMode =
      chatModeOverride ??
      providerCfg.chatMode ??
      (await data.getDefaultChatMode(opts.mode, opts.taskId))
    const extraFlags = opts.providerFlagsOverride ?? providerCfg.flags ?? ''
    providerFlags = [
      ...(resolvedChatMode === 'bypass' ? ['--dangerously-skip-permissions'] : []),
      ...parseShellArgs(extraFlags).filter((f) => f !== '--dangerously-skip-permissions')
    ]
  } else if (chatModeOverride) {
    // Explicit chatMode change (chat:setMode): override wins over both per-call
    // flag overrides and providerCfg.flags — the user explicitly asked for a
    // mode, and chatMode-derived flags must take effect for the spawn.
    resolvedChatMode = await resolveSafeChatMode(opts.mode, chatModeOverride)
    providerFlags = chatModeToFlags(resolvedChatMode)
  } else if (opts.providerFlagsOverride) {
    providerFlags = parseShellArgs(opts.providerFlagsOverride)
  } else if (providerCfg.flags) {
    providerFlags = parseShellArgs(providerCfg.flags)
  } else {
    const stored = providerCfg.chatMode ?? (await data.getDefaultChatMode(opts.mode, opts.taskId))
    resolvedChatMode = await resolveSafeChatMode(opts.mode, stored)
    providerFlags = chatModeToFlags(resolvedChatMode)
  }

  // Resolve the model: override > stored (validated against the mode's
  // catalog) > provider default. CLI-listed modes (codex-chat, antigravity-chat):
  // the models the CLI reported for the account, and no model at all by default;
  // claude-chat falls back to the account default from ~/.claude/settings.json.
  const cliListed = isCliListedMode(opts.mode)
  const storedChatModel = cliListed
    ? (await cliModelOffered(data, opts.taskId, opts.mode, providerCfg.chatModel))
      ? (providerCfg.chatModel as string)
      : null
    : isValidModelForMode(opts.mode, providerCfg.chatModel)
      ? providerCfg.chatModel
      : null
  const resolvedChatModel: string | null =
    chatModelOverride ??
    storedChatModel ??
    (await userDefaultModel(data, opts.taskId, opts.mode)) ??
    (cliListed ? null : await resolveAccountDefaultModel())
  const resolvedChatEffort: string | null =
    chatEffortOverride !== undefined
      ? chatEffortOverride
      : (providerCfg.chatEffort ?? (await userDefaultEffort(data, opts.taskId, opts.mode)))
  // Collaboration mode (Codex `plan`/`default`). Only codex-chat carries it;
  // for other providers it stays null and the driver omits `collaborationMode`.
  const resolvedChatCollaboration: ChatCollaborationMode | null = modeSupportsCollaboration(
    opts.mode
  )
    ? chatCollaborationOverride !== undefined
      ? chatCollaborationOverride
      : (providerCfg.chatCollaboration ?? null)
    : null
  // Codex Fast Mode (`serviceTier: 'fast'`). Only codex-chat carries it.
  const resolvedChatFastMode: boolean = modeSupportsFastMode(opts.mode)
    ? chatFastModeOverride !== undefined
      ? chatFastModeOverride
      : (providerCfg.chatFastMode ?? false)
    : false
  // Append --model/--effort flags only for flag-driven providers (claude-chat).
  // CLI-listed modes carry model/effort over their JSON-RPC protocol, not flags.
  if (pillsOwnFlags) {
    const extraFlags = opts.providerFlagsOverride ?? providerCfg.flags ?? ''
    providerFlags = [
      ...providerFlags,
      ...(resolvedChatModel ? chatModelToFlags(resolvedChatModel) : []),
      ...chatEffortToFlags(isChatEffort(resolvedChatEffort) ? resolvedChatEffort : null),
      ...stripChatOwnedFlags(parseShellArgs(extraFlags))
    ]
  } else {
    const usedExplicitFlags = !chatModeOverride && (opts.providerFlagsOverride || providerCfg.flags)
    if (!usedExplicitFlags && !cliListed && resolvedChatModel) {
      providerFlags = [...providerFlags, ...chatModelToFlags(resolvedChatModel)]
      providerFlags = [
        ...providerFlags,
        ...chatEffortToFlags(isChatEffort(resolvedChatEffort) ? resolvedChatEffort : null)
      ]
    }
  }

  // Which machine will run this agent. Resolved BEFORE the env is built: a
  // computer-routed spawn needs a remote-shaped env (no hub loopback hook URL).
  const computerId = await data.resolveComputerId(opts.taskId)

  // PATH enrichment is HUB-local by construction — the probe runs THIS machine's
  // login shell, so injecting it into a routed spawn would send hub paths to a
  // computer whose toolchains live elsewhere (and could mask the computer's own
  // PATH entirely). The computer supplies its own sanitized base env (see computer
  // handlers/proc.ts buildEnv), so remote spawns omit it. Async: a slow shell init
  // must not freeze this process's other requests, heartbeats and ptys.
  const enrichedPath = computerId == null ? await getEnrichedPathAsync() : null
  // The CLI version last seen for this project: gates spawn options an older
  // CLI would refuse (claude `--thinking-display`). Unknown = none of them.
  const cliVersion = await data
    .getCliSnapshot(opts.taskId, opts.mode)
    .then((snap) => snap?.cliVersion ?? null)
    .catch(() => null)
  const subprocessEnv: Record<string, string> = {
    ...(await data.buildMcpEnv(opts.taskId, opts.mode, computerId)),
    ...(enrichedPath ? { PATH: enrichedPath } : {})
  }

  // Same folder a terminal agent gets (spawn-target.ts): explicit, else the
  // project's folder on that computer as the hub knows it. `projectId` also
  // travels so the computer can use its own record when the hub knows none.
  const projectId = await data.getTaskProjectId(opts.taskId)
  const cwd = await resolveAgentFolder(opts.cwd, projectId, computerId, data.getProjectRoot)

  return {
    tabId: opts.tabId,
    taskId: opts.taskId,
    mode: opts.mode,
    cwd,
    projectId,
    conversationId,
    ...(thread
      ? {
          isolatedConversation: true,
          autoRetryOnInvalidResume: false,
          ...(!thread.conversationId
            ? {
                initialFork: {
                  fromSessionId: thread.parentConversationId,
                  atMessageUuid: thread.sourceUuid
                }
              }
            : {})
        }
      : {}),
    providerFlags,
    computerId,
    env: subprocessEnv,
    chatMode: resolvedChatMode,
    chatModel: resolvedChatModel,
    chatEffort: resolvedChatEffort,
    chatCollaboration: resolvedChatCollaboration,
    chatFastMode: resolvedChatFastMode,
    cliVersion,
    onPersistSessionId: ({ conversationId, origin }) => {
      if (thread) {
        if (origin !== 'foreign-observed')
          void data
            .threads!.setConversation(thread.id, conversationId)
            .catch((err: unknown) =>
              console.error('[chat-thread] saving conversation failed:', err)
            )
        return
      }
      // Fire-and-forget DB append — the transport invokes this without awaiting
      // (same as before the async-DB lift). The transport already classified
      // the observation: `slay-spawned-*` when the discovered id matches what
      // we spawned, `foreign-observed` when it doesn't (manual --resume in PTY).
      // Foreign rows are stored for audit but never honored by
      // getCurrentConversationId, so the bug class is closed structurally.
      // Caught: nobody awaits this, and the write fails when the task is gone (its
      // foreign key) — unheard, that rejection ended the hub's process (T-102).
      data
        .recordConversation({
          taskId: opts.taskId,
          tabId: opts.tabId,
          mode: opts.mode,
          conversationId,
          origin,
          legacyJsonField: 'chatConversationId'
        })
        .catch((err) => console.error('[chat-handlers] recordConversation failed:', err))
    },
    onInvalidResume: () => {
      if (thread) {
        void data
          .threads!.setConversation(thread.id, null)
          .catch((err: unknown) =>
            console.error('[chat-thread] clearing conversation failed:', err)
          )
        return
      }
      data
        .recordConversation({
          taskId: opts.taskId,
          tabId: opts.tabId,
          mode: opts.mode,
          conversationId: null,
          origin: 'manual-reset',
          legacyJsonField: 'chatConversationId'
        })
        .then(() => data.clearChatConversationId(opts.taskId, opts.mode, opts.tabId))
        .catch((err) =>
          console.error('[chat-handlers] resetting invalid conversation failed:', err)
        )
    }
  }
}

/**
 * Reads a Claude Code session file's active branch ON THE COMPUTER the task's
 * agents run on (`claudeSession.read`) — the composition root wires it once the
 * computer gateway exists. Null (tests, a hub without computers): no history.
 */
export type ClaudeSessionReader = (req: {
  taskId: string
  computerId: string | null
  projectId: string | null
  cwd: string | null
  sessionId: string
  maxRecords: number
  maxBytes: number
}) => Promise<{ found: boolean; records: Array<Record<string, unknown>>; omitted: number }>

let claudeSessionReader: ClaudeSessionReader | null = null
/**
 * Whether `model` is one the task's project's Codex CLI offers (its last
 * `model/list`). Before any Codex process reported, any non-empty id passes:
 * the driver checks it against the list at the next handshake.
 */
async function cliModelOffered(
  data: ChatDataOps,
  taskId: string,
  mode: string,
  model: unknown
): Promise<boolean> {
  if (typeof model !== 'string' || !model) return false
  const models = await data.getCliModels(taskId, mode).catch(() => null)
  return !models?.length || models.some((m) => m.id === model)
}

/**
 * The user's default model for a mode (pickers' "Set default"), when the mode
 * still offers it: CLI-listed modes check the models their CLI listed for the
 * task's project, Claude its fixed catalog. null = unset or no longer offered.
 */
async function userDefaultModel(data: ChatDataOps, taskId: string, mode: string) {
  const raw = await data.readSetting(defaultChatModelSettingKey(mode), taskId)
  if (isCliListedMode(mode)) return (await cliModelOffered(data, taskId, mode, raw)) ? raw : null
  return isValidModelForMode(mode, raw) ? raw : null
}

/** The user's default reasoning effort for a mode, when still valid; else null. */
async function userDefaultEffort(data: ChatDataOps, taskId: string, mode: string) {
  const raw = await data.readSetting(defaultChatEffortSettingKey(mode), taskId)
  if (isCliListedMode(mode)) return (await cliEffortOffered(data, taskId, mode, raw)) ? raw : null
  return isChatEffort(raw) ? raw : null
}

/** Whether `effort` is one a model of the project's CLI offers (its last listed catalog). */
async function cliEffortOffered(
  data: ChatDataOps,
  taskId: string,
  mode: string,
  effort: unknown
): Promise<boolean> {
  if (typeof effort !== 'string' || !effort) return false
  const models = await data.getCliModels(taskId, mode).catch(() => null)
  if (!models?.length) return CODEX_EFFORT_ORDER.includes(effort)
  return models.some((m) => m.efforts?.some((e) => e.id === effort))
}

/**
 * The effort a CLI-listed chat runs after a switch to `model`, when the saved
 * one is not among that model's levels: the nearest lower level it offers
 * (`ultra` → `max`). Null: nothing to change.
 */
async function cliEffortForModel(
  data: ChatDataOps,
  taskId: string,
  mode: string,
  model: string,
  sessionEffort: string | null | undefined
): Promise<string | null> {
  const effort = sessionEffort ?? (await data.readProviderConfig(taskId, mode)).chatEffort ?? null
  if (!effort) return null
  const models = await data.getCliModels(taskId, mode).catch(() => null)
  const offered = models?.find((m) => m.id === model)?.efforts
  if (!offered?.length) return null
  const next = nearestOfferedEffort(
    effort,
    offered.map((e) => e.id)
  )
  return next && next !== effort ? next : null
}

export function setClaudeSessionReader(fn: ClaudeSessionReader | null): void {
  claudeSessionReader = fn
}

/** How much of a resumed conversation's past the chat shows (the tab keeps 2000 events). */
const HISTORY_MAX_RECORDS = 600
const HISTORY_MAX_BYTES = 4 * 1024 * 1024

/**
 * A conversation's history for its tab, plus what to say when it is short or
 * missing. Never throws: a switch still happens without its history.
 */
async function loadConversationHistory(
  data: ChatDataOps,
  o: { taskId: string; cwd: string },
  sessionId: string,
  reader: ClaudeSessionReader | null = claudeSessionReader
): Promise<{ history: ChatAgentEvent[]; notices: ChatAgentEvent[]; title?: string }> {
  const notice = (
    code: 'history-truncated' | 'history-unavailable',
    text: string
  ): ChatAgentEvent => ({
    kind: 'notice',
    id: randomUUID(),
    level: code === 'history-unavailable' ? 'warning' : 'info',
    code,
    text
  })
  if (!reader) {
    return {
      history: [],
      notices: [
        notice(
          'history-unavailable',
          'The earlier messages of this conversation are not shown here; Claude still remembers them.'
        )
      ]
    }
  }
  try {
    const res = await reader({
      taskId: o.taskId,
      computerId: await data.resolveComputerId(o.taskId),
      projectId: await data.getTaskProjectId(o.taskId),
      cwd: o.cwd || null,
      sessionId,
      maxRecords: HISTORY_MAX_RECORDS,
      maxBytes: HISTORY_MAX_BYTES
    })
    if (!res.found) {
      return {
        history: [],
        notices: [
          notice(
            'history-unavailable',
            "This conversation's session file was not found, so its earlier messages are not shown."
          )
        ]
      }
    }
    const history = claudeSessionHistory(res.records)
    const first = history.find((e) => e.kind === 'user-message')
    const title = first?.kind === 'user-message' ? first.text.slice(0, 80) : undefined
    return {
      history,
      notices:
        res.omitted > 0
          ? [
              notice(
                'history-truncated',
                `Showing the latest part of this conversation; ${res.omitted} earlier entries are not shown.`
              )
            ]
          : [],
      ...(title ? { title } : {})
    }
  } catch (err) {
    return {
      history: [],
      notices: [
        notice(
          'history-unavailable',
          `The earlier messages of this conversation could not be read (${err instanceof Error ? err.message : String(err)}); Claude still remembers them.`
        )
      ]
    }
  }
}

/** Refuse an operation the mode's provider can't do (`ChatCapabilities`). */
function assertCapability(
  mode: string,
  capability: 'rewind' | 'fork' | 'sessions' | 'handoff' | 'sideQuestions'
): void {
  if (!chatCapabilitiesForMode(mode)[capability]) {
    throw new Error(`Chat mode "${mode}" does not support ${capability}`)
  }
}

/**
 * Build the chat ops object — the single implementation of every chat operation,
 * shared by the IPC handlers (`registerChatHandlers`) and the tRPC `chat` router
 * (injected via `setChatDeps`). Wires SQLite persistence + live-sync into the
 * transport once on creation; the IPC and tRPC layers are thin delegators.
 */
/** The live listener of the latest `createChatOps` (replaced, never stacked). */
const cliDetailsListeners = new WeakMap<ChatTransport, (tabId: string, event: AgentEvent) => void>()

export function createChatOps(opts: ChatHandlerOpts) {
  const transport = opts.transport ?? defaultChatTransport
  const {
    getWorkspaceChanges,
    getWorkspaceFileDiff,
    hydrateSession,
    ensureSpawned,
    dispatchUserMessage,
    recordCodexPlanDecision,
    respawn,
    getReplay,
    getReplayPage,
    openTimeline,
    timelinePages,
    toolDetail,
    searchTimeline,
    getCommandTaskOutput,
    stopCommandTask,
    backgroundCommandTask,
    stopSubAgent,
    sendToolResult,
    sendControlRequest,
    respondToPermissionRequest,
    updateSessionChatMode,
    changeCodexPermissionsAndResume,
    updateSessionChatModel,
    updateSessionChatEffort,
    updateSessionChatCollaboration,
    updateSessionChatFastMode,
    kill: killChat,
    hibernateNow,
    moveSessionNow,
    removeSession,
    recordInterrupted,
    stopTurn,
    previewRewind,
    rewindTab,
    forkTab,
    threadForkSource,
    askSideQuestion,
    cancelSideQuestion,
    confirmedConversation,
    releaseChatConversation,
    switchTabConversation,
    readRecentEvents,
    readEventsSince,
    readEventPage,
    getSessionInfo,
    getSessionTerminalState,
    isTurnOpen,
    getTurnStatus,
    configureTransport,
    chatEvents
  } = transport
  /**
   * Per tab: the hydrate (or start / reset) opening its session right now, from the
   * moment its request arrived — it builds its options (stored config reads) before
   * the session exists. A send that arrived behind it waits for it instead of being
   * refused with "No chat session": clients send right after they hydrate, and the
   * first message of a chat was lost when the build was slow (a busy computer).
   */
  const opening = new Map<string, Promise<void>>()
  function openSession<T>(tabId: string, work: () => Promise<T>): Promise<T> {
    // Forgotten before the caller resumes: a send right after it runs at once.
    const done = (): void => {
      if (opening.get(tabId) === settled) opening.delete(tabId)
    }
    const run = work().then(
      (value) => {
        done()
        return value
      },
      (error: unknown) => {
        done()
        throw error
      }
    )
    const settled = run.then(
      () => undefined,
      () => undefined
    )
    opening.set(tabId, settled)
    return run
  }
  /** Run `fn` once the tab's session opening (if any) settled; at once otherwise. */
  function afterOpening<T>(tabId: string, fn: () => T | Promise<T>): T | Promise<T> {
    const pending = opening.get(tabId)
    return pending ? pending.then(fn) : fn()
  }

  /**
   * A setting the live process refused (`set_model` etc.) normally falls back to
   * a kill+respawn — but with a turn open (running, parked on a prompt, or a
   * message on its way) that would cut the turn. Refuse the change instead; the
   * old value stays, the turn keeps going.
   */
  function refuseRespawnMidTurn(tabId: string, setting: string, cause: unknown): void {
    if (!isTurnOpen(tabId)) return
    const reason = cause instanceof Error ? cause.message : String(cause)
    throw new Error(`Can't change ${setting} during this turn (${reason}). Try again when it ends.`)
  }
  const releaseConversation = opts.conversations?.releaseConversation ?? defaultConversationRelease
  const notifyChatQueueChanged = opts.notifyQueueChanged ?? defaultNotifyChatQueueChanged
  const previousCliDetailsListener = cliDetailsListeners.get(transport)

  // Data seam: all tasks/chat_events/autocomplete access goes through this.
  // The local-DB impl (same SQL as before the hub/computer split) is built by
  // the composition root, which owns the task-side `taskStore` it needs.
  const data = opts.dataOps
  const planDecisionLocks = new Map<string, Promise<void>>()
  async function withPlanDecisionLock<T>(tabId: string, action: () => Promise<T>): Promise<T> {
    const previous = planDecisionLocks.get(tabId) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => {
      release = resolve
    })
    const queued = previous.then(() => current)
    planDecisionLocks.set(tabId, queued)
    await previous
    try {
      return await action()
    } finally {
      release()
      if (planDecisionLocks.get(tabId) === queued) planDecisionLocks.delete(tabId)
    }
  }
  // Last CLI command list stored per task + mode — `turn-init` repeats it every
  // turn, so only a changed list is written.
  const storedCliLists = new Map<string, CliCommandList>()
  // The CLI's command descriptions + argument hints (its `initialize` reply) are
  // live-only events: stored per project + mode here, so the `/` menu shows them
  // before the next session starts. Each spawn repeats them; only a change is written.
  const storedCliDetails = new Map<string, CliCommandDetails>()
  // The models the CLI offers (Codex `model/list`, live-only like the details):
  // stored per project + mode for `getModels`; only a change is written.
  const storedCliModels = new Map<string, string>()
  if (previousCliDetailsListener) chatEvents.off('event', previousCliDetailsListener)
  const cliDetailsListener = (tabId: string, event: AgentEvent) => {
    if (event.kind === 'cli-models') {
      const info = getSessionInfo(tabId)
      if (!info) return
      const key = `${info.taskId}\u0000${info.mode}`
      const json = JSON.stringify(event.models)
      if (storedCliModels.get(key) === json) return
      storedCliModels.set(key, json)
      data.saveCliModels(info.taskId, info.mode, event.models).catch((err: unknown) => {
        storedCliModels.delete(key)
        console.error('[chat-handlers] saveCliModels failed:', err)
      })
      return
    }
    if (event.kind !== 'cli-command-details') return
    const info = getSessionInfo(tabId)
    if (!info) return
    const key = `${info.taskId}\u0000${info.mode}`
    const details = cliCommandDetailsFromList(event.commands)
    if (!sameCliCommandDetails(storedCliDetails.get(key), details)) {
      storedCliDetails.set(key, details)
      data.saveCliCommandDetails(info.taskId, info.mode, details).catch((err: unknown) => {
        storedCliDetails.delete(key)
        console.error('[chat-handlers] saveCliCommandDetails failed:', err)
      })
    }
    if (event.commands.length > 0 && !storedCliLists.has(key)) {
      const list: CliCommandList = {
        slashCommands: event.commands.map((c) => c.name),
        terminalSlashCommands: [],
        skills: [],
        cliVersion: null
      }
      storedCliLists.set(key, list)
      data.saveCliSnapshot(info.taskId, info.mode, list).catch((err: unknown) => {
        storedCliLists.delete(key)
        console.error('[chat-handlers] saveCliSnapshot failed:', err)
      })
    }
  }
  cliDetailsListeners.set(transport, cliDetailsListener)
  chatEvents.on('event', cliDetailsListener)
  // Wire SQLite persistence into the transport. Default deps had a no-op
  // persistEvent; configureTransport keeps spawn/whichBinary/broadcast* untouched.
  configureTransport({
    onStateChange: (sessionId, newState, oldState) => {
      // ChatTerminalState includes `not-spawned` which doesn't exist in the
      // shared `TerminalState` union (PTY domain). transitionState skips into
      // `not-spawned` (it's only set at hydrate time), so by the time
      // onStateChange fires both endpoints are real terminal states — cast
      // narrows them down for the global listener.
      if (newState === 'not-spawned' || oldState === 'not-spawned') return
      if (opts.onStateChange) opts.onStateChange(sessionId, newState, oldState)
      else notifyGlobalStateListeners(sessionId, newState, oldState)
    },
    // The tabs' saved history: the transport reads it back a page at a time (after
    // any previous instance of the tab finished writing) and writes it insert-only.
    eventStore: {
      nextSeq: data.getNextSeqForTab?.bind(data),
      prepare: data.prepareChatEvent?.bind(data),
      insert: (tabId, seq, event, at) => data.persistChatEvent(tabId, seq, event, at),
      readPage: (tabId, afterSeq, beforeSeq, budget) =>
        data.loadChatEventsPage(tabId, afterSeq, beforeSeq, budget),
      tailStart: (tabId, count) => data.chatEventsTailStart(tabId, count)
    },
    lookupUserMessages: (taskId, ids) =>
      data.loadUserMessageContent?.(taskId, ids) ?? Promise.resolve(new Map()),
    // Each tab's timeline projection (paged history), derived from those events.
    timelineStore: (tabId) => ({
      records: data.timelineRecords?.(tabId),
      loadCheckpoint: () => data.loadTimelineCheckpoint(tabId),
      loadPages: (pages) => data.loadTimelinePages(tabId, pages),
      loadSummaries: () => data.loadTimelineSummaries(tabId),
      save: (write) => data.saveTimeline(tabId, write),
      searchPages: (needleLower) => data.searchTimelinePages(tabId, needleLower),
      discard: () => data.clearTimeline(tabId)
    }),
    // Side effects of a SAVED event (the row itself is the event store's). The
    // transport invokes this without awaiting; the returned Promise floats.
    persistEvent: (tabId, seq, event) => {
      void seq
      void (async () => {
        // Tree-view "Last interaction" sort marker — only fire on user-message
        // (clear "I interacted" signal). Agent-side bumps come via recorded agent turns.
        if (event.kind === 'user-message' && !event.history) {
          const info = getSessionInfo(tabId)
          if (info) {
            try {
              const now = Date.now()
              const changed = await data.bumpLastInteraction(info.taskId, now)
              // Notify renderer so the tree-view sort reorders without waiting
              // for an unrelated tasks reload. Skip when UPDATE was a no-op.
              // Host bridge: real windows in Electron, inert (no-op) in tests +
              // standalone server.
              if (changed) {
                for (const w of getPtyHostBridge().getAllWindows()) {
                  if (!w.isDestroyed()) w.webContents.send('tasks:changed')
                }
              }
            } catch (err) {
              console.error('[chat-handlers] bump last_interaction_at failed:', err)
            }
          }
        }
        // Subprocess is the source of truth for permission mode. Cache it back
        // into provider_config whenever turn-init carries a recognized mode so
        // cold-start spawn flags match the last observed live value.
        // Remember the CLI's slash commands for the project, so the composer's
        // `/` menu can list them before the next session's first turn.
        if (event.kind === 'turn-init') {
          const list = cliCommandListFromTurnInit(event)
          const info = getSessionInfo(tabId)
          if (list && info) {
            const key = `${info.taskId}\u0000${info.mode}`
            if (!sameCliCommandList(storedCliLists.get(key) ?? null, list)) {
              try {
                await data.saveCliSnapshot(info.taskId, info.mode, list)
                storedCliLists.set(key, list)
              } catch (err) {
                console.error('[chat-handlers] saveCliSnapshot failed:', err)
              }
            }
          }
        }
        // A mid-session switch (plan approval, a prompt's "switch to accept
        // edits" / "auto mode" row) arrives as `permission-mode-changed`; it
        // also refreshes the live session so `getInfo` (the pill's hydration
        // source) doesn't lag until the next turn-init.
        if (event.kind === 'turn-init' || event.kind === 'permission-mode-changed') {
          const info = getSessionInfo(tabId)
          const mapped = info
            ? rawPermissionModeForMode(
                info.mode,
                event.kind === 'turn-init' ? event.permissionMode : event.mode
              )
            : null
          if (mapped && info) {
            if (event.kind === 'permission-mode-changed') updateSessionChatMode(tabId, mapped)
            try {
              await data.writeChatMode(info.taskId, info.mode, mapped)
            } catch (err) {
              console.error('[chat-handlers] writeChatMode (live sync) failed:', err)
            }
          }
        }
      })()
      if (opts.onChatEvent) {
        try {
          const info = getSessionInfo(tabId)
          opts.onChatEvent(
            tabId,
            event,
            info ? { taskId: info.taskId, mode: info.mode, conversationId: info.sessionId } : null
          )
        } catch (err) {
          console.error('[chat-handlers] onChatEvent failed:', err)
        }
      }
    }
  })

  const ops = {
    supports: (mode: string): boolean => supportsChatMode(mode),
    refuseStart: (o: ChatCreateOpts): Promise<void> =>
      openSession(o.tabId, async () => {
        await hydrateSession(await buildHydrateOpts(data, o, { fresh: false }))
        transport.recordConversationInUse(o.tabId)
      }),

    /**
     * E2E-only (the router gates it on PLAYWRIGHT): shorten the watchdog so a spec
     * can prove what it does to a long silent tool (audit #4) without waiting 5
     * minutes. `null` restores the production defaults — so does the e2e reset
     * (runtime/test-reset.ts). Read when a watchdog ARMS: set it before the turn.
     */
    testSetWatchdogTimings: (
      timings: NonNullable<TransportDeps['watchdogTimings']> | null
    ): void => {
      configureTransport({ watchdogTimings: timings ?? undefined })
    },

    /**
     * Lazy hydrate: load persisted buffer + chat metadata into an in-memory
     * skeleton session WITHOUT spawning a subprocess. The actual OS process is
     * started lazily on the first `chat:send` (or queue drain). Idempotent —
     * reattaches to an existing live session for the same tab.
     */
    hydrate: async ({
      timelineVersion,
      ...o
    }: ChatCreateOpts & { timelineVersion?: string }): Promise<
      ChatSessionInfo & {
        initialHistory?: { opened: ChatTimelineOpenResult; replay?: ChatReplayPage }
      }
    > => {
      const session = await openSession(o.tabId, async () =>
        hydrateSession(await buildHydrateOpts(data, o, { fresh: false }))
      )
      if (!timelineVersion) return session
      // Only piggyback one bounded answer. Legacy clients and computers keep
      // the separate read, as do clients with an established direct link.
      try {
        const opened = await openTimeline(o.tabId, timelineVersion)
        if (opened.kind === 'full' && opened.replayRequired) {
          const replay = await getReplayPage(o.tabId, -1, {})
          return { ...session, initialHistory: { opened, replay } }
        }
        return { ...session, initialHistory: { opened } }
      } catch {
        // Hydration succeeded. Let the usual read path handle history errors.
        return session
      }
    },

    /**
     * One snapshot for (re)drawing a tab: its saved events after `afterSeq`, and
     * the blocks still streaming right now (live-only, never saved).
     */
    getReplay: (tabId: string, afterSeq: number) => getReplay(tabId, afterSeq),

    /**
     * One bounded page of {@link getReplay} (`hasMore`: read on after its last event;
     * the last page carries the live part). Every caller that can, reads this.
     */
    getReplayPage: (tabId: string, afterSeq: number, budget?: ChatHistoryPageBudget) =>
      getReplayPage(tabId, afterSeq, budget),

    /**
     * One chunk of an image / file a saved event references (`chat-blobs`): saved
     * history carries references, clients load the bytes as they show them.
     */
    readBlob: async (tabId: string, sha256: string, offset: number): Promise<ChatBlobChunk> => {
      if (!data.readChatEventBlob)
        throw new Error('Chat attachments of saved events are unavailable here')
      return data.readChatEventBlob(tabId, sha256, offset)
    },

    /**
     * Open a tab paged (its projection's snapshot: state + newest rows + page
     * summaries), or `full` when the client must replay every event instead.
     */
    openTimeline: (tabId: string, version: string) => openTimeline(tabId, version),
    /** Rows of sealed pages as of the client's newest event (`expired`: open again). */
    timelinePages: (
      tabId: string,
      pages: number[],
      asOfSeq: number,
      epoch: number,
      startRow?: number,
      toolPreviews?: boolean | ChatHistoryDisplay
    ) => timelinePages(tabId, pages, asOfSeq, epoch, startRow, toolPreviews),
    toolDetail,
    /** Sealed pages that may hold `query`. */
    searchTimeline,

    /** A command task's output so far (`gone` once its process is). Plan 3.9. */
    commandTaskOutput: (tabId: string, taskId: string) => getCommandTaskOutput(tabId, taskId),
    /** Kill a running command task (`stop_task`). */
    stopCommandTask: (tabId: string, taskId: string) => stopCommandTask(tabId, taskId),
    /** Move a running foreground command to the background (`background_tasks`). */
    backgroundCommandTask: (tabId: string, toolUseId: string) =>
      backgroundCommandTask(tabId, toolUseId),
    /** Stop one running sub-agent, by its row's tool_use_id (`stop_task` / Codex `turn/interrupt`). */
    stopSubAgent: (tabId: string, toolUseId: string) => stopSubAgent(tabId, toolUseId),

    /**
     * Eager spawn entrypoint. Used by the renderer's "Restart" button after a
     * session ended — user wants a live subprocess immediately, not on the next
     * keystroke. Hydrates if needed, then `ensureSpawned`. Idempotent for live
     * sessions.
     */
    start: (o: ChatCreateOpts & { reason?: ChatStartReason }): Promise<ChatSessionInfo> =>
      openSession(o.tabId, async () => {
        // A restore starts in the computer's background lane: reopening a workspace
        // must not start every agent at once.
        const built = await buildHydrateOpts(data, o, { fresh: false })
        return hydrateSession({
          ...built,
          admission: o.reason === 'restore' ? 'background' : 'foreground'
        })
      }).then(() => ensureSpawned(o.tabId, { prioritize: o.reason !== 'restore' })),

    /** Replace the running process while retaining this tab's conversation and events. */
    restart: async (o: ChatCreateOpts): Promise<ChatSessionInfo> => {
      return respawn(o.tabId, await buildHydrateOpts(data, o, { fresh: false }))
    },

    /**
     * Send a user message. Recorded at once (it shows, and survives a reload),
     * then delivered by the tab's outbox — which starts the agent if needed and
     * tracks the message until the agent confirmed and answered it, or says why
     * it failed. Idempotent by `message.id`: sending a failed id again retries it.
     * Returns the message's delivery state (`failed` included — never a silent
     * `false`).
     */
    send: (
      tabId: string,
      message: OutgoingUserMessage,
      _operationId?: string
    ): { id: string; state: string } | Promise<{ id: string; state: string }> =>
      afterOpening(tabId, () => {
        // Text is taken at once, as always; attached files are checked and sealed first.
        if (message.content.every((b) => b.type === 'text'))
          return dispatchUserMessage(tabId, message)
        return admitAttachments({
          tabId,
          content: message.content,
          lookup: data.attachments,
          events: async () => (await readRecentEvents(tabId)).map((e) => e.event)
        }).then((content) => dispatchUserMessage(tabId, { ...message, content }))
      }),

    // Inline tool-answer flows (e.g. AskUserQuestion). Resolves the pending
    // tool_use_id with a tool_result content block so the SDK's turn machinery
    // sees a normal completion. Returns false when the adapter lacks a
    // structured-input channel — renderer falls back to chat:send.
    sendToolResult: (
      tabId: string,
      args: { toolUseId: string; content: string; isError?: boolean }
    ): boolean => sendToolResult(tabId, args),

    // Reply to an inbound permission_request from the CLI (subtype:'can_use_tool',
    // surfaces under `--permission-prompt-tool stdio`). The renderer collected
    // the user's decision; this writes the matching control_response so the
    // CLI unblocks the tool. AskUserQuestion uses `behavior:'allow'` with
    // `updatedInput.answers` populated; other tools the renderer decides
    // independently.
    // False when the request is not pending any more (answered elsewhere,
    // withdrawn by the CLI, or its process was replaced) — the card shows it
    // as expired.
    respondPermission: (
      tabId: string,
      args: { requestId: string; decision: PermissionDecision; optionId?: string }
    ): boolean => respondToPermissionRequest(tabId, args),

    // Interrupt = stop the current turn but keep the session. Claude Code: a
    // live `interrupt` (the process stays; replaced only when the interrupt is not
    // acknowledged) — `stopTurn`. Other providers keep their path: the
    // provider's interrupt control request, else kill + respawn with --resume.
    // The identity guard in the transport's exit handler swallows the dying
    // child's process-exit on a respawn so the renderer doesn't flash
    // "Session ended". Mirrors `setMode`.
    interrupt: async (o: ChatCreateOpts): Promise<ChatSessionInfo> => {
      if (chatCapabilitiesForMode(o.mode).liveInterrupt && getSessionInfo(o.tabId)) {
        await stopTurn(o.tabId, {
          restorePrompt: false,
          respawnOpts: () => buildHydrateOpts(data, o, { fresh: false })
        })
        const info = getSessionInfo(o.tabId)
        if (info) return info
      }
      // Persist interrupted marker FIRST so replay sees the turn boundary
      // regardless of which path resolves. recordInterrupted no-ops for
      // pre-spawn skeletons (nothing to interrupt).
      recordInterrupted(o.tabId)

      // Fast path: control_request `interrupt` over stdin. Only applies to live
      // (spawned, not-ended) sessions; pre-spawn skeletons have no turn in flight.
      const liveState = getSessionTerminalState(o.tabId)
      const liveInfo = getSessionInfo(o.tabId)
      if (liveState && liveState !== 'not-spawned' && liveInfo && !liveInfo.ended) {
        try {
          await sendControlRequest(o.tabId, { subtype: 'interrupt' })
          const refreshed = getSessionInfo(o.tabId)
          if (refreshed) return refreshed
        } catch (err) {
          console.warn(
            '[chat-handlers] interrupt control_request failed, falling back to kill+respawn:',
            err
          )
          // fall through
        }
      }

      // Fallback: replace the process (stop, wait for exit, start). Eager-spawn
      // here mirrors the warm-subprocess semantics of the control_request fast
      // path — after interrupt the user typically continues the turn
      // immediately, so a ready process avoids the double-latency of
      // "interrupt → next send waits on spawn".
      return respawn(o.tabId, await buildHydrateOpts(data, o, { fresh: false }))
    },

    // Stop-button / Esc path. If no assistant output arrived since the trailing
    // user-message, that message comes back (`popped` + `text`) instead of an
    // `interrupted` marker — Claude CLI parity for "abort an unanswered turn and
    // edit the prompt"; the renderer restores the input from the verdict. Claude
    // Code is interrupted live and keeps its process (`stopTurn`); providers
    // without a live interrupt get a fresh process, as before.
    abortAndPop: async (o: ChatCreateOpts): Promise<StopResult> => {
      // Stop button discards queued follow-ups alongside the in-flight turn —
      // matches pre-backend behavior where handleStop did `setQueuedMessages([])`.
      try {
        if ((await data.clearChatQueue(o.tabId)) > 0) notifyChatQueueChanged(o.tabId)
      } catch (err) {
        console.error('[chat-handlers] clearChatQueue failed:', err)
      }
      const result = await stopTurn(o.tabId, {
        restorePrompt: true,
        respawnOpts: () => buildHydrateOpts(data, o, { fresh: false })
      })
      return { popped: result.popped, text: result.text, id: result.id, content: result.content }
    },

    /**
     * What restoring the files to a past message would change (a dry run): the
     * rewind dialog's summary. `scope` as in `rewind`.
     */
    rewindPreview: async (
      o: ChatCreateOpts & { messageId: string; scope: RewindScope }
    ): Promise<RewindFilesPreview> => {
      assertCapability(o.mode, 'rewind')
      return previewRewind(o.tabId, { messageId: o.messageId, scope: o.scope })
    },

    /**
     * Edit & resend (`before`: the message and what follows go; its text comes
     * back) or rewind to here (`after`: this message and its answer stay) — the
     * conversation, the files, or both. Live: the agent process stays.
     */
    rewind: async (
      o: ChatCreateOpts & {
        messageId: string
        scope: RewindScope
        conversation: boolean
        files: boolean
      }
    ): Promise<RewindResult> => {
      assertCapability(o.mode, 'rewind')
      return rewindTab(o.tabId, {
        messageId: o.messageId,
        scope: o.scope,
        conversation: o.conversation,
        files: o.files,
        respawnOpts: () => buildHydrateOpts(data, o, { fresh: false })
      })
    },

    /**
     * Fork from a past message (plan 3.3), in this tab: a new conversation with
     * everything up to the end of that message's turn; the original is left as
     * it is and stays in Sessions. Returns the two conversation ids.
     */
    fork: async (
      o: ChatCreateOpts & { messageId: string }
    ): Promise<{ conversationId: string; fromConversationId: string }> => {
      assertCapability(o.mode, 'fork')
      return forkTab(o.tabId, {
        messageId: o.messageId,
        respawnOpts: () => buildHydrateOpts(data, o, { fresh: false })
      })
    },

    /**
     * A side question (`/btw`): answered from this tab's conversation — while a
     * turn runs too — and never part of it. Starts the agent when the tab has
     * none. Rejects on timeout, cancel, or the agent refusing.
     */
    askSideQuestion: async (
      o: ChatCreateOpts & { requestId: string; question: string; history: SideQuestionExchange[] }
    ): Promise<SideAnswer> => {
      assertCapability(o.mode, 'sideQuestions')
      await hydrateSession(await buildHydrateOpts(data, o, { fresh: false }))
      return askSideQuestion(o.tabId, {
        requestId: o.requestId,
        question: o.question,
        history: o.history
      })
    },

    /** Withdraw a running side question (no-op when it already ended). */
    cancelSideQuestion: (o: { tabId: string; requestId: string }): void => {
      cancelSideQuestion(o.tabId, o.requestId)
    },

    listThreads: async (o: ChatCreateOpts) => {
      const parent = await hydrateSession(await buildHydrateOpts(data, o, { fresh: false }))
      return data.threads ? data.threads.list(o.tabId, parent.sessionId) : []
    },

    /** The pins of the tab's conversation on screen (none before it has one). */
    listPinnedMessages: async (o: ChatCreateOpts): Promise<ChatPinnedMessage[]> => {
      if (!data.pinnedMessages) return []
      const session = await hydrateSession(await buildHydrateOpts(data, o, { fresh: false }))
      return session.sessionId ? data.pinnedMessages.list(o.tabId, session.sessionId) : []
    },

    /**
     * Pin a row of the conversation on screen. A pin naming another conversation
     * (the view is behind a Reset / session switch) is refused, never filed there.
     */
    pinMessage: async (o: ChatCreateOpts & { pin: ChatPinnedMessageInput }): Promise<void> => {
      if (!data.pinnedMessages) throw new Error('Pinned messages are unavailable')
      const session = await hydrateSession(await buildHydrateOpts(data, o, { fresh: false }))
      if (!session.sessionId || session.sessionId !== o.pin.conversationId)
        throw new Error('The conversation changed; pin the message again')
      await data.pinnedMessages.pin(o.tabId, { ...o.pin, pinnedAt: Date.now() })
      chatEvents.emit('pinned-messages-changed', o.tabId)
    },

    unpinMessage: async (
      o: ChatCreateOpts & { conversationId: string; key: string }
    ): Promise<void> => {
      if (!data.pinnedMessages) throw new Error('Pinned messages are unavailable')
      await data.pinnedMessages.unpin(o.tabId, o.conversationId, o.key)
      chatEvents.emit('pinned-messages-changed', o.tabId)
    },

    createThread: async (
      o: ChatCreateOpts & { messageId: string; answerId: string; title: string; text: string }
    ) => {
      assertCapability(o.mode, 'fork')
      if (!data.threads) throw new Error('Thread storage is unavailable')
      await hydrateSession(await buildHydrateOpts(data, o, { fresh: false }))
      const parent = getSessionInfo(o.tabId)
      if (!parent || parent.taskId !== o.taskId || parent.mode !== o.mode)
        throw new Error('Source conversation does not belong to this task')
      if (await data.threads.get(o.tabId))
        throw new Error('Start threads from the main conversation')
      const source = await threadForkSource(o.tabId, o.messageId)
      const thread = {
        id: randomUUID(),
        parentTabId: o.tabId,
        taskId: o.taskId,
        mode: o.mode,
        parentConversationId: source.fromSessionId,
        answerId: o.answerId,
        sourceMessageId: o.messageId,
        sourceUuid: source.atMessageUuid,
        title: o.title,
        conversationId: null,
        closedAt: null,
        createdAt: Date.now()
      }
      await data.threads.create(thread)
      chatEvents.emit('threads-changed', o.tabId)
      await hydrateSession(
        await buildHydrateOpts(data, { ...o, tabId: thread.id }, { fresh: false })
      )
      await dispatchUserMessage(thread.id, {
        id: randomUUID(),
        content: [{ type: 'text', text: o.text }]
      })
      return thread
    },

    /**
     * Close (resolve) or reopen a thread of this tab. Closing stops its session
     * (its history stays; a reopened thread resumes its conversation on the next
     * message) and hides it from the thread tabs.
     */
    setThreadClosed: async (
      o: ChatCreateOpts & { threadId: string; closed: boolean }
    ): Promise<void> => {
      if (!data.threads?.setClosed) throw new Error('Closing threads is unavailable')
      const thread = await data.threads.get(o.threadId)
      if (!thread || thread.parentTabId !== o.tabId || thread.taskId !== o.taskId)
        throw new Error('Thread not found')
      // Awaited: its last events are written before it reads closed.
      if (o.closed) await removeSession(thread.id)
      await data.threads.setClosed(thread.id, o.closed ? Date.now() : null)
      chatEvents.emit('threads-changed', o.tabId)
    },

    /**
     * Sessions picker (plan 3.6): run another conversation of this task in the
     * tab — one of this chat's, or (a hand-off) one the terminal ran. The
     * current process stops first; the tab shows the picked conversation's
     * history (read on the agent's computer) after a `switched` divider, and the
     * agent resumes it at once.
     */
    switchConversation: async (
      o: ChatCreateOpts & { conversationId: string; sourceMode: string }
    ): Promise<ChatSessionInfo> => {
      assertCapability(o.mode, 'sessions')
      const sameMode = o.sourceMode === o.mode
      if (!sameMode && o.sourceMode !== terminalAgentIdForChat(o.mode)) {
        throw new Error(`Cannot switch ${o.mode} to a ${o.sourceMode} conversation`)
      }
      if (!(await data.isHonoredConversation(o.taskId, o.sourceMode, o.conversationId))) {
        throw new Error('That is not a conversation of this task.')
      }
      // A hand-off: a terminal still running it stops (exit awaited) first.
      if (!sameMode) await releaseConversation('terminal', o.taskId, o.conversationId)
      // Codex: its CLI hands the past over when it resumes the thread (the
      // driver's `thread/turns/list`); Claude's is read from its session file.
      const previous =
        confirmedConversation(o.tabId) ??
        (await data.getCurrentConversationId(o.taskId, o.mode, o.tabId))
      if (previous && previous !== o.conversationId)
        await data.saveConversationPreview?.(o.tabId, o.mode, previous)
      const fromAgent = o.mode === 'codex-chat' || o.mode === 'antigravity-chat'
      const loaded: Awaited<ReturnType<typeof loadConversationHistory>> = fromAgent
        ? { history: [], notices: [] }
        : await loadConversationHistory(data, o, o.conversationId, opts.sessionReader)
      await data.recordConversation({
        taskId: o.taskId,
        tabId: o.tabId,
        mode: o.mode,
        conversationId: o.conversationId,
        origin: sameMode ? 'user-selected' : 'handoff',
        legacyJsonField: 'chatConversationId'
      })
      const built = await buildHydrateOpts(data, o, { fresh: false })
      await hydrateSession(built)
      await switchTabConversation(o.tabId, {
        conversationId: o.conversationId,
        branch: {
          kind: 'conversation-branch',
          reason: 'switched',
          conversationId: o.conversationId,
          source: sameMode ? 'sessions' : 'terminal',
          ...(loaded.title ? { title: loaded.title } : {})
        },
        history: loaded.history,
        notices: loaded.notices,
        historyFromAgent: fromAgent,
        respawnOpts: { ...built, conversationId: o.conversationId }
      })
      const info = getSessionInfo(o.tabId)
      if (!info) throw new Error('The chat session went away during the switch.')
      return info
    },

    /**
     * "Continue in terminal" (plan 3.10): the chat's conversation moves to the
     * terminal agent. The chat process stops and its exit is awaited (the tab
     * goes; its history stays saved), then the terminal agent's ledger names the
     * conversation (`handoff`), so the terminal's next start resumes it. The
     * caller switches the task's mode.
     */
    continueInTerminal: async (o: ChatCreateOpts): Promise<{ conversationId: string }> => {
      assertCapability(o.mode, 'handoff')
      const terminalAgentId = terminalAgentIdForChat(o.mode)!
      const conversationId =
        confirmedConversation(o.tabId) ??
        (await data.getCurrentConversationId(o.taskId, o.mode, o.tabId))
      if (!conversationId) throw new Error('This chat has no conversation to continue yet.')
      await releaseChatConversation(o.taskId, conversationId)
      await data.recordConversation({
        taskId: o.taskId,
        tabId: o.tabId,
        mode: terminalAgentId,
        conversationId,
        origin: 'handoff'
      })
      return { conversationId }
    },
    releaseConversation: async (tabId: string, conversationId: string): Promise<void> => {
      const info = getSessionInfo(tabId)
      if (!info) return
      if (info.sessionId !== conversationId)
        throw new Error('Chat conversation changed before release')
      await releaseChatConversation(info.taskId, conversationId)
    },

    /**
     * "Continue in chat" (plan 3.10): the terminal's conversation moves into
     * this chat tab. Every terminal process of the task running it stops (exit
     * awaited), the chat's ledger names it (`handoff`), and the tab shows its
     * history after a divider; the agent resumes it on the next message (at
     * once if a chat process was running).
     */
    continueInChat: async (o: ChatCreateOpts): Promise<ChatSessionInfo> => {
      assertCapability(o.mode, 'handoff')
      const terminalAgentId = terminalAgentIdForChat(o.mode)!
      const conversationId = await data.getCurrentConversationId(o.taskId, terminalAgentId, o.tabId)
      if (!conversationId) throw new Error('The terminal has no conversation to continue yet.')
      await releaseConversation('terminal', o.taskId, conversationId)
      const loaded = await loadConversationHistory(data, o, conversationId, opts.sessionReader)
      await data.recordConversation({
        taskId: o.taskId,
        tabId: o.tabId,
        mode: o.mode,
        conversationId,
        origin: 'handoff',
        legacyJsonField: 'chatConversationId'
      })
      const built = await buildHydrateOpts(data, o, { fresh: false })
      await hydrateSession(built)
      await switchTabConversation(o.tabId, {
        conversationId,
        branch: {
          kind: 'conversation-branch',
          reason: 'switched',
          conversationId,
          source: 'terminal',
          ...(loaded.title ? { title: loaded.title } : {})
        },
        history: loaded.history,
        notices: loaded.notices
      })
      const info = getSessionInfo(o.tabId)
      if (!info) throw new Error('The chat session went away during the hand-off.')
      return info
    },

    /**
     * The chat was refused because the terminal runs its conversation
     * (`conversation-in-use`): stop the terminal (exit awaited) and start here.
     */
    takeOver: async (o: ChatCreateOpts): Promise<ChatSessionInfo> => {
      assertCapability(o.mode, 'handoff')
      const info = getSessionInfo(o.tabId)
      const conversationId =
        info?.sessionId ?? (await data.getCurrentConversationId(o.taskId, o.mode, o.tabId))
      if (conversationId) await releaseConversation('terminal', o.taskId, conversationId)
      return ops.start(o)
    },

    kill: (tabId: string): void => {
      killChat(tabId)
    },

    // Pause: hibernate now (stop a running turn first); resumes on open or send.
    hibernate: (tabId: string): Promise<void> => hibernateNow(tabId),

    // The chat's folder changed while work ran: move now, stopping that work.
    moveNow: (tabId: string): Promise<ChatSessionInfo> => moveSessionNow(tabId),

    remove: async (tabId: string): Promise<void> => {
      for (const thread of (await data.threads?.listForParent(tabId)) ?? [])
        await removeSession(thread.id)
      // Awaited: its last events must be written BEFORE the rows are cleared, or
      // a late insert would resurrect them.
      await removeSession(tabId)
      // Tab is gone — drop persisted history + queue. (FK ON DELETE CASCADE
      // also clears them when the terminal_tabs row itself is deleted, but
      // chat:remove can be invoked before the tab row is gone, so be explicit.)
      try {
        await data.clearChatEventsForTab(tabId)
      } catch (err) {
        console.error('[chat-handlers] clearChatEventsForTab failed:', err)
      }
      try {
        await data.clearChatQueue(tabId)
      } catch (err) {
        console.error('[chat-handlers] clearChatQueue failed:', err)
      }
    },

    /**
     * Atomic reset: kills the current session, wipes this tab's cached events +
     * queue, records a ledger reset, and re-hydrates a fresh skeleton in one call. The
     * fresh skeleton is `not-spawned` — no subprocess until the user's next
     * `chat:send`. Matches the lazy-spawn end-to-end semantics: nothing runs
     * until the user actually engages. Inlining the whole sequence here closes a
     * race where the old child's exit broadcast could leak between IPCs and stick
     * "Session ended" in the renderer.
     */
    reset: (o: ChatCreateOpts): Promise<ChatSessionInfo> =>
      openSession(o.tabId, async () => {
        if (await data.threads?.get(o.tabId))
          throw new Error('Start another thread to begin a new side discussion.')
        const previous =
          confirmedConversation(o.tabId) ??
          (await data.getCurrentConversationId(o.taskId, o.mode, o.tabId))
        // The last chat events must be persisted before taking the preview.
        await removeSession(o.tabId)
        if (previous) await data.saveConversationPreview?.(o.tabId, o.mode, previous)
        try {
          await data.clearChatEventsForTab(o.tabId)
        } catch (err) {
          console.error('[chat-handlers] clearChatEventsForTab failed:', err)
        }
        try {
          await data.clearChatQueue(o.tabId)
        } catch (err) {
          console.error('[chat-handlers] clearChatQueue failed:', err)
        }
        await data.recordConversation({
          taskId: o.taskId,
          tabId: o.tabId,
          mode: o.mode,
          conversationId: null,
          origin: 'manual-reset',
          legacyJsonField: 'chatConversationId'
        })
        await data.clearChatConversationId(o.taskId, o.mode, o.tabId)
        return hydrateSession(await buildHydrateOpts(data, o, { fresh: true }))
      }),

    conversationPreview: (tabId: string, mode: string, conversationId: string) =>
      data.readConversationPreview?.(tabId, mode, conversationId) ?? null,

    // The whole saved history after `afterSeq` (not just the in-memory cache).
    getBufferSince: (tabId: string, afterSeq: number) => readEventsSince(tabId, afterSeq),

    /** One bounded page of {@link getBufferSince} (`hasMore`: read on after its last event). */
    getEventPage: (tabId: string, afterSeq: number, budget?: ChatHistoryPageBudget) =>
      readEventPage(tabId, afterSeq, budget),

    /**
     * The tab's live session. With `mode`, null unless that session runs this
     * provider: a tab switching provider (Claude Chat → Codex Chat) keeps the old
     * session until the new one spawns, and its mode/model are not the new one's.
     */
    getInfo: (tabId: string, mode?: string): ChatSessionInfo | null => {
      const info = getSessionInfo(tabId)
      return info && (mode === undefined || info.mode === mode) ? info : null
    },
    /** Running, parked on a prompt, or done — see `ChatTurnStatus`. Null: no live tab. */
    getTurnStatus: (tabId: string): ChatTurnStatus | null => getTurnStatus(tabId),
    getWorkspaceChanges,
    getWorkspaceFileDiff,

    inspectPermissions: async (
      taskId: string,
      mode: string
    ): Promise<ReturnType<typeof inspectPermissionFlags>> => {
      // JSON-RPC chat modes (codex-chat, antigravity-chat) govern permissions
      // through their protocol, not CLI flags — skip the flag-based check.
      if (mode === 'codex-chat' || mode === 'antigravity-chat') {
        return {
          ok: true,
          hasSkipPerms: false,
          hasPermissionMode: false,
          permissionModeValue: null
        }
      }
      const providerCfg = await data.readProviderConfig(taskId, mode)
      const flagsString = providerCfg.flags ?? (await data.getModeDefaultFlags(mode)) ?? ''
      return inspectPermissionFlags(parseShellArgs(flagsString))
    },

    getMode: async (taskId: string, mode: string): Promise<string> => {
      const cfg = await data.readProviderConfig(taskId, mode)
      const stored = cfg.chatMode ?? (await data.getDefaultChatMode(mode, taskId))
      // Hide stale `auto` from UI when capability is gone — pill would otherwise
      // show violet, and the next mode change would attempt a forbidden flag.
      return resolveSafeChatMode(mode, stored)
    },

    getAutoEligibility: (): Promise<AutoModeEligibility> => getAutoModeEligibility(),

    setMode: async (
      o: ChatCreateOpts & { chatMode: string; stopAndResume?: boolean }
    ): Promise<ChatSessionInfo> => {
      // Reject a mode that isn't valid for this agent's vocabulary.
      if (!isValidChatModeForMode(o.mode, o.chatMode)) {
        throw new Error(`Invalid chat mode for mode ${o.mode}: ${String(o.chatMode)}`)
      }
      // Server-side guard: ignore `auto` when capability is missing. Renderer
      // already filters in the pill, but a stale renderer or a direct call
      // shouldn't be able to persist a forbidden mode.
      const safe = await resolveSafeChatMode(o.mode, o.chatMode)

      if (o.stopAndResume) {
        if (o.mode !== 'codex-chat')
          throw new Error('Stop and resume permissions is only supported for Codex')
        return changeCodexPermissionsAndResume(o.tabId, safe, () =>
          data.writeChatMode(o.taskId, o.mode, safe)
        )
      }

      // Pre-spawn fast path: skeleton session, no live subprocess to inform.
      // Just persist to DB + update the in-memory skeleton so the next spawn
      // picks it up via buildSpawnArgs. No control_request, no respawn.
      const liveState = getSessionTerminalState(o.tabId)
      if (liveState === 'not-spawned') {
        await data.writeChatMode(o.taskId, o.mode, safe)
        updateSessionChatMode(o.tabId, safe)
        const refreshed = getSessionInfo(o.tabId)
        if (refreshed) return refreshed
        // Skeleton vanished between checks — fall through to re-hydrate path below.
      }

      // Fast path: live `set_permission_mode` control_request. Preserves the
      // warm subprocess + conversation state. For claude-chat this maps to a
      // CLI permission_mode value (bypass included). For codex-chat
      // the runtime mode itself rides the control request — the driver applies
      // it to the next `turn/start`, no respawn.
      const cliMode =
        chatBaseMode(o.mode) === 'claude-chat' ? chatModeToCliPermissionMode(safe) : safe
      const liveInfo = getSessionInfo(o.tabId)
      if (cliMode && liveState && liveState !== 'not-spawned' && liveInfo && !liveInfo.ended) {
        try {
          await sendControlRequest(o.tabId, {
            subtype: 'set_permission_mode',
            mode: cliMode
          })
          await data.writeChatMode(o.taskId, o.mode, safe)
          updateSessionChatMode(o.tabId, safe)
          const refreshed = getSessionInfo(o.tabId)
          if (refreshed) return refreshed
        } catch (err) {
          console.warn(
            '[chat-handlers] set_permission_mode control_request failed, falling back to kill+respawn:',
            err
          )
          refuseRespawnMidTurn(o.tabId, 'permission mode', err)
          // fall through to respawn path below
        }
      }

      // Fallback: kill + respawn with new flags, when the control channel
      // rejects/times out (e.g. `bypass_not_launched`: a Claude process spawned
      // without allowing bypass). Transactional:
      // spawn first, persist DB after spawn succeeds. chatModeOverride bypasses
      // DB read so the new child uses `safe` flags even though provider_config
      // still has the old value.
      const created = await respawn(
        o.tabId,
        await buildHydrateOpts(data, o, { fresh: false, chatModeOverride: safe })
      )
      await data.writeChatMode(o.taskId, o.mode, safe)
      // Returned ChatSessionInfo carries `chatMode: safe` via Session.chatMode,
      // so renderer trusts the server's resolved value (e.g. auto → auto-accept
      // downgrade) instead of its optimistic guess.
      return created
    },

    getModel: async (taskId: string, mode: string): Promise<string> => {
      const cfg = await data.readProviderConfig(taskId, mode)
      const stored = cfg.chatModel
      // codex-chat: a stored model the account offers, else the account's
      // default from the CLI's list; '' = not known yet (no Codex process ran
      // for the project), the CLI then runs the account's own default.
      if (isCliListedMode(mode)) {
        if (await cliModelOffered(data, taskId, mode, stored)) return stored as string
        const userDefault = await userDefaultModel(data, taskId, mode)
        if (userDefault) return userDefault
        const models = await data.getCliModels(taskId, mode).catch(() => null)
        return (models?.find((m) => m.isDefault) ?? models?.[0])?.id ?? ''
      }
      if (isValidModelForMode(mode, stored)) return stored
      const userDefault = await userDefaultModel(data, taskId, mode)
      if (userDefault) return userDefault
      // No (or legacy/invalid) stored value → the account default from
      // `~/.claude/settings.json` (Pro → sonnet, Max → opus, …).
      return resolveAccountDefaultModel()
    },

    setModel: async (o: ChatCreateOpts & { chatModel: string }): Promise<ChatSessionInfo> => {
      const valid = isCliListedMode(o.mode)
        ? await cliModelOffered(data, o.taskId, o.mode, o.chatModel)
        : isValidModelForMode(o.mode, o.chatModel)
      if (!valid) {
        throw new Error(`Invalid chat model for mode ${o.mode}: ${String(o.chatModel)}`)
      }
      // CLI-listed modes: a saved effort the new model lacks steps down with the switch,
      // so the effort pill shows the level that runs.
      const stepEffort = isCliListedMode(o.mode)
        ? await cliEffortForModel(
            data,
            o.taskId,
            o.mode,
            o.chatModel,
            getSessionInfo(o.tabId)?.chatEffort
          )
        : null
      const saveStepEffort = async (): Promise<void> => {
        if (!stepEffort) return
        await data.writeChatEffort(o.taskId, o.mode, stepEffort)
        updateSessionChatEffort(o.tabId, stepEffort)
      }

      // Pre-spawn fast path: DB write + skeleton mutation only.
      const liveState = getSessionTerminalState(o.tabId)
      if (liveState === 'not-spawned') {
        await data.writeChatModel(o.taskId, o.mode, o.chatModel)
        updateSessionChatModel(o.tabId, o.chatModel)
        await saveStepEffort()
        const refreshed = getSessionInfo(o.tabId)
        if (refreshed) return refreshed
      }

      // Fast path: `set_model` control_request — preserves warm subprocess +
      // conversation state. Same shape as `setMode` (subtype
      // set_permission_mode). The CLI accepts the chat model alias directly
      // (`opus`/`sonnet`/`haiku`) on `--model`; protocol mirrors that.
      const liveInfo = getSessionInfo(o.tabId)
      if (liveState && liveState !== 'not-spawned' && liveInfo && !liveInfo.ended) {
        try {
          await sendControlRequest(o.tabId, {
            subtype: 'set_model',
            model: o.chatModel
          })
          if (stepEffort)
            await sendControlRequest(o.tabId, { subtype: 'set_effort', effort: stepEffort })
          await data.writeChatModel(o.taskId, o.mode, o.chatModel)
          updateSessionChatModel(o.tabId, o.chatModel)
          await saveStepEffort()
          const refreshed = getSessionInfo(o.tabId)
          if (refreshed) return refreshed
        } catch (err) {
          console.warn(
            '[chat-handlers] set_model control_request failed, falling back to kill+respawn:',
            err
          )
          refuseRespawnMidTurn(o.tabId, 'model', err)
          // fall through
        }
      }

      // Fallback: kill + respawn. chatModelOverride bypasses DB so the new
      // child uses the requested model before we persist.
      const created = await respawn(
        o.tabId,
        await buildHydrateOpts(data, o, {
          fresh: false,
          chatModelOverride: o.chatModel,
          ...(stepEffort ? { chatEffortOverride: stepEffort } : {})
        })
      )
      await data.writeChatModel(o.taskId, o.mode, o.chatModel)
      if (stepEffort) await data.writeChatEffort(o.taskId, o.mode, stepEffort)
      return created
    },

    /** Claude: a `ChatEffort`. Codex: any effort its CLI's models list (`ultra`, …). */
    getEffort: async (taskId: string, mode: string): Promise<string | null> => {
      const cfg = await data.readProviderConfig(taskId, mode)
      const stored: unknown = cfg.chatEffort ?? null
      if (isCliListedMode(mode)) {
        if (await cliEffortOffered(data, taskId, mode, stored)) return stored as string
      } else if (isChatEffort(stored)) return stored
      return userDefaultEffort(data, taskId, mode)
    },

    // `chatEffort` is typed `string` (not `ChatEffort`) so the tRPC router can
    // pass a structurally-validated string without an `as never` cast; the
    // value guard below narrows it + owns the vocabulary (single source).
    setEffort: async (o: ChatCreateOpts & { chatEffort: string }): Promise<ChatSessionInfo> => {
      const valid = isCliListedMode(o.mode)
        ? await cliEffortOffered(data, o.taskId, o.mode, o.chatEffort)
        : isChatEffort(o.chatEffort)
      if (!valid) {
        throw new Error(`Invalid chat effort: ${String(o.chatEffort)}`)
      }
      // Pre-spawn: DB write + skeleton mutation. Effort flag takes effect on
      // first spawn via buildSpawnArgs reading the (now-updated) skeleton.
      const liveState = getSessionTerminalState(o.tabId)
      if (liveState === 'not-spawned') {
        await data.writeChatEffort(o.taskId, o.mode, o.chatEffort)
        updateSessionChatEffort(o.tabId, o.chatEffort)
        const refreshed = getSessionInfo(o.tabId)
        if (refreshed) return refreshed
      }
      // Live: Claude Code takes the effort over the control channel
      // (`apply_flag_settings`, verified on 2.1.312 for every level) — the
      // process and its conversation stay. Same shape as setMode/setModel.
      const liveInfo = getSessionInfo(o.tabId)
      if (
        chatCapabilitiesForMode(o.mode).liveEffort &&
        liveState &&
        liveState !== 'not-spawned' &&
        liveInfo &&
        !liveInfo.ended
      ) {
        try {
          await sendControlRequest(o.tabId, {
            subtype: 'apply_flag_settings',
            settings: { effortLevel: o.chatEffort }
          })
          await data.writeChatEffort(o.taskId, o.mode, o.chatEffort)
          updateSessionChatEffort(o.tabId, o.chatEffort)
          const refreshed = getSessionInfo(o.tabId)
          if (refreshed) return refreshed
        } catch (err) {
          console.warn(
            '[chat-handlers] apply_flag_settings failed, falling back to kill+respawn:',
            err
          )
          refuseRespawnMidTurn(o.tabId, 'effort', err)
          // fall through
        }
      }
      // Fallback (and providers without a live effort): kill + respawn — the
      // effort flag then takes effect on the fresh process. chatEffortOverride
      // bypasses the DB so the new child uses the requested level before we persist.
      const created = await respawn(
        o.tabId,
        await buildHydrateOpts(data, o, { fresh: false, chatEffortOverride: o.chatEffort })
      )
      await data.writeChatEffort(o.taskId, o.mode, o.chatEffort)
      return created
    },

    getCollaboration: async (
      taskId: string,
      mode: string
    ): Promise<ChatCollaborationMode | null> => {
      if (!modeSupportsCollaboration(mode)) return null
      const cfg = await data.readProviderConfig(taskId, mode)
      const stored = cfg.chatCollaboration ?? null
      return isChatCollaborationMode(stored) ? stored : null
    },

    // `chatCollaboration` typed `string` (not `ChatCollaborationMode`) so the
    // tRPC router passes a structurally-validated string without an `as never`
    // cast; the value guard below narrows it + owns the vocabulary.
    setCollaboration: async (
      o: ChatCreateOpts & { chatCollaboration: string }
    ): Promise<ChatSessionInfo> => {
      if (!isChatCollaborationMode(o.chatCollaboration)) {
        throw new Error(`Invalid chat collaboration mode: ${String(o.chatCollaboration)}`)
      }
      if (!modeSupportsCollaboration(o.mode)) {
        throw new Error(`Collaboration mode not supported for "${o.mode}"`)
      }
      // Pre-spawn: DB write + skeleton mutation. The collaboration mode is read
      // off the skeleton when the first spawn builds the driver context.
      const liveState = getSessionTerminalState(o.tabId)
      if (liveState === 'not-spawned') {
        await data.writeChatCollaboration(o.taskId, o.mode, o.chatCollaboration)
        updateSessionChatCollaboration(o.tabId, o.chatCollaboration)
        const refreshed = getSessionInfo(o.tabId)
        if (refreshed) return refreshed
      }
      // Live session: kill+respawn (same pattern as setEffort). Codex
      // applies `collaborationMode` per `turn/start`, but a respawn keeps the
      // thread cleanly re-initialized on the new mode.
      const created = await respawn(
        o.tabId,
        await buildHydrateOpts(data, o, {
          fresh: false,
          chatCollaborationOverride: o.chatCollaboration
        })
      )
      await data.writeChatCollaboration(o.taskId, o.mode, o.chatCollaboration)
      return created
    },

    decidePlan: async (
      o: ChatCreateOpts & {
        planId: string
        decision: 'implement' | 'keep-planning'
        messageId?: string
      }
    ): Promise<{
      status: 'completed'
      chatCollaboration: ChatCollaborationMode
      messageId?: string
    }> =>
      withPlanDecisionLock(o.tabId, async () => {
        if (o.mode !== 'codex-chat') throw new Error('Plan approval requires Codex chat')
        const events = (await readRecentEvents(o.tabId)).map((entry) => entry.event)
        const decisions = events.filter(
          (event): event is Extract<AgentEvent, { kind: 'codex-plan-decision' }> =>
            event.kind === 'codex-plan-decision' && event.planId === o.planId
        )
        const existing = decisions.at(-1)
        if (existing && existing.decision !== o.decision) throw new Error('Plan already reviewed')
        if (existing?.phase === 'completed')
          return {
            status: 'completed',
            chatCollaboration: existing.decision === 'implement' ? 'default' : 'plan',
            ...(existing.messageId ? { messageId: existing.messageId } : {})
          }

        if (!existing) {
          const latestPlan = events.map((event) => event.kind).lastIndexOf('codex-plan')
          const plan = events[latestPlan]
          if (
            latestPlan < 0 ||
            plan?.kind !== 'codex-plan' ||
            plan.planId !== o.planId ||
            plan.phase !== 'completed'
          )
            throw new Error('Plan is no longer current')
          const later = events.slice(latestPlan + 1)
          if (later.some((event) => event.kind === 'user-message'))
            throw new Error('Plan is no longer current')
          const result = later.reverse().find((event) => event.kind === 'result')
          if (result?.kind !== 'result' || result.isError)
            throw new Error('Plan turn has not completed successfully')
          if (getSessionInfo(o.tabId)?.chatCollaboration !== 'plan')
            throw new Error('Plan mode is no longer active')
        }

        if (o.decision === 'keep-planning') {
          await recordCodexPlanDecision(o.tabId, {
            kind: 'codex-plan-decision',
            planId: o.planId,
            decision: 'keep-planning',
            phase: 'completed'
          })
          return { status: 'completed', chatCollaboration: 'plan' }
        }
        const messageId = existing?.messageId ?? o.messageId
        if (!messageId) throw new Error('Implementation message ID required')
        if (existing?.messageId && o.messageId && existing.messageId !== o.messageId)
          throw new Error('Plan approval already uses another message ID')
        if (!existing)
          await recordCodexPlanDecision(o.tabId, {
            kind: 'codex-plan-decision',
            planId: o.planId,
            decision: 'implement',
            messageId,
            phase: 'requested'
          })
        if (getSessionInfo(o.tabId)?.chatCollaboration !== 'default')
          await ops.setCollaboration({ ...o, chatCollaboration: 'default' })
        const delivery = await ops.send(o.tabId, {
          id: messageId,
          content: [{ type: 'text', text: 'Implement the plan.' }]
        })
        if (delivery.state === 'failed') throw new Error('Implementation message failed to queue')
        await recordCodexPlanDecision(o.tabId, {
          kind: 'codex-plan-decision',
          planId: o.planId,
          decision: 'implement',
          messageId,
          phase: 'completed'
        })
        return { status: 'completed', chatCollaboration: 'default', messageId }
      }),

    getFastMode: async (taskId: string, mode: string): Promise<boolean> => {
      if (!modeSupportsFastMode(mode)) return false
      const cfg = await data.readProviderConfig(taskId, mode)
      return cfg.chatFastMode ?? false
    },

    setFastMode: async (
      o: ChatCreateOpts & { chatFastMode: boolean }
    ): Promise<ChatSessionInfo> => {
      if (typeof o.chatFastMode !== 'boolean') {
        throw new Error(`Invalid chat fast mode: ${String(o.chatFastMode)}`)
      }
      if (!modeSupportsFastMode(o.mode)) {
        throw new Error(`Fast mode not supported for "${o.mode}"`)
      }
      // Pre-spawn: DB write + skeleton mutation. The next spawn reads it off
      // the skeleton when building the driver context.
      const liveState = getSessionTerminalState(o.tabId)
      if (liveState === 'not-spawned') {
        await data.writeChatFastMode(o.taskId, o.mode, o.chatFastMode)
        updateSessionChatFastMode(o.tabId, o.chatFastMode)
        const refreshed = getSessionInfo(o.tabId)
        if (refreshed) return refreshed
      }
      // Live session: kill+respawn (same pattern as setEffort).
      const created = await respawn(
        o.tabId,
        await buildHydrateOpts(data, o, {
          fresh: false,
          chatFastModeOverride: o.chatFastMode
        })
      )
      await data.writeChatFastMode(o.taskId, o.mode, o.chatFastMode)
      return created
    },

    // The three autocomplete scans read `cwd` and `~/.claude` on THIS machine:
    // refused on a hub with processes switched off (T-06), like the file scan below.
    listSkills: async (cwd: string): Promise<SkillInfo[]> => {
      assertHubLocalExecEnabled({ op: 'chat.skills' })
      return listSkills(cwd)
    },

    listCommands: async (cwd: string, opts?: { nested?: boolean }): Promise<CommandInfo[]> => {
      assertHubLocalExecEnabled({ op: 'chat.commands' })
      return listCommands(cwd, opts)
    },

    listAgents: async (cwd: string): Promise<AgentInfo[]> => {
      assertHubLocalExecEnabled({ op: 'chat.agents' })
      return listAgents(cwd)
    },

    listFiles: (cwd: string, query: string, limit?: number): Promise<FileMatch[]> =>
      listProjectFiles(cwd, query, limit ?? 50),

    bumpAutocompleteUsage: async (source: string, name: string): Promise<void> => {
      try {
        await data.bumpAutocompleteUsage(source, name)
      } catch (err) {
        console.error('[chat-handlers] bumpAutocompleteUsage failed:', err)
      }
    },

    getAutocompleteUsage: async (): Promise<UsageMap> => {
      try {
        return await data.getAutocompleteUsage()
      } catch (err) {
        console.error('[chat-handlers] getAutocompleteUsage failed:', err)
        return {}
      }
    },

    /** Last slash-command list the mode's CLI advertised in this task's project, or null. */
    getCliSnapshot: async (taskId: string, mode: string): Promise<CliCommandList | null> => {
      try {
        return await data.getCliSnapshot(taskId, mode)
      } catch (err) {
        console.error('[chat-handlers] getCliSnapshot failed:', err)
        return null
      }
    },

    /** A chat tab's saved draft + scroll anchor (null = nothing saved). */
    getTabState: (tabId: string, scope?: ChatTabStateScope): Promise<ChatTabState | null> =>
      data.getTabState(tabId, scope),
    /** Save a chat tab's draft (text + attached files); resolves its new revision. */
    saveTabDraft: (
      tabId: string,
      draft: ChatDraft,
      scope?: ChatTabStateScope
    ): Promise<{ rev: number } | null> => data.saveTabDraft(tabId, draft, scope),
    saveTabScroll: (
      tabId: string,
      anchor: ChatScrollAnchor,
      scope?: ChatTabStateScope
    ): Promise<void> => data.saveTabScroll(tabId, anchor, scope),

    /** The CLI's stored command descriptions + argument hints for the task's project (null = none). */
    getCliCommandDetails: async (
      taskId: string,
      mode: string
    ): Promise<CliCommandDetails | null> => {
      try {
        return await data.getCliCommandDetails(taskId, mode)
      } catch (err) {
        console.error('[chat-handlers] getCliCommandDetails failed:', err)
        return null
      }
    },

    /**
     * The models the mode offers. Claude: the fixed list. Codex: what its CLI
     * last reported for the task's project (`model/list`); [] until a Codex
     * process ran there once (the CLI's own default model applies).
     */
    getModels: async (taskId: string, mode: string): Promise<ChatModelInfo[]> => {
      if (!isCliListedMode(mode)) return modelsForMode(mode)
      try {
        return (await data.getCliModels(taskId, mode)) ?? []
      } catch (err) {
        console.error('[chat-handlers] getCliModels failed:', err)
        return []
      }
    }
  }
  return ops
}

export type ChatOps = ReturnType<typeof createChatOps>

/**
 * Register the chat IPC handlers. Builds the shared `ChatOps` + `ChatQueueOps`
 * (single source of truth) and wires `ipcMain.handle` delegations to them.
 * Returns the ops so the composition root can hand the SAME instances to the
 * tRPC `chat` router via `setChatDeps` (IPC + tRPC coexist until slice 5).
 */
export function registerChatHandlers(
  ipcMain: IpcMainLike,
  db: SlayzoneDb,
  opts: ChatHandlerOpts
): { ops: ChatOps; queueOps: ReturnType<typeof createChatQueueOps> } {
  const ops = createChatOps(opts)
  const queueOps = createChatQueueOps(db)
  registerChatQueueHandlers(ipcMain, queueOps)

  ipcMain.handle('chat:supports', (_, mode: string): boolean => ops.supports(mode))
  ipcMain.handle('chat:hydrate', (_, o: ChatCreateOpts) => ops.hydrate(o))
  ipcMain.handle('chat:start', (_, o: ChatCreateOpts) => ops.start(o))
  ipcMain.handle('chat:restart', (_, o: ChatCreateOpts) => ops.restart(o))
  ipcMain.handle('chat:send', (_, tabId: string, message: OutgoingUserMessage) =>
    ops.send(tabId, message)
  )
  ipcMain.handle(
    'chat:sendToolResult',
    (_, tabId: string, args: { toolUseId: string; content: string; isError?: boolean }) =>
      ops.sendToolResult(tabId, args)
  )
  ipcMain.handle(
    'chat:respondPermission',
    (
      _,
      tabId: string,
      args: { requestId: string; decision: PermissionDecision; optionId?: string }
    ) => ops.respondPermission(tabId, args)
  )
  ipcMain.handle('chat:interrupt', (_, o: ChatCreateOpts) => ops.interrupt(o))
  ipcMain.handle('chat:abortAndPop', (_, o: ChatCreateOpts) => ops.abortAndPop(o))
  ipcMain.handle('chat:kill', (_, tabId: string) => ops.kill(tabId))
  ipcMain.handle('chat:hibernate', (_, tabId: string) => ops.hibernate(tabId))
  ipcMain.handle('chat:remove', (_, tabId: string) => ops.remove(tabId))
  ipcMain.handle('chat:reset', (_, o: ChatCreateOpts) => ops.reset(o))
  ipcMain.handle('chat:getBufferSince', (_, tabId: string, afterSeq: number) =>
    ops.getBufferSince(tabId, afterSeq)
  )
  ipcMain.handle('chat:getInfo', (_, tabId: string) => ops.getInfo(tabId))
  ipcMain.handle('chat:inspectPermissions', (_, taskId: string, mode: string) =>
    ops.inspectPermissions(taskId, mode)
  )
  ipcMain.handle('chat:getMode', (_, taskId: string, mode: string) => ops.getMode(taskId, mode))
  ipcMain.handle('chat:getAutoEligibility', () => ops.getAutoEligibility())
  ipcMain.handle('chat:setMode', (_, o: ChatCreateOpts & { chatMode: string }) => ops.setMode(o))
  ipcMain.handle('chat:getModel', (_, taskId: string, mode: string) => ops.getModel(taskId, mode))
  ipcMain.handle('chat:setModel', (_, o: ChatCreateOpts & { chatModel: string }) => ops.setModel(o))
  ipcMain.handle('chat:getEffort', (_, taskId: string, mode: string) => ops.getEffort(taskId, mode))
  ipcMain.handle('chat:setEffort', (_, o: ChatCreateOpts & { chatEffort: ChatEffort }) =>
    ops.setEffort(o)
  )
  ipcMain.handle('chat:getCollaboration', (_, taskId: string, mode: string) =>
    ops.getCollaboration(taskId, mode)
  )
  ipcMain.handle(
    'chat:setCollaboration',
    (_, o: ChatCreateOpts & { chatCollaboration: ChatCollaborationMode }) => ops.setCollaboration(o)
  )
  ipcMain.handle('chat:getFastMode', (_, taskId: string, mode: string) =>
    ops.getFastMode(taskId, mode)
  )
  ipcMain.handle('chat:setFastMode', (_, o: ChatCreateOpts & { chatFastMode: boolean }) =>
    ops.setFastMode(o)
  )
  ipcMain.handle('chat:listSkills', (_, cwd: string) => ops.listSkills(cwd))
  ipcMain.handle('chat:listCommands', (_, cwd: string) => ops.listCommands(cwd))
  ipcMain.handle('chat:listAgents', (_, cwd: string) => ops.listAgents(cwd))
  ipcMain.handle('chat:listFiles', (_, cwd: string, query: string, limit?: number) =>
    ops.listFiles(cwd, query, limit)
  )
  ipcMain.handle('chat:bumpAutocompleteUsage', (_, source: string, name: string) =>
    ops.bumpAutocompleteUsage(source, name)
  )
  ipcMain.handle('chat:getAutocompleteUsage', () => ops.getAutocompleteUsage())

  return { ops, queueOps }
}

/** Call on app quit to reap child processes. */
export function shutdownChatTransports(opts?: ShutdownOptions): Promise<TransportShutdownResult> {
  return shutdownAll(opts)
}

/** Test/reset helper: kill chats without entering app-shutdown mode. */
export function killAllChatTransports(): void {
  killAll()
}
