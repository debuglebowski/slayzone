import type { TimelineRecordStore } from './chat-timeline-records'
import { readEffectiveSettingValue } from '@slayzone/settings-core/server'
import type { SlayzoneDb } from '@slayzone/platform'
import {
  LegacyChatStorageRetiredError,
  legacyChatTables
} from '@slayzone/platform/legacy-chat-tables'
import { createChatThreadStore, type ChatThreadStore } from '../chat-threads-store'
import { recordedProjectRoot, resolveTaskComputerId } from '@slayzone/computers/server'
import type { RecordConversationInput, TaskSessionStore } from './task-session-store'
import {
  persistChatEvent,
  loadChatEventsPage,
  chatEventsTailStart,
  getNextSeqForTab,
  clearChatEventsForTab,
  type ChatPageBudget,
  type StoredEventPage
} from '../chat-events-store'
import { clearChatQueue } from '../chat-queue-store'
import {
  clearTimeline,
  loadTimelineCheckpoint,
  loadTimelinePages,
  loadTimelineSummaries,
  saveTimeline,
  searchTimelinePages,
  type TimelineCheckpointRow,
  type TimelineWrite
} from '../chat-timeline-store'
import { buildMcpEnv, resolveRemoteMcpEnv } from '../mcp-env'
import { getRemoteMcpEnvProvider } from './pty-manager'
import type { AgentId, ChatPinnedMessage } from '@slayzone/terminal-contracts'
import { defaultChatModeSettingKey, resolveDefaultChatMode } from '@slayzone/terminal-contracts'
import {
  bumpAutocompleteUsage,
  getAutocompleteUsage,
  type UsageMap
} from '../autocomplete-usage-store'
import type { AgentEvent, ChatBlobChunk } from '@slayzone/terminal-contracts'
import type { ChatCollaborationMode } from '@slayzone/terminal-contracts'
import type { ChatModelInfo, CliCommandDetails, CliCommandList } from '@slayzone/terminal-contracts'
import {
  getChatCliCommandDetails,
  getChatCliModels,
  getChatCliSnapshot,
  saveChatCliCommandDetails,
  saveChatCliModels,
  saveChatCliSnapshot
} from '../chat-cli-snapshot-store'
import {
  userMessageAttachments,
  type ChatAttachment,
  type UserContentBlock
} from '@slayzone/terminal-contracts'
import type { AttachmentLookup } from './chat-attachment-guard'
import { getChatTabState, saveChatDraft, saveChatScroll } from '../chat-tab-state-store'
import type {
  ChatDraft,
  ChatScrollAnchor,
  ChatTabState,
  ChatTabStateScope
} from '@slayzone/terminal-contracts'

export interface ProviderConfigEntry {
  conversationId?: string | null
  /**
   * Chat-transport session id — its own field because chat and terminal are two
   * modes with their own current conversation. The CLI's store is the same: a
   * TUI session resumes under `claude -p --resume X` and the reverse (2.1.312,
   * chat-a check R1), which is what the chat ↔ terminal hand-off relies on.
   */
  chatConversationId?: string | null
  /** Owner of a conversation cached in the legacy per-provider entry. */
  chatConversationTabId?: string
  flags?: string | null
  /** Chat permission/runtime mode (Claude `ChatMode` / Codex runtime mode). */
  chatMode?: string | null
  /** Provider-specific chat model id (Claude alias / Codex model id). */
  chatModel?: string | null
  /** Reasoning effort level. `null`/missing = inherit provider default. */
  /** Claude: a `ChatEffort`; Codex: any effort its model lists. */
  chatEffort?: string | null
  /** Collaboration mode (Codex `plan`/`default`). `null`/missing = provider default. */
  chatCollaboration?: ChatCollaborationMode | null
  /** Codex Fast Mode (`serviceTier: 'fast'`). `undefined`/missing = off. */
  chatFastMode?: boolean
}

export type { RecordConversationInput }

/**
 * Every DB touchpoint of the terminal chat runtime, behind one injectable
 * seam. The chat handlers never touch `tasks` / `agents` /
 * `chat_events` / `chat_queue` / `autocomplete_usage` directly — they go
 * through this interface. The default implementation
 * (`createDbChatDataOps`) runs the exact SQL the handlers previously ran
 * inline; a future hub/computer split swaps in a remote implementation with
 * zero handler changes.
 */
/** The rows a user pinned in a tab's conversations (`ChatPinnedMessage`). */
export interface ChatPinnedMessageStore {
  /** The pins of provider conversation `conversationId` in tab `tabId`, oldest first. */
  list(tabId: string, conversationId: string): Promise<ChatPinnedMessage[]>
  /** Pin a row; pinning it again replaces its pin. */
  pin(tabId: string, pin: ChatPinnedMessage): Promise<void>
  /** Unpin a row (no-op when it is not pinned). */
  unpin(tabId: string, conversationId: string, key: string): Promise<void>
}

export interface ConversationPreview {
  messages: { role: 'user' | 'assistant'; text: string }[]
  truncated: boolean
}

export interface ChatDataOps {
  threads?: ChatThreadStore
  /** Absent: the storage has no pins (the legacy SQLite implementation). */
  pinnedMessages?: ChatPinnedMessageStore
  /** Read `provider_config.{mode}` off the task row. `{}` on missing/corrupt. */
  readProviderConfig(taskId: string, mode: string): Promise<ProviderConfigEntry>
  writeChatMode(taskId: string, mode: string, chatMode: string): Promise<void>
  writeChatModel(taskId: string, mode: string, chatModel: string): Promise<void>
  writeChatEffort(taskId: string, mode: string, chatEffort: string | null): Promise<void>
  writeChatCollaboration(
    taskId: string,
    mode: string,
    chatCollaboration: ChatCollaborationMode | null
  ): Promise<void>
  writeChatFastMode(taskId: string, mode: string, chatFastMode: boolean): Promise<void>
  clearChatConversationId(taskId: string, mode: string, tabId?: string): Promise<void>
  /** A bounded text preview retained on the chat's computer when its timeline is cleared. */
  saveConversationPreview?(tabId: string, mode: string, conversationId: string): Promise<void>
  readConversationPreview?(
    tabId: string,
    mode: string,
    conversationId: string
  ): Promise<ConversationPreview | null>
  /** `agents.default_flags` for a mode (PTY fallback flags). */
  getModeDefaultFlags(mode: string): Promise<string | null>
  /**
   * Chat mode for a task with no stored `chatMode`: the default for `taskId`'s
   * project (its own, else the hub's — Settings → a hub / a project) when valid,
   * else the built-in default.
   */
  getDefaultChatMode(mode: string, taskId?: string): Promise<string>
  /**
   * Raw hub setting (null when unset) — the chat model/effort defaults. With
   * `taskId`, that task's project's own value wins (plans/settings-by-scope.md).
   */
  readSetting(key: string, taskId?: string): Promise<string | null>
  /** Append to the task_conversations ledger (+ transition-slice dual-writes). */
  recordConversation(input: RecordConversationInput): Promise<void>
  /** Did this task run `conversationId` in `mode` (honored, not deleted)? */
  isHonoredConversation(taskId: string, mode: string, conversationId: string): Promise<boolean>
  /** The conversation `mode` resumes next for this task (the ledger's current). */
  getCurrentConversationId(taskId: string, mode: string, tabId?: string): Promise<string | null>
  /**
   * Monotonic `tasks.last_interaction_at` bump. Returns true when the row
   * changed (drives the `tasks:changed` renderer notify at the call site).
   */
  bumpLastInteraction(taskId: string, now: number): Promise<boolean>
  /** Insert-only; `'clash'` when a row already exists at that seq (never overwritten). */
  persistChatEvent(
    tabId: string,
    seq: number,
    event: AgentEvent,
    at?: number
  ): Promise<'inserted' | 'clash'>
  /** One bounded page of the saved events with `afterSeq < seq < beforeSeq` (`ChatEventPersistence.readPage`). */
  loadChatEventsPage(
    tabId: string,
    afterSeq: number,
    beforeSeq: number,
    budget: ChatPageBudget
  ): Promise<StoredEventPage>
  /** Seq of the `count`-th newest saved event; null when there are fewer (`ChatEventPersistence.tailStart`). */
  chatEventsTailStart(tabId: string, count: number): Promise<number | null>
  /**
   * RAW event → the form `persistChatEvent` takes (binary
   * payloads moved to the blob store, references in place). Absent: saved as is.
   */
  prepareChatEvent?(tabId: string, event: AgentEvent): AgentEvent | Promise<AgentEvent>
  /**
   * One bounded chunk of an out-of-line payload the tab's conversation pins (a blob
   * of another conversation is refused). Absent: no blob store here.
   */
  readChatEventBlob?(
    tabId: string,
    sha256: string,
    offset: number
  ): ChatBlobChunk | Promise<ChatBlobChunk>
  /** Original artifact references across this task’s tabs and forks, including reset tabs. */
  loadUserMessageContent?(taskId: string, ids: string[]): Promise<Map<string, UserContentBlock[]>>
  getNextSeqForTab(tabId: string): Promise<number>
  /** The tab's saved events — and the timeline projection derived from them. */
  clearChatEventsForTab(tabId: string): Promise<void>
  /** The hub's timeline projection (derived; `chat-timeline-store.ts`). */
  /** Raw computer-local records, fenced to the owner captured at projection open. */
  timelineRecords?(tabId: string): TimelineRecordStore
  loadTimelineCheckpoint(tabId: string): Promise<TimelineCheckpointRow | null>
  loadTimelinePages(
    tabId: string,
    pages: readonly number[]
  ): Promise<Array<{ page: number; rows: string }>>
  loadTimelineSummaries(tabId: string): Promise<Array<{ page: number; summary: string }>>
  saveTimeline(tabId: string, write: TimelineWrite): Promise<void>
  searchTimelinePages(tabId: string, needleLower: string): Promise<number[]>
  /** Throw the projection away (it is rebuilt from the events on the next open). */
  clearTimeline(tabId: string): Promise<void>
  /** Drop all queued messages for a tab. Returns the number removed. */
  clearChatQueue(tabId: string): Promise<number>
  /** MCP env vars for the chat subprocess (task/project ids, hook URL, …).
   *  Computer-aware: when the task resolves to a computer, the env is built for a
   *  REMOTE spawn (no loopback agent-hook URL — the computer overlays its own and
   *  relays over its authed ws), exactly as the pty ledger does. `computerId` null
   *  keeps today's loopback env. */
  buildMcpEnv(
    taskId: string,
    mode: string,
    computerId?: string | null
  ): Promise<Record<string, string>>
  /** Effective computer for this task, or null for the hub. Mirrors the pty spawn
   *  lookups' `resolveComputerId`; the default impl reads the tasks/projects rows. */
  resolveComputerId(taskId: string): Promise<string | null>
  /** Project this task belongs to, so the COMPUTER can resolve its own cwd.
   *  Mirrors the pty spawn lookups' `getTaskProjectId`. */
  getTaskProjectId(taskId: string): Promise<string | null>
  /** The project's folder on that computer as the hub knows it, or null.
   *  Mirrors the pty spawn lookups' `getProjectRoot`. */
  getProjectRoot(projectId: string, computerId: string): Promise<string | null>
  bumpAutocompleteUsage(source: string, name: string): Promise<void>
  getAutocompleteUsage(): Promise<UsageMap>
  /** Store the slash commands a chat CLI advertised, for the task's project + mode. */
  saveCliSnapshot(taskId: string, mode: string, list: CliCommandList): Promise<void>
  /** Store the CLI's command descriptions + argument hints, for the task's project + mode. */
  saveCliCommandDetails(taskId: string, mode: string, details: CliCommandDetails): Promise<void>
  /** Last stored slash-command list for the task's project + mode, or null. */
  getCliSnapshot(taskId: string, mode: string): Promise<CliCommandList | null>
  /** Stored command descriptions + argument hints for the task's project + mode, or null. */
  getCliCommandDetails(taskId: string, mode: string): Promise<CliCommandDetails | null>
  /** Store the models the CLI offers (Codex `model/list`), for the task's project + mode. */
  saveCliModels(taskId: string, mode: string, models: ChatModelInfo[]): Promise<void>
  /** Stored models for the task's project + mode, or null. */
  getCliModels(taskId: string, mode: string): Promise<ChatModelInfo[] | null>
  /** A chat tab's saved draft + scroll anchor, or null. */
  getTabState(tabId: string, scope?: ChatTabStateScope): Promise<ChatTabState | null>
  /** Save the draft; the new revision, or null when the tab is gone. */
  saveTabDraft(
    tabId: string,
    draft: ChatDraft,
    scope?: ChatTabStateScope
  ): Promise<{ rev: number } | null>
  saveTabScroll(tabId: string, anchor: ChatScrollAnchor, scope?: ChatTabStateScope): Promise<void>
  /** What the attachment gate reads (`chat-attachment-guard.ts`). */
  attachments: AttachmentLookup
}

/** The attachment gate's reads, over the local DB. */
export function createDbAttachmentLookup(db: SlayzoneDb): AttachmentLookup {
  return {
    tab: async (tabId) => {
      const row = await db.get<{ task_id: string; mode: string }>(
        `SELECT task_id, mode FROM terminal_tabs WHERE id = ?`,
        [tabId]
      )
      return row ? { taskId: row.task_id, mode: row.mode } : null
    },
    artifacts: async (ids) => {
      if (ids.length === 0) return new Map()
      const rows = await db.all<{ id: string; task_id: string; content_hash: string | null }>(
        `SELECT a.id, a.task_id, v.content_hash
           FROM task_artifacts a
           LEFT JOIN artifact_versions v ON v.id = a.current_version_id
          WHERE a.id IN (${ids.map(() => '?').join(',')})`,
        ids
      )
      return new Map(rows.map((r) => [r.id, { taskId: r.task_id, contentHash: r.content_hash }]))
    },
    queued: async (tabId, exceptId) => {
      // No legacy queue once every chat migrated (§9 Phase 8): nothing queued here.
      if (!(await legacyChatTables(db))) return []
      const rows = await db.all<{ id: string; content: string | null }>(
        `SELECT id, content FROM chat_queue WHERE tab_id = ? AND content IS NOT NULL`,
        [tabId]
      )
      const out: ChatAttachment[] = []
      for (const row of rows) {
        if (row.id === exceptId || !row.content) continue
        try {
          const content = JSON.parse(row.content) as unknown
          if (Array.isArray(content))
            out.push(...userMessageAttachments(content as UserContentBlock[]))
        } catch {
          /* corrupt row: nothing attached */
        }
      }
      return out
    },
    hasVersion: async (artifactId, contentHash) =>
      !!(await db.get(
        `SELECT 1 FROM artifact_versions WHERE artifact_id = ? AND content_hash = ? LIMIT 1`,
        [artifactId, contentHash]
      ))
  }
}

/**
 * Default local-DB implementation. Bodies are the exact SQL the chat handlers
 * ran inline before the ops split — behavior (incl. no-op write skips and
 * corrupt-JSON tolerance) is preserved verbatim. The conversation-ledger
 * append goes through the injected task-owned `taskStore`.
 */
/**
 * Set `provider_config[mode][key] = value` in ONE statement, so two writers of
 * different keys can never lose each other's write. Corrupt JSON (or a mode
 * entry that is not an object) is replaced by a fresh object, as before.
 */
const PATCH_PROVIDER_CONFIG_SQL = `UPDATE tasks SET provider_config = (
  SELECT json_set(
    json_set(cfg, ?, CASE WHEN json_type(cfg, ?) = 'object' THEN json(json_extract(cfg, ?)) ELSE json('{}') END),
    ?, json(?))
  FROM (SELECT CASE WHEN json_valid(provider_config) THEN provider_config ELSE '{}' END AS cfg)
) WHERE id = ?`

export function createDbChatDataOps(db: SlayzoneDb, taskStore: TaskSessionStore): ChatDataOps {
  /** The project a task belongs to (null: no task, or it is gone): its overrides apply. */
  const projectOfTask = async (taskId?: string): Promise<string | null> =>
    taskId
      ? ((
          await db.get<{ project_id: string }>('SELECT project_id FROM tasks WHERE id = ?', [
            taskId
          ])
        )?.project_id ?? null)
      : null
  /** The computer a task's chat runs on — the one holding its sessions (the one resolver, S5). */
  const ledgerComputer = (taskId: string): Promise<string | null> =>
    resolveTaskComputerId(db, taskId)
  const readEntry = async (taskId: string, mode: string): Promise<ProviderConfigEntry> => {
    const row = (await db.prepare('SELECT provider_config FROM tasks WHERE id = ?').get(taskId)) as
      | { provider_config: string | null }
      | undefined
    if (!row?.provider_config) return {}
    try {
      const parsed = JSON.parse(row.provider_config) as Record<string, ProviderConfigEntry> | null
      return parsed?.[mode] ?? {}
    } catch {
      return {}
    }
  }
  // Legacy chat ids were stored per task and mode. Give a stored id to one
  // tab only, preferring the original main tab where it exists.
  const legacyConversationTab = async (taskId: string, mode: string): Promise<string> =>
    (
      await db.get<{ id: string }>(
        `SELECT id FROM terminal_tabs WHERE task_id = ? AND mode = ?
       ORDER BY (id = ?) DESC, is_main DESC, position LIMIT 1`,
        [taskId, mode, taskId]
      )
    )?.id ?? taskId
  const patchProviderConfig = async (
    taskId: string,
    mode: string,
    key: keyof ProviderConfigEntry,
    value: unknown
  ): Promise<void> => {
    const modePath = `$.${JSON.stringify(mode)}`
    await db
      .prepare(PATCH_PROVIDER_CONFIG_SQL)
      .run(modePath, modePath, modePath, `${modePath}.${key}`, JSON.stringify(value), taskId)
  }
  return {
    threads: createChatThreadStore(db),
    readProviderConfig: async (taskId, mode) => {
      const row = (await db
        .prepare('SELECT provider_config FROM tasks WHERE id = ?')
        .get(taskId)) as { provider_config: string | null } | undefined
      if (!row?.provider_config) return {}
      try {
        const parsed = JSON.parse(row.provider_config) as Record<string, ProviderConfigEntry>
        return parsed?.[mode] ?? {}
      } catch {
        return {}
      }
    },

    // Each write skips when the value is already stored (turn-init re-syncs the
    // mode every turn), then patches ONE key in place — never a read-modify-write
    // of the whole JSON, which lost a concurrent write of another key.
    writeChatMode: async (taskId, mode, chatMode) => {
      const existing = await readEntry(taskId, mode)
      if (existing.chatMode === chatMode) return
      await patchProviderConfig(taskId, mode, 'chatMode', chatMode)
    },

    writeChatModel: async (taskId, mode, chatModel) => {
      const existing = await readEntry(taskId, mode)
      if (existing.chatModel === chatModel) return
      await patchProviderConfig(taskId, mode, 'chatModel', chatModel)
    },

    writeChatEffort: async (taskId, mode, chatEffort) => {
      const existing = await readEntry(taskId, mode)
      if ((existing.chatEffort ?? null) === chatEffort) return
      await patchProviderConfig(taskId, mode, 'chatEffort', chatEffort)
    },

    writeChatCollaboration: async (taskId, mode, chatCollaboration) => {
      const existing = await readEntry(taskId, mode)
      if ((existing.chatCollaboration ?? null) === chatCollaboration) return
      await patchProviderConfig(taskId, mode, 'chatCollaboration', chatCollaboration)
    },

    writeChatFastMode: async (taskId, mode, chatFastMode) => {
      const existing = await readEntry(taskId, mode)
      if ((existing.chatFastMode ?? false) === chatFastMode) return
      await patchProviderConfig(taskId, mode, 'chatFastMode', chatFastMode)
    },

    clearChatConversationId: async (taskId, mode, tabId) => {
      if (tabId && tabId !== (await legacyConversationTab(taskId, mode))) return
      const row = (await db
        .prepare('SELECT provider_config FROM tasks WHERE id = ?')
        .get(taskId)) as { provider_config: string | null } | undefined
      if (!row?.provider_config) return
      let cfg: Record<string, ProviderConfigEntry> = {}
      try {
        cfg = JSON.parse(row.provider_config) as Record<string, ProviderConfigEntry>
      } catch {
        return
      }
      const existing = cfg[mode]
      if (!existing?.chatConversationId) return
      await patchProviderConfig(taskId, mode, 'chatConversationId', null)
    },

    getModeDefaultFlags: async (mode) => {
      const row = (await db.prepare('SELECT default_flags FROM agents WHERE id = ?').get(mode)) as
        | { default_flags: string | null }
        | undefined
      return row?.default_flags ?? null
    },

    getDefaultChatMode: async (mode, taskId) => {
      const value = await readEffectiveSettingValue(
        db,
        defaultChatModeSettingKey(mode),
        await projectOfTask(taskId)
      )
      return resolveDefaultChatMode(mode, value)
    },

    readSetting: async (key, taskId) =>
      (await readEffectiveSettingValue(db, key, await projectOfTask(taskId))) || null,

    // The session ledger lives on the computer holding the task's sessions.
    recordConversation: async (input) =>
      taskStore.recordConversation(await ledgerComputer(input.taskId), input),

    isHonoredConversation: async (taskId, mode, conversationId) =>
      taskStore.isHonoredConversation(await ledgerComputer(taskId), taskId, mode, conversationId),

    getCurrentConversationId: async (taskId, mode, tabId) => {
      const current = await taskStore.getCurrentConversationId(
        await ledgerComputer(taskId),
        taskId,
        mode,
        tabId
      )
      if (current) return current
      if (tabId && tabId !== (await legacyConversationTab(taskId, mode))) return null
      return (await readEntry(taskId, mode)).chatConversationId ?? null
    },

    bumpLastInteraction: async (taskId, now) => {
      const res = await db
        .prepare(
          `UPDATE tasks SET last_interaction_at = ? WHERE id = ? AND (last_interaction_at IS NULL OR last_interaction_at < ?)`
        )
        .run(now, taskId, now)
      return res.changes > 0
    },

    persistChatEvent: async (tabId, seq, event, at) => {
      if (!(await legacyChatTables(db))) throw new LegacyChatStorageRetiredError('chat event')
      if (event.kind === 'user-message' && event.id) {
        const attachments = userMessageAttachments(event.content ?? [])
        if (attachments.length) {
          await db
            .prepare(`INSERT OR IGNORE INTO chat_attachment_messages (task_id, message_id, attachments)
            SELECT task_id, ?, ? FROM terminal_tabs WHERE id = ?`)
            .run(event.id, JSON.stringify(attachments), tabId)
        }
      }
      return persistChatEvent(db, tabId, seq, event, at)
    },

    loadChatEventsPage: (tabId, afterSeq, beforeSeq, budget) =>
      loadChatEventsPage(db, tabId, afterSeq, beforeSeq, budget),
    chatEventsTailStart: (tabId, count) => chatEventsTailStart(db, tabId, count),
    loadUserMessageContent: async (taskId, ids) => {
      const result = new Map<string, UserContentBlock[]>()
      if (ids.length === 0 || !(await legacyChatTables(db))) return result
      const archived = (await db
        .prepare(`SELECT message_id, attachments FROM chat_attachment_messages
        WHERE task_id = ? AND message_id IN (${ids.map(() => '?').join(',')})`)
        .all(taskId, ...ids)) as { message_id: string; attachments: string }[]
      for (const row of archived) {
        const attachments = JSON.parse(row.attachments) as ChatAttachment[]
        result.set(
          row.message_id,
          attachments.map((attachment) => ({ type: 'attachment', attachment }))
        )
      }
      return result
    },

    getNextSeqForTab: (tabId) => getNextSeqForTab(db, tabId),

    clearChatEventsForTab: async (tabId) => {
      if (!(await legacyChatTables(db))) return
      await clearChatEventsForTab(db, tabId)
      await db.prepare('DELETE FROM chat_workspace_changes WHERE tab_id=?').run(tabId)
      await db.prepare('DELETE FROM chat_legacy_tab_computers WHERE tab_id=?').run(tabId)
      // Derived from those events (a leftover would be refused anyway: its seq
      // is past the events).
      await clearTimeline(db, tabId)
    },

    loadTimelineCheckpoint: (tabId) => loadTimelineCheckpoint(db, tabId),
    loadTimelinePages: (tabId, pages) => loadTimelinePages(db, tabId, pages),
    loadTimelineSummaries: (tabId) => loadTimelineSummaries(db, tabId),
    saveTimeline: (tabId, write) => saveTimeline(db, tabId, write),
    searchTimelinePages: (tabId, needleLower) => searchTimelinePages(db, tabId, needleLower),
    clearTimeline: (tabId) => clearTimeline(db, tabId),

    clearChatQueue: (tabId) => clearChatQueue(db, tabId),

    buildMcpEnv: async (taskId, mode, computerId) => {
      // Mirrors the pty spawn path: a computer-routed session resolves a remote
      // target so the agent env omits the hub-loopback hook URL (the computer
      // overlays its own and relays over its authed ws). `computerId` null →
      // `resolveRemoteMcpEnv` short-circuits to null → today's loopback env.
      const remote = await resolveRemoteMcpEnv(getRemoteMcpEnvProvider(), {
        taskId,
        computerId: computerId ?? null,
        mode: mode as AgentId
      })
      return buildMcpEnv(db, taskId, mode as AgentId, undefined, remote)
    },

    // The ONE statement `resolveTaskComputerId` uses: a chat agent and a terminal agent
    // of the same task never land on different computers.
    resolveComputerId: (taskId) => resolveTaskComputerId(db, taskId),

    getTaskProjectId: async (taskId) => {
      const row = await db.get<{ project_id: string | null }>(
        `SELECT project_id FROM tasks WHERE id = ?`,
        [taskId]
      )
      return row?.project_id ?? null
    },

    getProjectRoot: (projectId, computerId) => recordedProjectRoot(db, projectId, computerId),

    bumpAutocompleteUsage: (source, name) => bumpAutocompleteUsage(db, source, name),

    getAutocompleteUsage: () => getAutocompleteUsage(db),

    saveCliSnapshot: (taskId, mode, list) => saveChatCliSnapshot(db, taskId, mode, list),

    saveCliCommandDetails: (taskId, mode, details) =>
      saveChatCliCommandDetails(db, taskId, mode, details),

    getCliSnapshot: (taskId, mode) => getChatCliSnapshot(db, taskId, mode),

    getCliCommandDetails: (taskId, mode) => getChatCliCommandDetails(db, taskId, mode),

    saveCliModels: (taskId, mode, models) => saveChatCliModels(db, taskId, mode, models),

    getCliModels: (taskId, mode) => getChatCliModels(db, taskId, mode),

    getTabState: (tabId) => getChatTabState(db, tabId),
    saveTabDraft: (tabId, draft) => saveChatDraft(db, tabId, draft),
    saveTabScroll: (tabId, anchor) => saveChatScroll(db, tabId, anchor),

    attachments: createDbAttachmentLookup(db)
  }
}
