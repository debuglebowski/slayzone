import { createContext, useContext } from 'react'
import type { AgentMode } from '@slayzone/ui'
import type {
  ChatTextDetailReader,
  ChatToolDetailReader
} from '@slayzone/terminal/chat-tool-details'
import type { ChatPrompt, TimelineRows } from '@slayzone/terminal/client'
import {
  chatProviderForMode,
  type ChatProviderInfo,
  type PermissionDecision,
  type ChatThread
} from '@slayzone/terminal-contracts'
import type { ConversationActionsView } from './useConversationActions'
import type { PinnedMessagesView } from './usePinnedMessages'
import type { DiffLineComment } from './diff-comments/format'
import type { HistoryGap } from './HistoryGapRow'

export interface ChatViewState {
  readToolDetail?: ChatToolDetailReader
  readTextDetail?: ChatTextDetailReader
  /**
   * Monotonic counter. When it increments, all expandable items should reset to collapsed.
   * Items close when it CHANGES (state adjusted during render), never on mount —
   * so an item's own default (e.g. errored / `defaultOpen` tool cards) holds.
   */
  collapseSignal: number
  /** When true, timeline filters down to user messages + final assistant reply per turn. */
  finalOnly: boolean
  /** When true, file-edit tool cards (Edit/Write/MultiEdit/NotebookEdit) start expanded. */
  fileEditsOpenByDefault: boolean
  /** When true, the per-turn meta footer (duration, cost, turn count) is shown. */
  showMessageMeta: boolean
  /** False: a turn's Artifacts toggle starts closed (open by default). */
  expandArtifacts?: boolean
  /**
   * Search highlight metadata. When `query` is non-empty, plain-text renderers
   * (UserMessage, ThinkingBlock, StderrBlock, ResultFooter expanded text, tool
   * inputs/outputs) wrap matches in `<mark>` so users see every hit, not just
   * the active item.
   */
  search: {
    query: string
    caseSensitive: boolean
  }
  /**
   * Who the chat talks to: how its text names the agent ("Ask Codex…",
   * "Claude is waiting…"). Read it with `useChatProvider` (absent: Claude Code).
   */
  provider?: ChatProviderInfo
  /**
   * Switch the chat's permission mode. Wired by ChatPanel to `useChatMode`'s
   * handleModeChange.
   */
  setChatMode?: (next: AgentMode) => Promise<void>
  /**
   * Send a user message into the chat session (plan approval's "approve with
   * this feedback" sends the feedback this way).
   */
  sendMessage?: (text: string) => void
  /** Append a quoted answer to the composer without sending it. */
  quoteReply?: (text: string) => void
  threads?: {
    threads: ChatThread[]
    start: (answerId: string, sourceMessageId: string) => void
    open: (thread: ChatThread) => void
  }
  /** Pin / unpin rows of the conversation on screen (absent: nothing to pin yet). */
  pinnedMessages?: PinnedMessagesView
  /** Send a failed user message again (same id). */
  retryMessage?: (id: string) => void
  /** Start the agent again (the start-failure card's Retry). */
  restartAgent?: () => void
  /** `restartAgent` is running: Retry is busy until the agent is up (or failed again). */
  restartingAgent?: boolean
  /**
   * The task's worktree folder is gone (`cwd-missing`): unlink it from the task, then
   * start the agent in the project folder. Deletes nothing.
   */
  unlinkWorktree?: () => void
  /**
   * The start was refused because the terminal runs this conversation: stop
   * the terminal and start here (the card's "Continue here").
   */
  takeOver?: () => void
  /**
   * Resolve a pending `tool_use_id` with a `tool_result` content block.
   * Returns false when the adapter lacks a structured-input channel.
   */
  sendToolResult?: (args: {
    toolUseId: string
    content: string
    isError?: boolean
  }) => Promise<boolean>
  /**
   * The provider answers prompts from prompt cards (`ChatCapabilities.promptCards`).
   * Off: no dock, no prompt status on cards (Codex keeps today's behavior).
   */
  promptCards?: boolean
  /** The agent's questions to the user with their state, oldest first (`chat-prompts.ts`). */
  prompts?: ChatPrompt[]
  /** Request ids whose answer is on its way to the server. */
  submittingPrompts?: ReadonlySet<string>
  /**
   * Answer a pending prompt with a wire decision; `optionId` names the row
   * picked. Resolves false when the request is no longer pending.
   */
  respondPermission?: (args: {
    requestId: string
    decision: PermissionDecision
    optionId?: string
  }) => Promise<boolean>
  /** The account has auto mode and opted in (prompt rows offer "switch to auto mode"). */
  autoModeAvailable?: boolean
  /** The session's permission mode (`AgentMode`); bypass hides "switch to auto mode". */
  permissionMode?: string
  /** The session's working directory (rows that name it). */
  cwd?: string
  /**
   * Full flat timeline + parent→children index, exposed so SubAgentRow can
   * render the items emitted while it ran (parentToolUseId === toolUseId).
   * Empty defaults are safe for harnesses that don't construct sub-agents.
   * `undefined` = a row not loaded here (paged history).
   */
  timeline: Readonly<TimelineRows>
  childIndex: Map<string, number[]>
  /** The agent is on a turn now (rows that show "still going" read it; absent: not). */
  inFlight?: boolean
  /**
   * Cmd+Click on URL → in-app slay browser. Mirrors terminal pane wiring.
   * Cmd+Shift+Click always goes external regardless. Bare click does nothing.
   * Falls back to `shell.openExternal` when undefined.
   */
  onOpenUrl?: (url: string) => void
  /**
   * Cmd+Click on file path → editor pane. Falls back to `shell.openPath`.
   */
  onOpenFile?: (filePath: string, line?: number, col?: number) => void
  onOpenArtifact?: (artifactId: string) => void
  /** The task the chat belongs to (its artifacts show inline under the turns that made them). */
  taskId?: string
  /** Edit / rewind on user messages, fork on assistant answers (absent: the provider can't). */
  conversation?: ConversationActionsView
  /** Folds of `conversation-branch` items: open (shown) or not. */
  branches?: { isOpen: (id: string) => boolean; toggle: (id: string) => void }
  /** The files-changed panel (absent: the provider has none); `path` = the file to show. */
  filesPanel?: { open: (path?: string, captureId?: string) => void }
  /** A comment on a diff line goes into the composer (absent: the provider takes none). */
  addDiffComment?: (comment: DiffLineComment) => void
  /** Paged history: a placeholder for rows not loaded is in view at row `row` (load there). */
  history?: {
    onGapVisible: (gap: HistoryGap, row: number) => void
    /** Rows a component needs that are not loaded: load them. */
    loadRows: (rows: readonly number[]) => void
  }
}

/** What a chat view without a provider value sees (harnesses, previews). */
export const defaultChatView: ChatViewState = {
  collapseSignal: 0,
  finalOnly: false,
  fileEditsOpenByDefault: true,
  showMessageMeta: true,
  search: { query: '', caseSensitive: false },
  timeline: [],
  childIndex: new Map()
}

export const ChatViewContext = createContext<ChatViewState>(defaultChatView)

export function useChatView(): ChatViewState {
  return useContext(ChatViewContext)
}

const DEFAULT_PROVIDER = chatProviderForMode('claude-chat')

/** Who the chat talks to (Claude Code when the view doesn't say). */
export function useChatProvider(): ChatProviderInfo {
  return useContext(ChatViewContext).provider ?? DEFAULT_PROVIDER
}
