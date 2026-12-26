import type {
  ChatResultCopyRef,
  ChatTextBlockRef,
  ChatToolDetailRef
} from '@slayzone/terminal-contracts'
import { PersistentIndex } from './persistent-index'
import type {
  AgentEvent,
  AgentPlanStep,
  BackgroundNotificationEvent,
  ChatAttachment,
  CliCommandDetails,
  CliCommandList,
  CommandTaskStatus,
  UserContentBlock,
  HookEffect,
  ModelUsage,
  TokenUsage,
  ToolCallEvent,
  ToolResultEvent
} from '@slayzone/terminal-contracts'
import type { SessionMoveStopped, WorkspaceChangesEvent } from '@slayzone/terminal-contracts'
import {
  cliCommandDetailsFromList,
  cliCommandListFromTurnInit,
  conversationAttachmentBytes,
  sameCliCommandList,
  userMessageAttachments,
  type BudgetEntry
} from '@slayzone/terminal-contracts'
import {
  applyPromptEvent,
  expirePendingPrompts,
  expirePrompt,
  hasPendingPrompt,
  initialPromptState,
  promptIndexProblems,
  type ChatPrompt
} from './chat-prompts'
import { turnFilesChangedRow, type TurnFileChange } from './turn-file-changes'
import {
  endedSubAgentPhase,
  isAsyncAgentLaunch,
  normalizeSubAgentPhase
} from './sub-agent-lifecycle'
import { firstUnloaded, rowAt, rowAtIfAny, RowsNotLoaded, type TimelineRows } from './timeline-rows'

export { RowsNotLoaded, firstUnloaded, type TimelineRows } from './timeline-rows'
import {
  appended,
  beginReducerCall,
  endReducerCall,
  owning,
  writable,
  writableMap
} from './replay-batch'
import {
  applyScheduleEvent,
  clearSchedules,
  EMPTY_SCHEDULE_BOOK,
  scheduleForPrompt,
  type ScheduleBook
} from './agent-schedules'
import {
  extractBgShellSpawn,
  extractShellIdFromSpawnResult,
  extractBashOutputCall,
  extractKillShellCall,
  extractBashOutputResult
} from '@slayzone/terminal-contracts'

/**
 * Render-ready item produced by the reducer. Tool calls are pre-paired with results.
 *
 * `parentToolUseId` links items emitted by a sub-agent (Task tool) back to that
 * sub-agent's tool_use_id. Items with this set live in the flat `timeline` array
 * but are rendered nested inside their parent SubAgentRow, not at the chat root.
 */
/** Where a user message is on its way to the agent (see `UserMessageDeliveryEvent`). */
export type UserDeliveryState =
  | 'queued'
  | 'sending'
  | 'delivered'
  | 'answered'
  | 'failed'
  | 'cancelled'

export type TimelineItem =
  | (WorkspaceChangesEvent & { id: string; timestamp: number; parentToolUseId?: undefined })
  | {
      kind: 'user-text'
      text: string
      timestamp: number
      parentToolUseId?: string
      optimistic?: boolean
      /** Outbox id (absent on messages from before the outbox). */
      id?: string
      /** Delivery state; absent on messages from before the outbox. */
      delivery?: UserDeliveryState
      /** Why it failed (`delivery: 'failed'`). */
      deliveryError?: string
      /** Files attached to the message (absent when none). */
      attachments?: ChatAttachment[]
      /** Taken into the agent's running turn ("Send now"): the turn goes on after it. */
      joinsTurn?: true
    }
  /** A turn that failed without a reply: the CLI's own error text (auth, API, …). */
  | { kind: 'turn-error'; text: string; timestamp: number; parentToolUseId?: string }
  /** The agent could not be started (not installed, refused, …) — with a fix. */
  | {
      kind: 'agent-problem'
      code: string
      message: string
      binary?: string
      /** The folder that is gone (`cwd-missing`). */
      path?: string
      /** How many starts failed this way in a row (absent = 1): one card, not a stack. */
      attempts?: number
      timestamp: number
      parentToolUseId?: string
      /** The agent started after it (a retry, a restart): no longer a problem. */
      resolved?: true
    }
  | {
      kind: 'text'
      role: 'assistant'
      messageId: string
      text: string
      textDetail?: ChatTextBlockRef
      /** n-th text block of its message (0-based): with `messageId`, the row's key. */
      blockOrdinal?: number
      /** Still streaming (see `StreamState`); undefined once the block is final. */
      stream?: StreamState
      timestamp: number
      parentToolUseId?: string
    }
  | {
      kind: 'thinking'
      messageId: string
      text: string
      hasSignature: boolean
      /** Historical text deferred by the device's wire display settings. */
      textDetail?: ChatTextBlockRef
      /** n-th thinking block of its message (0-based). */
      blockOrdinal?: number
      stream?: StreamState
      timestamp: number
      parentToolUseId?: string
    }
  | {
      kind: 'tool'
      invocation: ToolInvocation
      /** The call's input is still streaming (its live block's `json`); undefined once final. */
      inputStreaming?: true
      timestamp: number
      parentToolUseId?: string
    }
  | {
      kind: 'session-start'
      sessionId: string
      model: string
      cwd: string
      tools: string[]
      timestamp: number
      parentToolUseId?: string
    }
  | {
      kind: 'result'
      model?: string | null
      tokenUsage?: { inputTokens: number; outputTokens: number }
      subtype: string
      isError: boolean
      durationMs: number
      totalCostUsd: number
      numTurns: number
      text: string | null
      /**
       * This turn's cost. `totalCostUsd` is the CLI's running session total, so
       * a provider that reports per-model accounting gets the delta to the
       * previous result; otherwise it equals `totalCostUsd`. Absent when the
       * provider reported no cost (no accounting, total 0 — Codex): no `$0`.
       */
      turnCostUsd?: number
      /** Concatenated assistant-text from this turn, for the footer Copy button. */
      copyText: string | null
      copyDetail?: ChatResultCopyRef
      copySources?: Array<string | ChatTextBlockRef>
      timestamp: number
      parentToolUseId?: string
    }
  | {
      /** The CLI compacted the conversation (divider), or a compaction failed. */
      kind: 'compaction'
      outcome: 'compacted' | 'failed'
      trigger?: 'manual' | 'auto'
      /** Context tokens before compaction. */
      preTokens?: number
      error?: string
      timestamp: number
      parentToolUseId?: string
    }
  | {
      /** Output of a slash command the CLI ran locally (`/context`, `/usage`, …). */
      kind: 'command-output'
      id: string
      command: string | null
      text: string
      /** The command failed; `text` is the reason. */
      isError?: boolean
      timestamp: number
      parentToolUseId?: string
    }
  | {
      /** A hook run that blocked, failed, timed out, stopped the agent, or added context. */
      kind: 'hook'
      hookId: string
      hookName: string
      hookEvent: string
      effect: HookEffect
      audience: 'agent' | 'user'
      text: string
      exitCode?: number
      timestamp: number
      parentToolUseId?: string
      /**
       * The tool call (id) this block stopped, when its card shows the block
       * (`ToolInvocation.blockedBy`): the row is then not shown on its own.
       */
      foldedInto?: string
    }
  | {
      /**
       * A notice for the user: the CLI's (e.g. a hook's `systemMessage`), or the
       * transport's own (`code`: resume fallback, watchdog stop, untested CLI).
       */
      kind: 'notice'
      id: string
      level: string
      text: string
      code?: string
      timestamp: number
      parentToolUseId?: string
    }
  | {
      /**
       * One retry loop of an API request: every attempt of the loop updates
       * this one row (the latest attempt's numbers), never a row per attempt.
       */
      kind: 'api-retry'
      /** The latest attempt (1-based). */
      attempt: number
      maxRetries: number
      /** How long after `timestamp` the latest attempt is retried. */
      delayMs: number
      /** The latest failure's category (`ApiRetryEvent.error`). */
      error: string
      /** The latest failure's HTTP status; null = no response; absent = not recorded. */
      errorStatus?: number | null
      /** When the latest attempt was announced. */
      timestamp: number
      /** When the loop's first retry was announced. */
      firstTimestamp: number
      parentToolUseId?: string
    }
  | { kind: 'rate-limit'; status: string; timestamp: number; parentToolUseId?: string }
  | {
      kind: 'sub-agent'
      /** Pairs enrichment events + the outer Task tool-result to one row. */
      toolUseId: string
      /**
       * Semantic state. `'in-flight'` while any `task_*` system event is the
       * latest signal; flips to `'completed'`/`'failed'` when the outer Task
       * tool's `tool-result` arrives, or a `task_notification` reports an end
       * (or on interrupt / process-exit heal). A background run's tool-result
       * only says it launched: its notification (or its process ending) closes
       * it. Decouples UI from SDK subtype strings.
       */
      phase: 'in-flight' | 'completed' | 'failed'
      /** Runs in the background: it outlives its turn, not its process. */
      backgrounded?: true
      /**
       * The turn that started it (`turnsClosed` while that turn ran); absent
       * when none ran (a Codex child's own child, spawned between turns).
       */
      spawnedInTurn?: number
      description?: string
      status?: string
      summary?: string
      durationMs?: number
      toolUses?: number
      totalTokens?: number
      timestamp: number
      parentToolUseId?: string
    }
  | { kind: 'stderr'; text: string; timestamp: number; parentToolUseId?: string }
  | {
      /**
       * The conversation changed shape here (rewind, fork, switch). Nothing is
       * removed: the items `[hiddenFrom, hiddenFrom + hiddenCount)` are what the
       * conversation no longer holds, folded behind this divider by the display.
       */
      kind: 'conversation-branch'
      /** Stable within this timeline (its index when it was added). */
      id: string
      /** `fork-failed`: a `forked` row the CLI refused — it folds nothing. */
      reason: 'rewound' | 'forked' | 'switched' | 'fork-failed'
      hiddenFrom: number
      hiddenCount: number
      timestamp: number
      source?: 'sessions' | 'terminal'
      title?: string
      parentToolUseId?: string
    }
  | {
      /**
       * The agent opened the turn that follows because background work told it
       * something (Claude Code answers it with a turn of its own): these
       * background sub-agents ended, and / or these notifications arrived (a
       * Monitor event, a background command's end), and / or a schedule it set
       * ran its prompt. The reply below is about them.
       */
      kind: 'turn-trigger'
      subAgents: TurnTriggerSubAgent[]
      /** Absent: none (or only the named sub-agents' own). */
      notifications?: TurnTriggerNotification[]
      /** Schedules the agent set that ran their prompt (absent: none). */
      schedules?: TurnTriggerSchedule[]
      timestamp: number
      parentToolUseId?: undefined
    }
  | {
      kind: 'interrupted'
      timestamp: number
      parentToolUseId?: string
      /** Why the turn ended without a reply; absent = unspecified interruption. */
      reason?: 'already-in-conversation' | 'watchdog' | 'stop-request'
      /**
       * A later marker closes the same user turn (a Stop the CLI never saw, then
       * the message ran and was stopped again): this one is not shown.
       */
      superseded?: true
    }
  | {
      kind: 'plan'
      steps: AgentPlanStep[]
      explanation?: string
      timestamp: number
      parentToolUseId?: string
    }
  | {
      kind: 'codex-plan'
      planId: string
      turnId: string
      text: string
      phase: 'streaming' | 'completed'
      timestamp: number
      parentToolUseId?: string
    }
  | {
      kind: 'codex-plan-decision'
      planId: string
      decision: 'implement' | 'keep-planning'
      messageId?: string
      phase: 'requested' | 'completed'
      timestamp: number
      parentToolUseId?: string
    }
  | { kind: 'unknown'; reason: string; timestamp: number; parentToolUseId?: string }
  | {
      /** End of a turn: the files the agent's file tools changed in it (`withTurnFilesChanged`). */
      kind: 'files-changed'
      /** `files:<id of the turn's last file tool call>` — the row's key. */
      id: string
      files: TurnFileChange[]
      /** Shell commands the turn ran: files they changed can't be seen from the stream. */
      shellCommands: number
      timestamp: number
      parentToolUseId?: string
    }
  | {
      /**
       * DISPLAY-ONLY — the reducer never makes one: rows `from`..`to`
       * (exclusive) not loaded here (paged history), shown as one placeholder
       * of about `rows` root rows; scrolled to, they load.
       */
      kind: 'history-gap'
      from: number
      to: number
      rows: number
      timestamp: number
      parentToolUseId?: undefined
    }

/**
 * Where a streamed text/thinking row is:
 *   - `open` — deltas still arrive; its text so far is its live block (`liveBlockOf`);
 *   - `closed` — the block ended (its live text is now `text`) but the provider's
 *     saved block event has not replaced it yet (Codex sends it after the stop).
 * The saved block event finalizes the row in place (same index, same key).
 */
export type StreamState = 'open' | 'closed'

/** What streams into one row: text/thinking so far, or a tool call's input JSON so far. */
export interface LiveBlock {
  /** The row's key (`streamKeyOf`). */
  key: string
  text: string
  json: string
}

/**
 * The blocks streaming right now — normally one (a stream's blocks come one
 * after another). Replaced, never mutated: a delta copies this tiny array.
 */
export type LiveBlocks = readonly LiveBlock[]

/** The live block of the row keyed `key`, when that row streams. */
export function liveBlockOf(live: LiveBlocks, key: string | undefined): LiveBlock | undefined {
  if (!key) return undefined
  for (const block of live) if (block.key === key) return block
  return undefined
}

/** A command the agent runs as a CLI task (Bash, Monitor), as its card shows it. */
export interface CommandTaskView {
  taskId: string
  status: CommandTaskStatus
  /** Runs in the background (its tool call already returned). */
  backgrounded: boolean
  description?: string
  /** Host clock (ms). */
  startedAt?: number
  endedAt?: number
  /** A background command's output, read from the CLI once it ended (last 8 KiB). */
  finalOutput?: { output: string; totalBytes: number; truncated: boolean }
}

export interface ToolInvocation {
  id: string
  name: string
  input: unknown
  status: 'pending' | 'done' | 'error' | 'denied'
  /** Wire-only metadata for an omitted body. Persisted projection rows are full. */
  toolDetail?: ChatToolDetailRef
  toolPreview?: {
    input?: true
    hidden?: true
    editCount?: number
    files?: Array<{
      path: string
      additions: number | null
      deletions: number | null
      created: boolean
    }>
    /** The artifacts a shell call created, read before its output was compacted (`artifactRefsOf`). */
    artifacts?: Array<{ ref: string; title: string }>
  }
  result?: { rawContent: unknown; structured: unknown; isError: boolean }
  /** The background shell this poll or kill call addressed. */
  shellPoll?: { spawnToolUseId: string; spawnedAt: number; spawnId: string | null; kill: boolean }
  /** Set once the CLI reports the call's command as a task (plan 3.9). */
  task?: CommandTaskView
  /**
   * True when the SDK denied the tool call due to permission policy. Sourced
   * from `result.permissionDenials` (authoritative — the closing `result`
   * event lists every tool the SDK refused this turn). Distinct from generic
   * errors: denial means the tool never ran.
   */
  denied?: boolean
  /**
   * A PreToolUse hook blocked the call: its reason, shown on the card. (The
   * CLI puts it in the call's error result too; the hook's own row is folded.)
   */
  blockedBy?: { hookId: string; hookName: string; text: string; audience: 'agent' | 'user' }
}

export interface OpenBlock {
  /**
   * Index into `timeline` where this block's item lives, or -1 if the item hasn't been
   * materialized yet. A text block defers its row to the first non-empty delta (no
   * empty placeholders); a thinking block shows at once ("Thinking…" + timer).
   */
  timelineIndex: number
  blockType: 'text' | 'thinking' | 'tool_use'
  /** Only for tool_use — remembered so we can link a deferred item to `toolIndex`. */
  toolUseId?: string
  toolName?: string
  messageId?: string
  /** Key of the row's live block in `state.live`, once the row exists. */
  liveKey?: string
}

/** Context size + cost of the session, derived from what the provider reports. */
export interface SessionUsage {
  /**
   * Prompt size (input + cache read + cache creation) of the latest
   * main-thread API call. Null when none was reported yet or right after a
   * compaction (the next call reports the new size).
   */
  contextTokens: number | null
  /** Context window of the session's model; null when not reported. */
  contextWindow: number | null
  /** Sum of per-turn costs; null until a result reports per-model accounting. */
  sessionCostUsd: number | null
  /** The latest result's cumulative `totalCostUsd` — base for the next turn's delta. */
  lastTotalCostUsd: number
}

export type BgShellStatus = 'pending' | 'running' | 'completed' | 'killed' | 'failed' | 'unknown'

export interface BgShell {
  /** tool_use_id of the original Bash spawn (`run_in_background: true`). Stable key. */
  spawnToolUseId: string
  /** Claude-assigned shell id (e.g. `bash_1`). Null until spawn's tool_result arrives. */
  shellId: string | null
  command: string
  description?: string
  status: BgShellStatus
  exitCode: number | null
  /** Wall-clock ms when the spawn tool-call entered the timeline. */
  spawnedAt: number
  /** Wall-clock ms of the most recent BashOutput poll, or null. */
  lastPolledAt: number | null
  /** Most recent stdout/stderr chunks observed via BashOutput. Truncated by caller if large. */
  latestStdout: string
  latestStderr: string
  /**
   * Opaque `spawnId` of the OS subprocess that owned this bg shell at spawn
   * time, or null when the spawning process never emitted a `session-spawn`
   * (legacy persisted history before the spawn-token landed). On any new
   * `session-spawn` with a different id, active shells from prior spawnIds
   * are flipped to 'unknown' — bg shells are children of the OS process, so
   * they cannot outlive it.
   */
  spawnedInSpawnId: string | null
  /**
   * `turnsClosed` when the job started while a turn was open, null when no turn
   * was (a job found at resume). Until that turn closes, the job is its own
   * running work — not a background job ({@link selectBackgroundJobs}).
   */
  spawnedInTurn: number | null
}

/** Waiting for rows: what to load, and the actions to apply once they are in. */
export interface ChatTimelineStall {
  /** The row that was needed. */
  need: number
  /** Every action given since, in order (the first is the one that stopped). */
  queue: QueuedAction[]
}

export interface ChatTimelineState {
  timeline: TimelineRows
  /** tool_use_id → index into `timeline` for paired mutation. */
  /** Tool call id → its row. Persistent: a new version per call, no full copy. */
  toolIndex: PersistentIndex<number>
  /** Host capture ID → its row; avoids scanning unloaded history on every new turn. */
  workspaceIndex: PersistentIndex<number>
  /** Sub-agent tool_use_id → timeline index. Lets `notification` merge into the row started by `task_started`. */
  subAgentIndex: Map<string, number>
  /**
   * Parent sub-agent tool_use_id → ordered list of timeline indices for items
   * emitted while that sub-agent ran. Built incrementally during reducer
   * insertion so replay rebuilds it deterministically. Read by SubAgentRow to
   * render nested children when expanded.
   */
  childIndex: Map<string, number[]>
  /** True once first turn-init seen. Subsequent turn-inits are treated as turn boundaries (ignored in timeline). */
  sessionStarted: boolean
  sessionId: string | null
  model: string | null
  lastResult: Extract<TimelineItem, { kind: 'result' }> | null
  sessionEnded: boolean
  /**
   * The server's latest turn status (`turn-status`, live only). When it is
   * authoritative it, not the transcript, says whether the turn is open.
   */
  turnStatus: Extract<AgentEvent, { kind: 'turn-status' }> | null
  exitCode: number | null
  exitSignal: string | null
  /** Monotonic count of user messages sent since session start. Drives inFlight. */
  userMessagesSent: number
  /** Count of 'result' events received. */
  resultCount: number
  /** Message id currently streaming (between stream-message-start and stream-message-stop). */
  currentStreamMessageId: string | null
  /** blockIndex → OpenBlock for the currently streaming message. Cleared at message-stop. */
  openBlocks: Map<number, OpenBlock>
  /**
   * What is streaming right now, by row key. A delta changes only this — never
   * `timeline` — so it re-renders the one row that reads it (see `LiveBlocks`).
   */
  live: LiveBlocks
  /** Latest snapshot by tool_use_id for running tasks or tasks without a tool row yet. */
  commandTasks: Map<string, CommandTaskView>
  /**
   * Live permission mode reported by the running subprocess. Sourced from
   * `turn-init.permissionMode` (one per session start / kill+respawn).
   * Subprocess is the source of truth — DB caches it via main-side persistence.
   * Raw CLI value: 'plan' | 'acceptEdits' | 'auto' | 'bypassPermissions' | 'default' | 'dontAsk'.
   */
  permissionMode: string | null
  /**
   * Background shells spawned via the Bash tool with `run_in_background: true`.
   * Keyed by the SPAWN tool_use_id (stable across the lifecycle); shell_id is
   * filled in on the spawn's tool_result. Order of insertion is preserved by
   * `bgShellOrder` so the UI can render newest-first or oldest-first cheaply.
   */
  bgShells: Map<string, BgShell>
  bgShellOrder: string[]
  /**
   * Schedules the agent set in its process (Claude Code `CronCreate`), read
   * from its tool calls (`agent-schedules.ts`). They die with the process: a
   * `process-exit` or another process's `session-spawn` clears them.
   */
  schedules: ScheduleBook
  /**
   * Opaque id of the most recent OS subprocess that emitted a `session-spawn`
   * event. Used to scope bg shells to the lifetime of the spawning OS process
   * — bg shells inherit this id at creation; a new `session-spawn` with a
   * different id invalidates any active shells from prior spawns. Null until
   * the first `session-spawn` arrives (legacy buffers without the event).
   */
  currentSpawnId: string | null
  /**
   * True when the session has never spawned a subprocess in this tab's
   * lifetime (lazy-mount or post-reset state). Flipped to false on the first
   * `session-spawn` event — i.e. the kernel has started a real process.
   * Distinct from `sessionEnded` which marks an exited process: `notStarted`
   * is "never began", `sessionEnded` is "ran and then died". Drives the
   * ChatPanel indicator so a fresh tab with persisted history doesn't show
   * "Session ended, click to restart" — there's nothing to restart yet.
   */
  notStarted: boolean
  /**
   * Latest CLI-advertised slash command list (Claude only); null when never
   * reported. Same reference while the content is unchanged, so consumers can
   * memoize on it.
   */
  cliCommands: CliCommandList | null
  /**
   * Description + argument hint per CLI command, from the CLI's `initialize`
   * reply (live only — a reload gets them from the stored snapshot). Describes
   * the CLI, not the conversation, so a new conversation keeps them.
   */
  cliCommandDetails: CliCommandDetails | null
  /**
   * The effort the CLI runs when none is chosen (`cli-effort`: its own config,
   * else the model's default). Live only; describes the CLI, so a new
   * conversation keeps it. Null: not reported (yet).
   */
  cliEffort: string | null
  /** True between a compaction start and its outcome (or the turn's end). */
  compacting: boolean
  usage: SessionUsage
  /** The agent's questions to the user, in arrival order (see `chat-prompts.ts`). */
  prompts: ChatPrompt[]
  /** Request id → position in `prompts`. */
  promptIndex: PersistentIndex<number>
  /** Positions in `prompts` of the pending ones, ascending. */
  pendingPrompts: readonly number[]
  /**
   * User message id → its rows, ascending (normally one): the newest is what a
   * scan of the timeline from the end finds, without the scan (`findUserItem`).
   */
  userIndex: PersistentIndex<readonly number[]>
  /**
   * Messages Stop took back (`user-message-popped`: their row is gone) → their last
   * delivery: the outbox cancels them after the pop, and a waiter (`slay chat wait
   * --until answered`) must still learn it. Only taken-back messages; small.
   */
  takenBack: PersistentIndex<{ delivery: UserDeliveryState; error?: string }>
  /** Rows of `conversation-branch` items, ascending (what the branch lookbacks read). */
  branchRows: readonly number[]
  /** Rows still streaming (text / thinking with a `stream`, a tool whose input streams). */
  streamingRows: readonly number[]
  /** The first row after the last `result` row (0 when there is none): where this turn starts. */
  turnStart: number
  /** Rows `subAgentIndex` names that hold an in-flight sub-agent (what a Stop fails). */
  inFlightSubAgents: readonly number[]
  /**
   * Bumped whenever rows already there move or go (a row added on top, one taken
   * out of the middle, a restart that clears them): rows loaded for an older
   * epoch would land at the wrong index.
   */
  rowsEpoch: number
  /** Waiting for an unloaded row (paged history): see {@link ChatTimelineStall}. */
  stalled: ChatTimelineStall | null
  /**
   * The seq of the newest saved event applied (-1: none, or events given
   * without one). Rows loaded for this state are asked for as of it: a stall's
   * queued events are not in it yet.
   */
  appliedSeq: number
  /** Rows sent optimistically without an id, not yet confirmed (legacy sends). */
  idlessOptimistic: number
  /**
   * `kind\0messageId` → how many text / thinking rows of that message the
   * current turn has (rows since the last `result` row): a block's ordinal.
   */
  blockOrdinals: ReadonlyMap<string, number>
  /**
   * The previous conversation could not be resumed; the next new session starts
   * BELOW the existing history (a divider), instead of replacing it.
   */
  freshStartPending: boolean
  /**
   * The current conversation has answered: output or a turn's end since it
   * began (a shown fresh start, a reset), or its imported past. One that has
   * not holds nothing to lose: its failed resume is no news (no notice), and a
   * new session replacing it keeps the rows (Codex mints a new thread then).
   */
  conversationAnswered: boolean
  /**
   * The chat's folder changed while work ran: the agent moves to `to` once the
   * turn, prompts, background sub-agents and commands end (or on "Move now").
   * Null when no move waits.
   */
  pendingMove: { from: string; to: string } | null
  /**
   * The provider starts turns by itself (Claude Code answering a finished
   * background task or a hook: init, output, result — no user message). Codex
   * never does; its handshake's synthetic turn-init must not read as work.
   * Set from the mode's `agentStartedTurns` capability; kept across `reset`.
   */
  agentStartedTurns: boolean
  /** Such a turn is running now: the chat reads as working until its result. */
  agentTurnOpen: boolean
  /**
   * The user stopped a turn and the agent has not ended it yet. Stop shows at once
   * (`interrupted`), but the CLI still writes what it had before it read the
   * interrupt, then ends the turn (aborted `result`). That output is the stopped
   * turn's, never a new turn the agent started. Ends at a result, a new user
   * message, or a process starting or ending (a replaced process sends no result).
   */
  stopPending: boolean
  /**
   * Turns closed so far, user and agent-started alike (result, Stop, a refused
   * or withdrawn message, the process ending). Identifies the open turn: it is
   * `turnsClosed` while it runs, and moves on when it closes.
   */
  turnsClosed: number
  /**
   * Replaying a conversation's imported history (a switched / handed-over
   * session): its output is the past, never a turn now. Ends at the live
   * session's turn-init.
   */
  importingHistory: boolean
  /**
   * Row of the latest start failure (`agent-problem`) no start has followed yet;
   * the next `session-spawn` marks it `resolved`.
   */
  openAgentProblem: number | null
  /**
   * Background sub-agents that ended since the last turn closed: the next
   * agent-started turn answers them (its `turn-trigger` row names them). A
   * user message, a result, a Stop or the process ending clears them.
   */
  turnTriggers: readonly TurnTriggerSubAgent[]
  /**
   * Background notifications (Monitor events, ended background commands) since
   * the last turn closed: the next agent-started turn answers them (its
   * `turn-trigger` row names them). Cleared like `turnTriggers`.
   */
  turnNotifications: readonly TurnTriggerNotification[]
  /** Schedules that ran their prompt since the last turn closed. Cleared like `turnTriggers`. */
  turnSchedules: readonly TurnTriggerSchedule[]
}

/** A background sub-agent that ended (what a `turn-trigger` row names). */
export interface TurnTriggerSubAgent {
  toolUseId: string
  description?: string
  /** It failed, was stopped or killed (absent: it completed). */
  failed?: true
}

/** A background notification (what a `turn-trigger` row names). */
export type TurnTriggerNotification = Omit<BackgroundNotificationEvent, 'kind'>

/** A schedule that ran its prompt (what a `turn-trigger` row names). */
export interface TurnTriggerSchedule {
  /** The firing's session-file record (`scheduled-prompt`). */
  uuid: string
  prompt: string
  /** Absent: no schedule the chat knows has this prompt. */
  jobId?: string
  /** Its readable schedule ("Every hour at :07"). */
  schedule?: string
  recurring?: boolean
}

const EMPTY_LIVE: LiveBlocks = Object.freeze([])
const NO_TRIGGERS: readonly TurnTriggerSubAgent[] = Object.freeze([])
const NO_NOTIFICATIONS: readonly TurnTriggerNotification[] = Object.freeze([])
const NO_SCHEDULES: readonly TurnTriggerSchedule[] = Object.freeze([])
/** No blocks counted (shared; written only through `writableMap`, which copies it). */
const EMPTY_ORDINALS: ReadonlyMap<string, number> = new Map()

export function initialState(opts: { agentStartedTurns?: boolean } = {}): ChatTimelineState {
  return {
    timeline: [],
    toolIndex: PersistentIndex.empty(),
    workspaceIndex: PersistentIndex.empty(),
    subAgentIndex: new Map(),
    childIndex: new Map(),
    sessionStarted: false,
    sessionId: null,
    model: null,
    lastResult: null,
    sessionEnded: false,
    turnStatus: null,
    exitCode: null,
    exitSignal: null,
    userMessagesSent: 0,
    resultCount: 0,
    currentStreamMessageId: null,
    openBlocks: new Map(),
    live: EMPTY_LIVE,
    commandTasks: new Map(),
    permissionMode: null,
    bgShells: new Map(),
    bgShellOrder: [],
    schedules: EMPTY_SCHEDULE_BOOK,
    currentSpawnId: null,
    notStarted: true,
    cliCommands: null,
    cliCommandDetails: null,
    cliEffort: null,
    compacting: false,
    usage: { contextTokens: null, contextWindow: null, sessionCostUsd: null, lastTotalCostUsd: 0 },
    ...initialPromptState(),
    userIndex: PersistentIndex.empty(),
    takenBack: PersistentIndex.empty(),
    branchRows: [],
    streamingRows: [],
    turnStart: 0,
    inFlightSubAgents: [],
    rowsEpoch: 0,
    stalled: null,
    appliedSeq: -1,
    idlessOptimistic: 0,
    blockOrdinals: EMPTY_ORDINALS,
    freshStartPending: false,
    conversationAnswered: false,
    pendingMove: null,
    agentStartedTurns: opts.agentStartedTurns ?? false,
    agentTurnOpen: false,
    stopPending: false,
    turnTriggers: NO_TRIGGERS,
    turnNotifications: NO_NOTIFICATIONS,
    turnSchedules: NO_SCHEDULES,
    turnsClosed: 0,
    importingHistory: false,
    openAgentProblem: null
  }
}

export type Action =
  /**
   * `at`: when the event was saved (ms) — the time its rows show, the same on
   * every replay. Absent for a live-only event: now.
   */
  | { type: 'event'; event: AgentEvent; at?: number; seq?: number }
  /**
   * Several events in order — a saved history, or a frame's worth of stream
   * deltas. `at[i]`: when `events[i]` was saved (as `at` above).
   */
  | {
      type: 'events'
      events: AgentEvent[]
      at?: ReadonlyArray<number | undefined>
      /** `seq[i]`: `events[i]`'s saved seq (see `appliedSeq`). */
      seq?: ReadonlyArray<number | undefined>
    }
  /** Open from a snapshot (paged history: `decodeTimelineState`): this state, as is. */
  | { type: 'restore'; state: ChatTimelineState }
  | { type: 'restore-local-messages'; messages: readonly UserTextItem[] }
  | { type: 'user-sent'; text: string; id?: string; content?: UserContentBlock[] }
  | { type: 'user-send-failed'; id?: string; error?: string }
  /** Send a failed message again (same id). */
  | { type: 'user-retry'; id: string }
  | { type: 'process-exit'; sessionId: string; code: number | null; signal: string | null }
  | { type: 'turn-interrupted' }
  /**
   * Renderer-only: the server refused an answer because the request is no
   * longer pending (answered elsewhere, or its process is gone). Shown expired.
   */
  | { type: 'prompt-refused'; requestId: string }
  | { type: 'reset' }
  /** The tab's mode changed: whether its provider starts turns by itself. */
  | { type: 'configure'; agentStartedTurns: boolean }
  /**
   * Rows of a page this state does not hold, `rows[k]` at `from + k`, as of this
   * state's events (`epoch`: its `rowsEpoch` when they were asked for). They
   * fill only unloaded rows; a stalled reducer then goes on with its queue.
   */
  | { type: 'rows-loaded'; from: number; rows: TimelineItem[]; epoch: number }
  /**
   * Drop rows `from`..`to` (exclusive) from memory — never their meaning: the
   * reducer loads any it needs again (paged history keeps what is in view).
   */
  | { type: 'rows-unloaded'; from: number; to: number }

/**
 * Pure: never changes `state`. One call is one copy-on-write scope
 * (`replay-batch.ts`): a batch of events copies each container at most once,
 * so reducing N events costs time linear in N.
 */
export function reducer(state: ChatTimelineState, action: Action): ChatTimelineState {
  if (action.type === 'restore') return action.state
  if (action.type === 'rows-loaded') return loadRows(state, action)
  if (action.type === 'rows-unloaded') return unloadRows(state, action.from, action.to)
  // Waiting for rows: everything waits behind the action that needs them.
  if (state.stalled) {
    return { ...state, stalled: { ...state.stalled, queue: [...state.stalled.queue, action] } }
  }
  return attempt(state, action)
}

/**
 * One action in its own copy-on-write scope. A row it needs is not loaded: the
 * state it was given — never written, so intact even when the action got
 * halfway — waits with the action queued.
 */
function attempt(state: ChatTimelineState, action: QueuedAction): ChatTimelineState {
  beginReducerCall()
  try {
    return reduceAction(state, action)
  } catch (err) {
    if (!(err instanceof RowsNotLoaded)) throw err
    return { ...state, stalled: { need: err.row, queue: [action] } }
  } finally {
    endReducerCall()
  }
}

/** `state` without rows `from`..`to` in memory. */
function unloadRows(state: ChatTimelineState, from: number, to: number): ChatTimelineState {
  const end = Math.min(to, state.timeline.length)
  let timeline: TimelineRows | null = null
  for (let at = Math.max(0, from); at < end; at++) {
    if (state.timeline[at] === undefined) continue
    timeline ??= state.timeline.slice()
    timeline[at] = undefined
  }
  return timeline ? { ...state, timeline } : state
}

/** Fill unloaded rows, then apply what waited for them (each may wait again). */
function loadRows(
  state: ChatTimelineState,
  action: Extract<Action, { type: 'rows-loaded' }>
): ChatTimelineState {
  // Asked for before rows moved: they would land at the wrong index.
  if (action.epoch !== state.rowsEpoch) return state
  let timeline: TimelineRows | null = null
  for (let k = 0; k < action.rows.length; k++) {
    const at = action.from + k
    if (at >= state.timeline.length || state.timeline[at] !== undefined) continue
    timeline ??= state.timeline.slice()
    timeline[at] = action.rows[k]
  }
  let next: ChatTimelineState = timeline ? { ...state, timeline } : state
  const stall = next.stalled
  if (!stall) return next
  next = { ...next, stalled: null }
  for (let i = 0; i < stall.queue.length; i++) {
    next = attempt(next, stall.queue[i])
    if (next.stalled) {
      return {
        ...next,
        stalled: { ...next.stalled, queue: [...next.stalled.queue, ...stall.queue.slice(i + 1)] }
      }
    }
  }
  return next
}

/** What can wait in a stall (everything but loading / dropping rows: those apply at once). */
type QueuedAction = Exclude<
  Action,
  { type: 'rows-loaded' } | { type: 'rows-unloaded' } | { type: 'restore' }
>

function reduceAction(state: ChatTimelineState, action: QueuedAction): ChatTimelineState {
  if (action.type === 'events') return reduceEvents(state, action.events, action.at, action.seq)
  return countClosedTurn(state, reduceSingle(state, action))
}

/**
 * `next` with `turnsClosed` moved on when the action closed a turn: one stops
 * being open, a user turn's result counts (a queued message keeps the chat
 * working, yet that turn is over), or an agent-started turn ends.
 */
function countClosedTurn(prev: ChatTimelineState, next: ChatTimelineState): ChatTimelineState {
  const closed =
    (transcriptTurnOpen(prev) && !transcriptTurnOpen(next)) ||
    next.resultCount > prev.resultCount ||
    (prev.agentTurnOpen && !next.agentTurnOpen)
  return closed ? { ...next, turnsClosed: next.turnsClosed + 1 } : next
}

function reduceSingle(state: ChatTimelineState, action: SingleAction): ChatTimelineState {
  // A turn's end (or its process's) ends every stream it left open: those rows
  // keep the text they got. The splitter saved them first, so this only heals.
  const kind = action.type === 'event' ? action.event.kind : null
  const settled =
    kind === 'result' || kind === 'interrupted' || kind === 'process-exit'
      ? settleStreams(state)
      : state
  const base = action.type === 'event' ? withTurnTrigger(settled, action.event, action.at) : settled
  const next = clearTurnTriggers(applyAction(base, action), action)
  // Bg-shell tracking is a pure derived view over the same event stream, kept
  // alongside the timeline so it replays from buffered history without a second
  // subscription. We post-process AgentEvents here so the timeline pass stays
  // focused on rendering and bg-shell logic stays in one place.
  if (action.type === 'event') {
    const at = action.at ?? Date.now()
    const done = applyAgentTurn(
      applyPromptEvent(
        applySchedules(
          applyBgShellEvent(
            applyContextUsage(markAnswered(next, action.event), action.event),
            action.event,
            at
          ),
          action.event,
          at,
          state.currentSpawnId
        ),
        action.event
      ),
      action.event
    )
    return action.seq === undefined || action.seq === done.appliedSeq
      ? done
      : { ...done, appliedSeq: action.seq }
  }
  if (action.type === 'process-exit') {
    // Live `chat:exit` IPC path. Mirrors the agent-event path so bg shells
    // flip to 'unknown' immediately on subprocess exit even when the
    // persisted `process-exit` event hasn't replayed yet (e.g. live session).
    if (next.sessionEnded) {
      return expirePendingPrompts(
        withoutSchedules(invalidateActiveShells(endRunningCommandTasks(next)))
      )
    }
    return next
  }
  if (action.type === 'turn-interrupted') return expirePendingPrompts(next)
  if (action.type === 'prompt-refused') return expirePrompt(next, action.requestId)
  if (action.type === 'reset') {
    // initialState already cleared bg-shells; nothing more to do.
    return next
  }
  return next
}

/** The newest loaded session-start row now names `event`'s session (unloaded: as is). */
function withSessionRow(
  timeline: TimelineRows,
  event: Extract<AgentEvent, { kind: 'turn-init' }>
): TimelineRows {
  for (let i = timeline.length - 1; i >= 0; i--) {
    const it = timeline[i]
    if (!it) return timeline
    if (it.kind !== 'session-start') continue
    const rows = writable(timeline)
    rows[i] = {
      ...it,
      sessionId: event.sessionId,
      model: event.model,
      cwd: event.cwd,
      tools: event.tools
    }
    return rows
  }
  return timeline
}

/** Output, a turn's end or an imported past: the conversation has answered. */
function markAnswered(state: ChatTimelineState, event: AgentEvent): ChatTimelineState {
  if (state.conversationAnswered) return state
  const answered =
    event.kind === 'assistant-text' ||
    event.kind === 'assistant-thinking' ||
    event.kind === 'tool-call' ||
    event.kind === 'result' ||
    (event.kind === 'user-message' && event.history === true)
  return answered ? { ...state, conversationAnswered: true } : state
}

/** Events in order — the same as dispatching them one by one. */
function reduceEvents(
  state: ChatTimelineState,
  events: AgentEvent[],
  at: ReadonlyArray<number | undefined> | undefined,
  seq: ReadonlyArray<number | undefined> | undefined
): ChatTimelineState {
  let acc = state
  for (let i = 0; i < events.length; i++) {
    acc = reduceAction(acc, { type: 'event', event: events[i], at: at?.[i], seq: seq?.[i] })
  }
  return acc
}

type SingleAction = Exclude<QueuedAction, { type: 'events' }>

/**
 * Append `newIdx` to the children list keyed by `parentId`, returning a new map.
 * No-op when `parentId` is undefined (item is a top-level row, not a sub-agent child).
 */
function registerChild(
  state: ChatTimelineState,
  newIdx: number,
  parentId: string | undefined
): Map<string, number[]> {
  if (!parentId) return state.childIndex
  const next = writableMap(state.childIndex)
  next.set(parentId, appended(next.get(parentId) ?? [], newIdx))
  return next
}

type UserTextItem = Extract<TimelineItem, { kind: 'user-text' }>

/** The timeline with user row `item` appended, and the indexes that follow it. */
function withUserRow(
  state: ChatTimelineState,
  item: UserTextItem
): Pick<ChatTimelineState, 'timeline' | 'userIndex' | 'idlessOptimistic'> {
  const at = state.timeline.length
  return {
    timeline: appended(state.timeline, item),
    userIndex: item.id
      ? state.userIndex.with(item.id, [...(state.userIndex.get(item.id) ?? []), at])
      : state.userIndex,
    idlessOptimistic:
      item.optimistic && !item.id ? state.idlessOptimistic + 1 : state.idlessOptimistic
  }
}

/**
 * User messages of the turn now open (rows since the last `result`) still on
 * their way: sent, not answered, failed or withdrawn.
 */
function awaitingMessages(state: ChatTimelineState): UserTextItem[] {
  const out: UserTextItem[] = []
  for (let i = state.turnStart; i < state.timeline.length; i++) {
    const it = rowAt(state.timeline, i)
    if (it.kind !== 'user-text' || it.parentToolUseId) continue
    if (it.delivery === 'answered' || it.delivery === 'failed' || it.delivery === 'cancelled')
      continue
    out.push(it)
  }
  return out
}

/** `rows` (ascending) with `at` in it. */
function withRowIn(rows: readonly number[], at: number): readonly number[] {
  if (rows.includes(at)) return rows
  const out = [...rows, at]
  if (rows.length > 0 && rows[rows.length - 1] > at) out.sort((a, b) => a - b)
  return out
}

/** `rows` without `at`. */
function withoutRowIn(rows: readonly number[], at: number): readonly number[] {
  return rows.includes(at) ? rows.filter((r) => r !== at) : rows
}

const isStreamingRow = (it: TimelineItem): boolean =>
  ((it.kind === 'text' || it.kind === 'thinking') && it.stream !== undefined) ||
  (it.kind === 'tool' && it.inputStreaming === true)

/** `streamingRows` once row `at` became `it`. */
function streamingAfter(state: ChatTimelineState, at: number, it: TimelineItem): readonly number[] {
  return isStreamingRow(it)
    ? withRowIn(state.streamingRows, at)
    : withoutRowIn(state.streamingRows, at)
}

/**
 * Rows moved (one added on top, one taken out of the middle): index them again
 * from the rows — every row must be loaded, so a paged state loads them all
 * first (rare: a session's first turn-init, a legacy failed send).
 */
function reindexRows(state: ChatTimelineState): ChatTimelineState {
  const unloaded = firstUnloaded(state.timeline)
  if (unloaded >= 0) throw new RowsNotLoaded(unloaded)
  let userIndex = PersistentIndex.empty<readonly number[]>()
  let workspaceIndex = PersistentIndex.empty<number>()
  let idlessOptimistic = 0
  const branchRows: number[] = []
  const streamingRows: number[] = []
  let turnStart = 0
  state.timeline.forEach((it, i) => {
    if (!it) return
    if (it.kind === 'workspace-changes') workspaceIndex = workspaceIndex.with(it.captureId, i)
    if (it.kind === 'result') turnStart = i + 1
    if (isStreamingRow(it)) streamingRows.push(i)
    if (it.kind === 'conversation-branch') branchRows.push(i)
    if (it.kind !== 'user-text') return
    if (it.id) userIndex = userIndex.with(it.id, [...(userIndex.get(it.id) ?? []), i])
    else if (it.optimistic) idlessOptimistic++
  })
  return {
    ...state,
    userIndex,
    workspaceIndex,
    idlessOptimistic,
    branchRows,
    streamingRows,
    turnStart,
    inFlightSubAgents: inFlightSubAgentRows(state.subAgentIndex, state.timeline),
    rowsEpoch: state.rowsEpoch + 1
  }
}

/** The rows `subAgentIndex` names that hold an in-flight sub-agent. */
function inFlightSubAgentRows(
  subAgentIndex: ReadonlyMap<string, number>,
  timeline: TimelineRows
): number[] {
  const out: number[] = []
  for (const idx of subAgentIndex.values()) {
    const it = rowAtIfAny(timeline, idx)
    if (it?.kind === 'sub-agent' && it.phase === 'in-flight' && !out.includes(idx)) out.push(idx)
  }
  return out.sort((a, b) => a - b)
}

const ordinalKey = (kind: 'text' | 'thinking', messageId: string): string =>
  `${kind}\u0000${messageId}`

/** `blockOrdinals` once a `kind` row of message `messageId` is added. */
function countBlock(
  state: ChatTimelineState,
  kind: 'text' | 'thinking',
  messageId: string
): ReadonlyMap<string, number> {
  const key = ordinalKey(kind, messageId)
  const next = writableMap(state.blockOrdinals)
  next.set(key, (next.get(key) ?? 0) + 1)
  return next
}

function applyAction(state: ChatTimelineState, action: SingleAction): ChatTimelineState {
  switch (action.type) {
    case 'reset':
      return initialState({ agentStartedTurns: state.agentStartedTurns })
    case 'configure':
      return state.agentStartedTurns === action.agentStartedTurns
        ? state
        : { ...state, agentStartedTurns: action.agentStartedTurns, agentTurnOpen: false }
    case 'turn-interrupted': {
      // User clicked Stop. The transport kills the subprocess + respawns with
      // --resume; the dying child's process-exit broadcast is swallowed by the
      // identity guard, so `sessionEnded` stays false. Locally we balance
      // resultCount against userMessagesSent so `isInFlight` drops, and append
      // a marker item so the timeline shows where the turn was cut.
      if (!transcriptTurnOpen(state)) return state
      const item: TimelineItem = { kind: 'interrupted', timestamp: Date.now() }
      return {
        ...state,
        timeline: appended(state.timeline, item),
        // An agent-started turn is closed instead; no user turn's count moves.
        resultCount: state.agentTurnOpen ? state.resultCount : state.resultCount + 1,
        agentTurnOpen: false,
        compacting: false
      }
    }
    case 'restore-local-messages': {
      let next = state
      for (const item of action.messages) {
        if (
          !item.id ||
          next.userIndex.has(item.id) ||
          item.parentToolUseId ||
          item.delivery === 'cancelled'
        )
          continue
        if (!item.optimistic && item.delivery !== 'failed') continue
        next = {
          ...next,
          ...withUserRow(next, { ...item }),
          userMessagesSent: next.userMessagesSent + (item.delivery === 'failed' ? 0 : 1)
        }
      }
      return next
    }
    case 'user-sent': {
      // Optimistic dispatch from the renderer (useChatSession.sendMessage). The
      // matching `user-message` event flowing back from main confirms in place
      // — see the dedup branch in applyEvent('user-message').
      // Drift recovery: same rationale as the user-message branch — a fresh user
      // turn-start while counters still say in-flight means the prior turn was
      // orphaned. Heal so the new optimistic bump doesn't compound prior drift.
      const healed = healOrphanedTurn(state, Date.now())
      const item: UserTextItem = {
        kind: 'user-text',
        text: action.text,
        timestamp: Date.now(),
        optimistic: true,
        ...(action.id ? { id: action.id, delivery: 'queued' as const } : {}),
        ...attachmentsOf(action.content)
      }
      return {
        ...healed,
        ...withUserRow(healed, item),
        userMessagesSent: healed.userMessagesSent + 1
      }
    }
    case 'user-send-failed': {
      if (action.id) {
        // The server never took it: the bubble stays, failed, with Retry.
        return setDelivery(state, action.id, 'failed', action.error)
      }
      // Legacy (no id): revert the oldest unconfirmed optimistic user-text. CLI
      // ordering guarantees FIFO: the first user-sent that has no matching
      // user-message back is the one that failed.
      for (let i = 0; i < state.timeline.length; i++) {
        const it = rowAt(state.timeline, i)
        if (it.kind === 'user-text' && it.optimistic) {
          const next = writable(state.timeline)
          next.splice(i, 1)
          return reindexRows({
            ...state,
            timeline: next,
            userMessagesSent: Math.max(0, state.userMessagesSent - 1)
          })
        }
      }
      return state
    }
    case 'user-retry':
      return setDelivery(state, action.id, 'queued')
    case 'process-exit': {
      // Drop stale exits: if no session has emitted turn-init yet (sessionId=null)
      // OR the exit's sessionId belongs to a prior, already-replaced session, the
      // event is leakage from the kill+respawn race (e.g. reset). The current
      // session is still alive and will emit its own turn-init/exit.
      if (state.sessionId === null || state.sessionId !== action.sessionId) {
        return state
      }
      // Process death mid-turn → balance counters + clear stream state so the
      // typing indicator can't be stuck on. Mirrors the agent-event branch.
      const healed = failInFlightSubAgents(
        healOrphanedTurn(endAgentTurn(state, Date.now()), Date.now()),
        'stopped',
        'process'
      )
      return {
        ...healed,
        sessionEnded: true,
        exitCode: action.code,
        exitSignal: action.signal,
        compacting: false
      }
    }
    case 'event':
      return applyEvent(state, action.event, action.at ?? Date.now())
    case 'prompt-refused':
      // Prompt-only (post-pass in `reducer`).
      return state
  }
}

/** The agent started: the start failure shown before it is resolved. */
function resolveAgentProblem(state: ChatTimelineState): ChatTimelineState {
  const at = state.openAgentProblem
  if (at === null) return state
  const it = rowAt(state.timeline, at)
  const timeline = writable(state.timeline)
  if (it?.kind === 'agent-problem') timeline[at] = { ...it, resolved: true }
  return { ...state, timeline, openAgentProblem: null }
}

/** Start failures the chat shows as a card with a fix (`ChatSpawnFailureCode`). */
function agentProblemCode(detail: unknown): string | null {
  const code = (detail as { code?: unknown } | null | undefined)?.code
  return code === 'cli-not-installed' ||
    code === 'cwd-missing' ||
    code === 'spawn-refused' ||
    code === 'spawn-failed'
    ? code
    : null
}

/** The newest user row with message id `id`, or -1 (through `userIndex`, no scan). */
function findUserItem(state: ChatTimelineState, id: string): number {
  const rows = state.userIndex.get(id)
  return rows ? rows[rows.length - 1] : -1
}

/**
 * Move a user message to `delivery`. A failed message is not a turn (no longer
 * in flight); leaving `failed` (retry, or a replayed later state) makes it one
 * again — so replay and live views count the same.
 */
function setDelivery(
  state: ChatTimelineState,
  id: string,
  delivery: UserDeliveryState,
  error?: string
): ChatTimelineState {
  const at = findUserItem(state, id)
  if (at < 0) {
    // Taken back by Stop: no row, but its delivery is still asked for.
    if (!state.takenBack.has(id)) return state
    return {
      ...state,
      takenBack: state.takenBack.with(id, { delivery, ...(error ? { error } : {}) })
    }
  }
  const it = rowAt(state.timeline, at) as UserTextItem
  if (it.delivery === delivery && it.deliveryError === error) return state
  const wasFailed = it.delivery === 'failed'
  const isFailed = delivery === 'failed'
  const next = writable(state.timeline)
  next[at] = {
    ...it,
    delivery,
    deliveryError: isFailed ? error : undefined,
    ...(isFailed ? { optimistic: false } : {})
  }
  const delta =
    isFailed && !wasFailed ? -1 : wasFailed && !isFailed && delivery !== 'cancelled' ? 1 : 0
  return {
    ...state,
    timeline: next,
    userMessagesSent: Math.max(0, state.userMessagesSent + delta)
  }
}

/** Delivery states (outbox). */
function applyTransportEvent(
  state: ChatTimelineState,
  event: AgentEvent,
  _ts: number
): ChatTimelineState {
  if (event.kind === 'user-message-delivery') {
    return setDelivery(state, event.id, event.state, event.error)
  }
  return state
}

/** What a folder move stopped, as words ("the turn, 2 sub-agents"); '' when nothing. */
function stoppedWorkText(stopped: SessionMoveStopped | undefined): string {
  if (!stopped) return ''
  const parts: string[] = []
  if (stopped.turn) parts.push('the turn')
  if (stopped.subAgents)
    parts.push(`${stopped.subAgents} sub-agent${stopped.subAgents === 1 ? '' : 's'}`)
  if (stopped.jobs) parts.push(`${stopped.jobs} background job${stopped.jobs === 1 ? '' : 's'}`)
  return parts.join(', ')
}

/** `ts`: the time the event's rows show (when it was saved). */
function applyEvent(state: ChatTimelineState, event: AgentEvent, ts: number): ChatTimelineState {
  switch (event.kind) {
    case 'turn-status': {
      // The highest revision of one server epoch; a restarted server starts a new one.
      const held = state.turnStatus
      if (held && held.epoch === event.epoch && held.revision >= event.revision) return state
      return { ...state, turnStatus: event }
    }
    case 'user-message': {
      if (event.history) {
        // Imported from the conversation's past: answered long ago, never a turn.
        const item: UserTextItem = {
          kind: 'user-text',
          text: event.text,
          timestamp: ts,
          ...(event.id ? { id: event.id, delivery: 'answered' as const } : {}),
          ...attachmentsOf(event.content)
        }
        return { ...state, ...withUserRow(state, item) }
      }
      if (event.id) {
        // Confirm the optimistic bubble with the same id in place.
        const at = findUserItem(state, event.id)
        if (at >= 0) {
          const it = rowAt(state.timeline, at) as UserTextItem
          const next = writable(state.timeline)
          // A bubble the client had failed (its request errored) but the server
          // did take is back in flight.
          const revived = it.delivery === 'failed'
          next[at] = {
            ...it,
            text: event.text,
            ...attachmentsOf(event.content),
            timestamp: ts,
            optimistic: false,
            delivery: revived || !it.delivery ? 'queued' : it.delivery,
            deliveryError: undefined
          }
          return {
            ...state,
            timeline: next,
            userMessagesSent: state.userMessagesSent + (revived ? 1 : 0)
          }
        }
      }
      // Confirm the oldest optimistic user-text in place (FIFO — CLI processes
      // sends in order, so the first unconfirmed optimistic item is this one).
      // Only id-less (legacy) bubbles: an id'd bubble is confirmed by its id.
      // Replay path (cold reattach, no prior `user-sent` dispatch) finds none
      // and falls through to append. Scanned only when such a bubble exists.
      for (let i = 0; !event.id && state.idlessOptimistic > 0 && i < state.timeline.length; i++) {
        const it = rowAt(state.timeline, i)
        if (it.kind === 'user-text' && it.optimistic && !it.id) {
          const next = writable(state.timeline)
          next[i] = { ...it, text: event.text, timestamp: ts, optimistic: false }
          return { ...state, timeline: next, idlessOptimistic: state.idlessOptimistic - 1 }
        }
      }
      if (event.joinsTurn) {
        // Taken into the running turn: its row goes here, the turn goes on.
        const joined: UserTextItem = {
          kind: 'user-text',
          text: event.text,
          timestamp: ts,
          ...(event.id ? { id: event.id, delivery: 'queued' as const } : {}),
          ...attachmentsOf(event.content),
          joinsTurn: true
        }
        return { ...state, ...withUserRow(state, joined) }
      }
      // Drift recovery: a fresh (non-optimistic-confirming) user-message means a new
      // turn starts here. If counters say we're still in-flight, the prior turn never
      // produced its terminator (process crashed mid-turn, app force-quit, dropped event).
      // Auto-insert synthetic `interrupted` to balance counters + clear stream state.
      // Idempotent across replays — pure reducer math, no persistence needed.
      const healed = healOrphanedTurn(state, ts)
      const item: UserTextItem = {
        kind: 'user-text',
        text: event.text,
        timestamp: ts,
        ...(event.id ? { id: event.id, delivery: 'queued' as const } : {}),
        ...attachmentsOf(event.content)
      }
      return {
        ...healed,
        ...withUserRow(healed, item),
        userMessagesSent: healed.userMessagesSent + 1
      }
    }
    case 'interrupted': {
      // Synthetic event persisted by main when the user clicks Stop. Mirrors
      // the legacy `'turn-interrupted'` action: balance resultCount against
      // userMessagesSent so isInFlight drops, and append a marker so the
      // timeline shows where the turn was cut. Persisted into the buffer so
      // replay reconstructs the boundary even if the renderer was offline.
      // A stopped turn stopped again (it ran on before the CLI read the first
      // Stop) moves its one marker after the work it did meanwhile.
      const stoppedAgain =
        !transcriptTurnOpen(state) &&
        (event.reason === undefined || event.reason === 'stop-request') &&
        workedSinceStop(state)
      if (!transcriptTurnOpen(state) && !stoppedAgain) return state
      const item: TimelineItem = {
        kind: 'interrupted',
        timestamp: ts,
        ...(event.reason ? { reason: event.reason } : {})
      }
      const failed = supersedeContinuedInterrupt(
        failInFlightSubAgents(state, 'interrupted'),
        stoppedAgain
      )
      return {
        ...failed,
        timeline: appended(failed.timeline, item),
        // An agent-started turn is closed instead; no user turn's count moves.
        resultCount:
          state.agentTurnOpen || stoppedAgain ? state.resultCount : state.resultCount + 1,
        agentTurnOpen: false,
        // A Stop: the agent still ends this turn (a message it never ran does not).
        stopPending: state.agentStartedTurns && event.reason === undefined,
        // Defensive: clear any straggling stream state so the typing indicator
        // can't read "Writing…" off a half-open block once the turn is gone.
        openBlocks: state.openBlocks.size > 0 ? new Map() : state.openBlocks,
        currentStreamMessageId: null,
        compacting: false
      }
    }
    case 'conversation-branch': {
      const len = state.timeline.length
      if (event.reason === 'fork-failed') {
        // The CLI refused the last fork: its row says so and folds nothing; the
        // original conversation goes on (no other id is coming).
        // (Branch rows only: `branchRows`, newest first.)
        for (let k = state.branchRows.length - 1; k >= 0; k--) {
          const i = state.branchRows[k]
          const it = rowAt(state.timeline, i)
          if (it.kind !== 'conversation-branch' || it.reason !== 'forked') continue
          const timeline = writable(state.timeline)
          timeline[i] = { ...it, reason: 'fork-failed', hiddenCount: 0 }
          return { ...state, timeline, freshStartPending: false }
        }
        return state
      }
      let from = len
      if (event.reason === 'rewound') {
        // The forgotten message and everything after it.
        const at = event.messageId ? findUserItem(state, event.messageId) : -1
        if (at >= 0) from = at
      } else if (event.reason === 'forked') {
        // Everything after the fork point's turn: from the next user message on.
        const at = event.messageId ? findUserItem(state, event.messageId) : -1
        for (let i = at + 1; at >= 0 && i < len; i++) {
          const it = rowAt(state.timeline, i)
          if (it.kind === 'user-text' && it.parentToolUseId == null) {
            from = i
            break
          }
        }
      } else {
        // The whole previous conversation: everything since the last switch.
        from = 0
        for (let k = state.branchRows.length - 1; k >= 0; k--) {
          const i = state.branchRows[k]
          const it = rowAt(state.timeline, i)
          if (it.kind === 'conversation-branch' && it.reason === 'switched') {
            from = i + 1
            break
          }
        }
      }
      const item: TimelineItem = {
        kind: 'conversation-branch',
        id: `branch-${len}`,
        reason: event.reason,
        hiddenFrom: from,
        hiddenCount: len - from,
        timestamp: ts,
        ...(event.source ? { source: event.source } : {}),
        ...(event.title ? { title: event.title } : {})
      }
      return {
        ...state,
        timeline: appended(state.timeline, item),
        branchRows: [...state.branchRows, len],
        // A fork / switch runs another conversation id: its turn-init must not
        // wipe the timeline (the history above stays, a divider marks the start).
        freshStartPending: event.reason === 'rewound' ? state.freshStartPending : true
      }
    }
    case 'user-message-popped': {
      // Cancel the trailing user-text that matches the event — by id when both
      // carry one, else by text. Skip session-start (boundary, not turn
      // content); refuse if anything else sits between us and the matching
      // user-text — main side gates emission so this is defensive replay-safety.
      for (let i = state.timeline.length - 1; i >= 0; i--) {
        const it = rowAt(state.timeline, i)
        if (it.kind === 'session-start') continue
        const matches =
          it.kind === 'user-text' &&
          (event.id !== undefined && it.id !== undefined
            ? it.id === event.id
            : it.text === event.text)
        if (matches) {
          const next = writable(state.timeline)
          next.splice(i, 1)
          // Only session-start rows sat after it: no other indexed row moved.
          const ids = it.id ? state.userIndex.get(it.id) : undefined
          return {
            ...state,
            timeline: next,
            userIndex:
              it.id && ids
                ? ids.length > 1
                  ? state.userIndex.with(
                      it.id,
                      ids.filter((r) => r !== i)
                    )
                  : state.userIndex.without(it.id)
                : state.userIndex,
            takenBack: it.id
              ? state.takenBack.with(it.id, {
                  delivery: it.delivery ?? 'queued',
                  ...(it.deliveryError ? { error: it.deliveryError } : {})
                })
              : state.takenBack,
            idlessOptimistic:
              it.optimistic && !it.id ? state.idlessOptimistic - 1 : state.idlessOptimistic,
            userMessagesSent: Math.max(0, state.userMessagesSent - 1)
          }
        }
        return state
      }
      return state
    }
    case 'turn-init': {
      // Restart detection: session previously ended, OR sessionId changed (new process spawned).
      // Kill+create cycle (reset chat, /clear builtin) produces a fresh turn-init — clear timeline
      // and ended-state so the UI re-enables input.
      const isRestart =
        state.sessionStarted &&
        (state.sessionEnded || (state.sessionId !== null && state.sessionId !== event.sessionId))
      if (isRestart && state.freshStartPending) {
        // A failed resume started a new conversation: keep everything above (the
        // user's history and the message being re-sent), mark where it begins.
        const item: TimelineItem = {
          kind: 'session-start',
          sessionId: event.sessionId,
          model: event.model,
          cwd: event.cwd,
          tools: event.tools,
          timestamp: ts
        }
        return {
          ...state,
          timeline: appended(state.timeline, item),
          freshStartPending: false,
          sessionId: event.sessionId,
          model: event.model,
          sessionEnded: false,
          exitCode: null,
          exitSignal: null,
          permissionMode: event.permissionMode ?? state.permissionMode,
          cliCommands: nextCliCommands(state.cliCommands, event)
        }
      }
      // The session it replaces never answered (Codex starts a new thread instead
      // of resuming an unused one): nothing to clear, the rows stay as they are.
      if (isRestart && !state.conversationAnswered) {
        return {
          ...state,
          timeline: withSessionRow(state.timeline, event),
          sessionId: event.sessionId,
          model: event.model,
          permissionMode: event.permissionMode ?? state.permissionMode,
          cliCommands: nextCliCommands(state.cliCommands, event)
        }
      }
      if (isRestart) {
        const item: TimelineItem = {
          kind: 'session-start',
          sessionId: event.sessionId,
          model: event.model,
          cwd: event.cwd,
          tools: event.tools,
          timestamp: ts
        }
        const fresh: ChatTimelineState = {
          ...initialState(),
          timeline: [item],
          // Every row before is gone: rows asked for earlier would land wrong.
          rowsEpoch: state.rowsEpoch + 1,
          sessionStarted: true,
          sessionId: event.sessionId,
          model: event.model,
          permissionMode: event.permissionMode ?? null,
          cliCommands: nextCliCommands(null, event),
          cliCommandDetails: state.cliCommandDetails,
          cliEffort: state.cliEffort
        }
        // A provider that announces its session only once a message reached it
        // (Claude): that message opened THIS conversation, it is not the old one's.
        return awaitingMessages(state).reduce(
          (next, message) => ({
            ...next,
            ...withUserRow(next, message),
            userMessagesSent: next.userMessagesSent + 1
          }),
          fresh
        )
      }
      if (state.sessionStarted) {
        return {
          ...state,
          sessionId: event.sessionId,
          model: event.model,
          permissionMode: event.permissionMode ?? state.permissionMode,
          cliCommands: nextCliCommands(state.cliCommands, event)
        }
      }
      const item: TimelineItem = {
        kind: 'session-start',
        sessionId: event.sessionId,
        model: event.model,
        cwd: event.cwd,
        tools: event.tools,
        timestamp: ts
      }
      // Prepend session-start: user messages may arrive in the timeline before turn-init
      // (optimistic user-sent dispatch races the stream). Keep session-start at the top.
      // Also clear any stale end-state: a fresh turn-init means a live process, which may
      // arrive AFTER a late process-exit from a prior (already-replaced) session during reset.
      return reindexRows({
        ...state,
        timeline: owning([item, ...state.timeline]),
        sessionStarted: true,
        sessionId: event.sessionId,
        model: event.model,
        sessionEnded: false,
        exitCode: null,
        exitSignal: null,
        permissionMode: event.permissionMode ?? state.permissionMode,
        cliCommands: nextCliCommands(state.cliCommands, event)
      })
    }
    case 'assistant-text': {
      // The saved block of a streamed row finalizes that row in place (same
      // index and key: no flicker); otherwise (replay, no stream) it is a row.
      const at = findStreamingRow(state, 'text', event.messageId)
      if (at >= 0) {
        const row = rowAt(state.timeline, at) as Extract<TimelineItem, { kind: 'text' }>
        return finalizeRow(state, at, { ...row, text: event.text, stream: undefined })
      }
      const item: TimelineItem = {
        kind: 'text',
        role: 'assistant',
        messageId: event.messageId,
        text: event.text,
        blockOrdinal: nextBlockOrdinal(state, 'text', event.messageId),
        timestamp: ts,
        parentToolUseId: event.parentToolUseId
      }
      const childIndex = registerChild(state, state.timeline.length, event.parentToolUseId)
      return {
        ...state,
        timeline: appended(state.timeline, item),
        childIndex,
        blockOrdinals: countBlock(state, 'text', event.messageId)
      }
    }
    case 'assistant-thinking': {
      const at = findStreamingRow(state, 'thinking', event.messageId)
      if (at >= 0) {
        const row = rowAt(state.timeline, at) as Extract<TimelineItem, { kind: 'thinking' }>
        return finalizeRow(state, at, {
          ...row,
          text: event.text,
          stream: undefined,
          hasSignature: event.hasSignature || row.hasSignature
        })
      }
      const item: TimelineItem = {
        kind: 'thinking',
        messageId: event.messageId,
        text: event.text,
        hasSignature: event.hasSignature,
        blockOrdinal: nextBlockOrdinal(state, 'thinking', event.messageId),
        timestamp: ts,
        parentToolUseId: event.parentToolUseId
      }
      const childIndex = registerChild(state, state.timeline.length, event.parentToolUseId)
      return {
        ...state,
        timeline: appended(state.timeline, item),
        childIndex,
        blockOrdinals: countBlock(state, 'thinking', event.messageId)
      }
    }
    case 'tool-call': {
      // Created by its streamed block already: the saved call carries the real
      // input (the stream only had partial JSON); preserve parentToolUseId.
      const existingIdx = state.toolIndex.get(event.id)
      if (existingIdx !== undefined) {
        const target = rowAtIfAny(state.timeline, existingIdx)
        if (target?.kind === 'tool') {
          const next: TimelineItem = {
            ...target,
            inputStreaming: undefined,
            invocation: {
              ...target.invocation,
              name: target.invocation.name || event.name,
              input: target.inputStreaming ? event.input : (target.invocation.input ?? event.input)
            }
          }
          const t = writable(state.timeline)
          t[existingIdx] = next
          return {
            ...state,
            timeline: t,
            streamingRows: withoutRowIn(state.streamingRows, existingIdx),
            live: dropLive(state.live, `tool:${event.id}`)
          }
        }
      }
      const invocation: ToolInvocation = {
        id: event.id,
        name: event.name,
        input: event.input,
        status: 'pending'
      }
      const item: TimelineItem = {
        kind: 'tool',
        invocation,
        timestamp: ts,
        parentToolUseId: event.parentToolUseId
      }
      const newIndex = state.toolIndex.with(event.id, state.timeline.length)
      const childIndex = registerChild(state, state.timeline.length, event.parentToolUseId)
      return attachPendingCommandTask(
        {
          ...state,
          timeline: appended(state.timeline, item),
          toolIndex: newIndex,
          childIndex
        },
        event.id
      )
    }
    case 'stream-message-start': {
      return {
        ...state,
        currentStreamMessageId: event.messageId,
        openBlocks: new Map()
      }
    }
    case 'stream-block-start': {
      const messageId = state.currentStreamMessageId
      if (!messageId) return state

      // A tool call shows at once (its name is known); its input streams into live json.
      if (event.blockType === 'tool_use') {
        const toolUseId = event.toolUseId ?? ''
        const invocation: ToolInvocation = {
          id: toolUseId,
          name: event.toolName ?? '',
          input: null,
          status: 'pending'
        }
        const item: TimelineItem = {
          kind: 'tool',
          invocation,
          inputStreaming: true,
          timestamp: ts,
          parentToolUseId: event.parentToolUseId
        }
        const timelineIndex = state.timeline.length
        const liveKey = `tool:${toolUseId}`
        const nextOpen = new Map(state.openBlocks)
        nextOpen.set(event.blockIndex, {
          timelineIndex,
          blockType: 'tool_use',
          toolUseId: event.toolUseId,
          toolName: event.toolName,
          messageId,
          liveKey
        })
        const nextToolIndex = event.toolUseId
          ? state.toolIndex.with(event.toolUseId, timelineIndex)
          : state.toolIndex
        const childIndex = registerChild(state, timelineIndex, event.parentToolUseId)
        return attachPendingCommandTask(
          {
            ...state,
            timeline: appended(state.timeline, item),
            openBlocks: nextOpen,
            toolIndex: nextToolIndex,
            childIndex,
            streamingRows: withRowIn(state.streamingRows, timelineIndex),
            live: setLive(state.live, { key: liveKey, text: '', json: '' })
          },
          toolUseId
        )
      }

      // Thinking shows at once: summarized thinking text arrives late, in a burst.
      if (event.blockType === 'thinking') {
        const blockOrdinal = nextBlockOrdinal(state, 'thinking', messageId)
        const item: TimelineItem = {
          kind: 'thinking',
          messageId,
          text: '',
          hasSignature: false,
          blockOrdinal,
          stream: 'open',
          timestamp: ts,
          parentToolUseId: event.parentToolUseId
        }
        const timelineIndex = state.timeline.length
        const liveKey = `thinking:${messageId}:${blockOrdinal}`
        const nextOpen = new Map(state.openBlocks)
        nextOpen.set(event.blockIndex, { timelineIndex, blockType: 'thinking', messageId, liveKey })
        const childIndex = registerChild(state, timelineIndex, event.parentToolUseId)
        return {
          ...state,
          timeline: appended(state.timeline, item),
          openBlocks: nextOpen,
          childIndex,
          blockOrdinals: countBlock(state, 'thinking', messageId),
          streamingRows: withRowIn(state.streamingRows, timelineIndex),
          live: setLive(state.live, { key: liveKey, text: '', json: '' })
        }
      }

      // Text: the row comes with its first non-empty delta (no empty placeholder).
      const nextOpen = new Map(state.openBlocks)
      nextOpen.set(event.blockIndex, { timelineIndex: -1, blockType: 'text', messageId })
      return { ...state, openBlocks: nextOpen }
    }
    case 'stream-block-delta': {
      const open = state.openBlocks.get(event.blockIndex)
      if (!open) return state

      if (open.timelineIndex === -1) {
        if (open.blockType !== 'text' || event.deltaType !== 'text' || !event.text) return state
        const messageId = open.messageId ?? state.currentStreamMessageId ?? ''
        const blockOrdinal = nextBlockOrdinal(state, 'text', messageId)
        const item: TimelineItem = {
          kind: 'text',
          role: 'assistant',
          messageId,
          text: '',
          blockOrdinal,
          stream: 'open',
          timestamp: ts,
          parentToolUseId: event.parentToolUseId
        }
        const liveKey = `text:${messageId}:${blockOrdinal}`
        const at = state.timeline.length
        const nextOpen = new Map(state.openBlocks)
        nextOpen.set(event.blockIndex, { ...open, timelineIndex: at, liveKey })
        const childIndex = registerChild(state, at, event.parentToolUseId)
        return {
          ...state,
          timeline: appended(state.timeline, item),
          openBlocks: nextOpen,
          childIndex,
          blockOrdinals: countBlock(state, 'text', messageId),
          streamingRows: withRowIn(state.streamingRows, at),
          live: setLive(state.live, { key: liveKey, text: event.text, json: '' })
        }
      }

      if (event.deltaType === 'signature') {
        // Structural, once per block: the row records that the CLI signed it.
        const target = rowAtIfAny(state.timeline, open.timelineIndex)
        if (target?.kind !== 'thinking' || target.hasSignature) return state
        const t = writable(state.timeline)
        t[open.timelineIndex] = { ...target, hasSignature: true }
        return { ...state, timeline: t }
      }
      // Everything else streams into the live block only — the timeline is untouched.
      const key = open.liveKey
      const live = liveBlockOf(state.live, key)
      if (!live || !event.text) return state
      const next: LiveBlock =
        event.deltaType === 'input_json'
          ? { ...live, json: live.json + event.text }
          : { ...live, text: live.text + event.text }
      return { ...state, live: setLive(state.live, next) }
    }
    case 'stream-block-stop': {
      const open = state.openBlocks.get(event.blockIndex)
      if (!open) return state
      const nextOpen = new Map(state.openBlocks)
      nextOpen.delete(event.blockIndex)
      const settled = settleRow({ ...state, openBlocks: nextOpen }, open.timelineIndex, 'closed')
      return settled
    }
    case 'stream-message-stop':
      return { ...state, currentStreamMessageId: null, openBlocks: new Map() }
    case 'tool-result': {
      // Canonical sub-agent completion signal. Every Task tool_use → exactly
      // one tool_result by SDK contract; closing the sub-agent row here is
      // immune to optional/advisory system events being missing or renamed.
      const baseState = closeSubAgentForToolResult(state, event)
      const idx = baseState.toolIndex.get(event.toolUseId)
      if (idx === undefined) {
        const invocation: ToolInvocation = {
          id: event.toolUseId,
          name: '',
          input: null,
          status: event.isError ? 'error' : 'done',
          result: {
            rawContent: event.rawContent,
            structured: event.structured,
            isError: event.isError
          }
        }
        const item: TimelineItem = {
          kind: 'tool',
          invocation,
          timestamp: ts,
          parentToolUseId: event.parentToolUseId
        }
        const newIndex = baseState.toolIndex.with(event.toolUseId, baseState.timeline.length)
        const childIndex = registerChild(
          baseState,
          baseState.timeline.length,
          event.parentToolUseId
        )
        return attachPendingCommandTask(
          {
            ...baseState,
            timeline: appended(baseState.timeline, item),
            toolIndex: newIndex,
            childIndex
          },
          event.toolUseId
        )
      }
      const target = rowAt(baseState.timeline, idx)
      if (target.kind !== 'tool') return baseState
      const nextInvocation: ToolInvocation = {
        ...target.invocation,
        // A new result: what a preview read from the old one no longer holds.
        ...(target.invocation.toolPreview?.files || target.invocation.toolPreview?.artifacts
          ? {
              toolPreview: {
                ...target.invocation.toolPreview,
                files: undefined,
                artifacts: undefined
              }
            }
          : {}),
        status: event.isError ? 'error' : 'done',
        result: {
          rawContent: event.rawContent,
          structured: event.structured,
          isError: event.isError
        }
      }
      const nextTimeline = writable(baseState.timeline)
      // A PreToolUse hook blocked it: the card shows the block, the hook's row folds in.
      const hookAt = event.isError
        ? blockingHookIndex(baseState.timeline, idx, event.rawContent)
        : -1
      const hook = hookAt >= 0 ? rowAt(baseState.timeline, hookAt) : undefined
      if (hook?.kind === 'hook') {
        nextInvocation.blockedBy = {
          hookId: hook.hookId,
          hookName: hook.hookName,
          text: hook.text.trim(),
          audience: hook.audience
        }
        nextTimeline[hookAt] = { ...hook, foldedInto: target.invocation.id }
      }
      nextTimeline[idx] = { ...target, invocation: nextInvocation }
      return { ...baseState, timeline: nextTimeline }
    }
    case 'result': {
      // Collect this turn's assistant text (back to the last user-text or start) for Copy.
      const texts: Array<string | ChatTextBlockRef> = []
      for (let i = state.timeline.length - 1; i >= 0; i--) {
        const it = rowAt(state.timeline, i)
        if (it.kind === 'user-text') break
        if (it.kind === 'text' && it.role === 'assistant') texts.unshift(it.textDetail ?? it.text)
        if (it.kind === 'codex-plan') texts.unshift(it.text)
        if (it.kind === 'command-output') texts.unshift(it.text)
      }
      const deferredCopy = texts.some((text) => typeof text !== 'string')
      const copyText = texts.length > 0 && !deferredCopy ? texts.join('\n\n') : null
      const { usage, turnCostUsd } = applyResultCost(state.usage, state.model, event)
      // The CLI's end of a turn the user stopped (Stop, or a prompt's plain "No"):
      // an end, not a failure.
      const stopped =
        event.subtype === 'interrupted' ||
        (typeof event.terminalReason === 'string' && event.terminalReason.startsWith('aborted'))
      const item: TimelineItem = {
        kind: 'result',
        model: state.model,
        tokenUsage: event.usage
          ? {
              inputTokens:
                event.usage.inputTokens +
                event.usage.cacheReadInputTokens +
                event.usage.cacheCreationInputTokens,
              outputTokens: event.usage.outputTokens
            }
          : undefined,
        subtype: event.subtype,
        isError: event.isError && !stopped,
        durationMs: event.durationMs,
        totalCostUsd: event.totalCostUsd,
        ...(turnCostUsd !== undefined ? { turnCostUsd } : {}),
        numTurns: event.numTurns,
        text: event.text,
        copyText,
        ...(deferredCopy ? { copySources: texts } : {}),
        timestamp: ts
      }
      // A turn that failed without any reply: its error text (an expired login,
      // an API error) must be readable, not tucked inside the result footer.
      const turnError: TimelineItem[] =
        event.isError && !stopped && event.text && texts.length === 0
          ? [{ kind: 'turn-error', text: event.text, timestamp: ts }]
          : []
      // Mark any tools the SDK denied this turn — `result.permissionDenials`
      // is the authoritative source (e.g. `ExitPlanMode` in plan mode).
      const baseState = stopped ? failInFlightSubAgents(state, 'interrupted') : state
      const nextTimeline = appended(baseState.timeline, ...turnError, item)
      const denials = Array.isArray(event.permissionDenials) ? event.permissionDenials : []
      for (const denial of denials) {
        const id = (denial as { tool_use_id?: string } | null)?.tool_use_id
        if (!id) continue
        const idx = state.toolIndex.get(id)
        if (idx === undefined) continue
        const target = rowAtIfAny(nextTimeline, idx)
        if (target?.kind !== 'tool' || target.invocation.denied) continue
        nextTimeline[idx] = {
          ...target,
          invocation: { ...target.invocation, status: 'denied', denied: true }
        }
      }
      // What the turn's file tools changed: its row goes right before the result.
      const filesChanged = turnFilesChangedRow(nextTimeline)
      if (filesChanged) nextTimeline.splice(nextTimeline.length - 1, 0, filesChanged)
      // Providers can end an interrupted turn without a host Stop event (e.g.
      // Codex's interrupted result). Keep the boundary visible even when result
      // metadata is hidden, and don't promote progress text into a final answer.
      // A persisted Stop already closed the turn and supplied its marker.
      if (stopped && transcriptTurnOpen(state)) {
        nextTimeline.splice(nextTimeline.length - 1, 0, { kind: 'interrupted', timestamp: ts })
      }
      return {
        ...baseState,
        timeline: nextTimeline,
        // A new turn starts after the result row; its blocks count from 0.
        turnStart: nextTimeline.length,
        blockOrdinals: EMPTY_ORDINALS,
        lastResult: item,
        // Capped: after Stop (or a prompt's "No") the persisted `interrupted`
        // already closed the turn, and the CLI still sends the aborted turn's
        // result — counting it would mark the NEXT turn finished at its start.
        // An agent-started turn's result closes that turn, never a user's: a
        // message sent meanwhile is answered after it.
        resultCount: state.agentTurnOpen
          ? state.resultCount
          : Math.min(state.resultCount + 1, state.userMessagesSent),
        agentTurnOpen: false,
        // Defensive: a result terminates the turn. `stream-message-stop` should
        // already have cleared these, but if the SDK closes a turn without one
        // (rate-limit, error path, network drop after partial stream) the typing
        // indicator would otherwise read "Writing…" off a stranded open block.
        openBlocks: state.openBlocks.size > 0 ? new Map() : state.openBlocks,
        currentStreamMessageId: null,
        compacting: false,
        usage
      }
    }
    case 'api-retry': {
      const latest = {
        attempt: event.attempt,
        maxRetries: event.maxRetries,
        delayMs: event.delayMs,
        error: event.error,
        errorStatus: event.errorStatus,
        timestamp: ts
      }
      // The next attempt of the loop the last row shows (nothing happened
      // between them): that row, updated. Else a new loop, a new row.
      const at = state.timeline.length - 1
      const last = state.timeline[at]
      if (last?.kind === 'api-retry' && event.attempt > last.attempt) {
        const t = writable(state.timeline)
        t[at] = { ...last, ...latest }
        return { ...state, timeline: t }
      }
      return {
        ...state,
        timeline: appended<TimelineItem | undefined>(state.timeline, {
          kind: 'api-retry',
          ...latest,
          firstTimestamp: ts
        })
      }
    }
    case 'rate-limit':
      // Suppress 'allowed' / 'allowed_warning' — informational, not actionable. Only surface
      // blocked / exceeded / hard-limit statuses.
      if (event.status.startsWith('allowed')) return state
      return {
        ...state,
        timeline: appended(state.timeline, {
          kind: 'rate-limit',
          status: event.status,
          timestamp: ts
        })
      }
    case 'sub-agent': {
      // No tool id = no row it could belong to (rows saved before the driver
      // resolved `task_updated` by task id carry an empty one).
      if (!event.toolUseId) return state
      // A command's task (a Monitor, a run_in_background Bash) reported with the
      // sub-agent frame: a resumed CLI's notice for the previous process's
      // orphans, which its tracker never saw start. It ends that command.
      const command = commandTaskAt(state, event.toolUseId)
      if (command) {
        const ended = endedCommandStatus(event.status)
        return ended && command.status === 'running'
          ? setCommandTask(state, event.toolUseId, { ...command, status: ended })
          : state
      }
      // Every `task_*` system event is treated as enrichment of an in-flight
      // row. The row is closed (→ 'completed'/'failed') only by the outer Task
      // tool's `tool-result` event — see `case 'tool-result'` below. This
      // anchors completion on a contract-guaranteed signal, immune to
      // missing/renamed/reshaped `task_notification` events.
      //
      // Back-compat: persisted events from before the rename carry legacy
      // phase strings ('started'/'updated'/'notification'). Normalize to
      // 'in-flight' on intake so replay still works — tool-result events
      // were also persisted, so they re-close the row.
      const incomingPhase = normalizeSubAgentPhase(event.phase)
      const id = event.toolUseId
      const existingIdx = id ? state.subAgentIndex.get(id) : undefined
      if (existingIdx !== undefined) {
        const target = rowAtIfAny(state.timeline, existingIdx)
        if (target?.kind === 'sub-agent') {
          // Don't regress a terminal state. Late notification after tool-result
          // is rare but possible (out-of-order delivery).
          const isTerminal = target.phase === 'completed' || target.phase === 'failed'
          const backgrounded = target.backgrounded ?? event.backgrounded
          const next: TimelineItem = {
            ...target,
            ...(backgrounded ? { backgrounded } : {}),
            // A background run's end is its notification; a foreground run's
            // is its tool-result (`case 'tool-result'`).
            phase: isTerminal
              ? target.phase
              : backgrounded
                ? (endedSubAgentPhase(event.status) ?? incomingPhase)
                : incomingPhase,
            description: event.description ?? target.description,
            status: event.status ?? target.status,
            summary: event.summary ?? target.summary,
            durationMs: event.usage?.durationMs ?? target.durationMs,
            toolUses: event.usage?.toolUses ?? target.toolUses,
            totalTokens: event.usage?.totalTokens ?? target.totalTokens
          }
          const t = writable(state.timeline)
          t[existingIdx] = next
          // A background sub-agent ended: the agent may open a turn to answer it.
          const endedInBackground =
            !isTerminal && backgrounded && next.kind === 'sub-agent' && next.phase !== 'in-flight'
          return {
            ...state,
            timeline: t,
            turnTriggers: endedInBackground
              ? [
                  ...state.turnTriggers,
                  {
                    toolUseId: id,
                    ...(next.description ? { description: next.description } : {}),
                    ...(next.phase === 'failed' ? { failed: true as const } : {})
                  }
                ]
              : state.turnTriggers,
            inFlightSubAgents:
              next.phase === 'in-flight'
                ? withRowIn(state.inFlightSubAgents, existingIdx)
                : withoutRowIn(state.inFlightSubAgents, existingIdx)
          }
        }
      }
      // No row yet: a notification of a task that already ended (an orphan of a
      // previous process) is a row that ended, never one left running.
      const phase = endedSubAgentPhase(event.status) ?? incomingPhase
      const spawnedInTurn = openTurn(state)
      const item: TimelineItem = {
        kind: 'sub-agent',
        toolUseId: id,
        phase,
        ...(spawnedInTurn !== null ? { spawnedInTurn } : {}),
        description: event.description,
        status: event.status,
        summary: event.summary,
        durationMs: event.usage?.durationMs,
        toolUses: event.usage?.toolUses,
        totalTokens: event.usage?.totalTokens,
        timestamp: ts,
        parentToolUseId: event.parentToolUseId,
        ...(event.backgrounded ? { backgrounded: event.backgrounded } : {})
      }
      const at = state.timeline.length
      const nextIdx = writableMap(state.subAgentIndex)
      if (id) nextIdx.set(id, at)
      const childIndex = registerChild(state, at, event.parentToolUseId)
      return {
        ...state,
        timeline: appended(state.timeline, item),
        subAgentIndex: nextIdx,
        childIndex,
        inFlightSubAgents:
          phase === 'in-flight' ? withRowIn(state.inFlightSubAgents, at) : state.inFlightSubAgents
      }
    }
    case 'agent-plan': {
      // Codex pushes `turn/plan/updated` repeatedly as the plan evolves.
      // Collapse consecutive updates within the same turn into one card:
      // scan back from the tail; if a `plan` item precedes any turn boundary
      // (user-text / result / session-start), replace it in place — else
      // append a fresh card for this turn.
      const item: TimelineItem = {
        kind: 'plan',
        steps: event.steps,
        explanation: event.explanation,
        timestamp: ts
      }
      for (let i = state.timeline.length - 1; i >= 0; i--) {
        const it = rowAt(state.timeline, i)
        if (it.kind === 'user-text' || it.kind === 'result' || it.kind === 'session-start') {
          break
        }
        if (it.kind === 'plan') {
          const next = writable(state.timeline)
          next[i] = { ...item, timestamp: it.timestamp }
          return { ...state, timeline: next }
        }
      }
      return { ...state, timeline: appended(state.timeline, item) }
    }
    case 'codex-plan': {
      const at = state.timeline.findIndex(
        (row) => row?.kind === 'codex-plan' && row.planId === event.planId
      )
      if (at >= 0) {
        const previous = rowAt(state.timeline, at) as Extract<TimelineItem, { kind: 'codex-plan' }>
        const next = writable(state.timeline)
        next[at] = {
          ...previous,
          text: event.phase === 'completed' ? event.text : previous.text + event.text,
          phase: event.phase
        }
        return { ...state, timeline: next }
      }
      return {
        ...state,
        timeline: appended(state.timeline, {
          kind: 'codex-plan',
          planId: event.planId,
          turnId: event.turnId,
          text: event.text,
          phase: event.phase,
          timestamp: ts
        })
      }
    }
    case 'codex-plan-decision':
      return { ...state, timeline: appended(state.timeline, { ...event, timestamp: ts }) }
    case 'compact-status': {
      if (event.phase === 'started')
        return state.compacting ? state : { ...state, compacting: true }
      if (event.phase === 'succeeded') {
        // The divider lands with the `compact-boundary` that follows.
        return state.compacting ? { ...state, compacting: false } : state
      }
      const item: TimelineItem = {
        kind: 'compaction',
        outcome: 'failed',
        error: event.error,
        timestamp: ts
      }
      return { ...state, timeline: appended(state.timeline, item), compacting: false }
    }
    case 'compact-boundary': {
      const item: TimelineItem = {
        kind: 'compaction',
        outcome: 'compacted',
        trigger: event.trigger,
        preTokens: event.preTokens,
        timestamp: ts
      }
      return {
        ...state,
        timeline: appended(state.timeline, item),
        compacting: false,
        // The CLI's post-compaction count excludes the system prompt + tools;
        // the next call's usage reports the real new size.
        usage: { ...state.usage, contextTokens: null }
      }
    }
    case 'command-output': {
      // A failed `/compact` reports its reason twice: on the status frame
      // (already shown as the failed compaction row) and as command output.
      if (event.command === 'compact' && isCurrentTurnCompactionError(state, event.text)) {
        return state
      }
      const item: TimelineItem = {
        kind: 'command-output',
        id: event.id,
        // A failed custom command doesn't name itself; the `/name …` just sent does.
        command: event.command ?? (event.isError ? lastSentCommand(state.timeline) : null),
        text: event.text,
        ...(event.isError ? { isError: true } : {}),
        timestamp: ts
      }
      return { ...state, timeline: appended(state.timeline, item) }
    }
    case 'hook-output': {
      const item: TimelineItem = {
        kind: 'hook',
        hookId: event.hookId,
        hookName: event.hookName,
        hookEvent: event.hookEvent,
        effect: event.effect,
        audience: event.audience,
        text: event.text,
        ...(event.exitCode !== undefined ? { exitCode: event.exitCode } : {}),
        timestamp: ts
      }
      return { ...state, timeline: appended(state.timeline, item) }
    }
    case 'workspace-changes': {
      // A workspace capture belongs to the tab, never to a helper's row.
      const item: TimelineItem = {
        ...event,
        parentToolUseId: undefined,
        id: `workspace:${event.captureId}`,
        timestamp: ts
      }
      const at = state.workspaceIndex.get(event.captureId)
      if (at !== undefined) {
        const previous = rowAt(state.timeline, at)
        const timeline = writable(state.timeline)
        timeline[at] = { ...item, timestamp: previous.timestamp }
        return { ...state, timeline }
      }
      return {
        ...state,
        workspaceIndex: state.workspaceIndex.with(event.captureId, state.timeline.length),
        timeline: appended(state.timeline, item)
      }
    }
    case 'notice': {
      const freshStart = event.code === 'resume-failed-fresh-start'
      // The lost conversation never answered: nothing is forgotten, no news.
      if (freshStart && !state.conversationAnswered) return state
      const item: TimelineItem = {
        kind: 'notice',
        id: event.id,
        level: event.level,
        text: event.text,
        ...(event.code ? { code: event.code } : {}),
        timestamp: ts
      }
      return {
        ...state,
        timeline: appended(state.timeline, item),
        // A failed resume: the next new session starts below the history.
        freshStartPending: freshStart ? true : state.freshStartPending,
        conversationAnswered: freshStart ? false : state.conversationAnswered
      }
    }
    case 'session-move': {
      if (event.phase === 'pending')
        return { ...state, pendingMove: { from: event.from, to: event.to } }
      const cleared = state.pendingMove ? { ...state, pendingMove: null } : state
      if (event.phase === 'cancelled') return cleared
      const stopped = stoppedWorkText(event.stopped)
      const item: TimelineItem = {
        kind: 'notice',
        id: `session-moved:${state.timeline.length}`,
        level: stopped ? 'warning' : 'info',
        text: `Agent moved to ${event.to}${stopped ? ` — stopped ${stopped}` : ''}`,
        code: 'session-moved',
        timestamp: ts
      }
      return { ...cleared, timeline: appended(cleared.timeline, item) }
    }
    case 'stderr':
      return {
        ...state,
        timeline: appended(state.timeline, { kind: 'stderr', text: event.text, timestamp: ts })
      }
    case 'process-exit': {
      // Older buffers recorded the watchdog notice, but no exit provenance.
      const tail =
        state.timeline.length > 0 ? rowAt(state.timeline, state.timeline.length - 1) : undefined
      const reason =
        event.reason ??
        (tail?.kind === 'notice' && tail.code === 'watchdog-killed' ? 'watchdog' : undefined)
      // Process exited. If we were mid-turn, heal counters + clear stream state
      // so inFlight drops and the typing indicator clears. Without this, a crash
      // mid-stream leaves "Writing…" stuck forever even after the buffer replay.
      const healed = failInFlightSubAgents(
        endRunningCommandTasks(healOrphanedTurn(endAgentTurn(state, ts), ts, reason)),
        'stopped',
        'process'
      )
      return {
        ...healed,
        sessionEnded: true,
        exitCode: event.code,
        exitSignal: event.signal,
        compacting: false
      }
    }
    case 'error': {
      const code = agentProblemCode(event.detail)
      if (code) {
        const { binary, path } = event.detail as { binary?: unknown; path?: unknown }
        // The same failure again with no start between (a retry, an auto-restart):
        // the open card counts it instead of a stack of identical cards.
        const open =
          state.openAgentProblem === null
            ? undefined
            : rowAt(state.timeline, state.openAgentProblem)
        if (
          open?.kind === 'agent-problem' &&
          open.code === code &&
          open.message === event.message
        ) {
          const timeline = writable(state.timeline)
          timeline[state.openAgentProblem!] = {
            ...open,
            attempts: (open.attempts ?? 1) + 1,
            timestamp: ts
          }
          return { ...state, timeline }
        }
        return {
          ...state,
          openAgentProblem: state.timeline.length,
          timeline: appended<TimelineItem | undefined>(state.timeline, {
            kind: 'agent-problem',
            code,
            message: event.message,
            ...(typeof binary === 'string' ? { binary } : {}),
            ...(typeof path === 'string' ? { path } : {}),
            timestamp: ts
          })
        }
      }
      return {
        ...state,
        timeline: appended(state.timeline, {
          kind: 'turn-error',
          text: event.message,
          timestamp: ts
        })
      }
    }
    case 'unknown':
      // Silently drop — already logged main-side as `[chat-parser] unknown event type=X`.
      // UI noise w/ no signal; wire the event in the adapter when we learn what it is.
      return state
    case 'control-response':
      // Transport intercepts these before they reach the timeline reducer to
      // resolve the matching `sendControlRequest` promise. The case here
      // exists only for exhaustive-switch type-safety; reaching it would mean
      // transport leaked a control_response — defensive no-op.
      return state
    case 'permission-request':
    case 'permission-resolved':
    case 'permission-cancelled':
      // Prompt state lives in `prompts` (post-pass `applyPromptEvent`). No
      // timeline item: the originating tool_use already has its own card, and
      // the prompt dock answers it.
      return state
    case 'permission-mode-changed':
      // Mid-session switch (plan approval, a prompt's mode row). Same field
      // turn-init feeds; the mode pill follows it.
      return { ...state, permissionMode: event.mode }
    case 'host-control-request':
      // Transport-internal (answered by the driver, never emitted).
      return state
    case 'turn-started':
    case 'heartbeat':
    case 'command-lifecycle':
    case 'user-replay':
    case 'cli-task':
      // Transport-internal; never broadcast. Defensive no-op.
      return state
    case 'command-task':
      return applyCommandTask(state, event)
    case 'background-notification':
      return withTurnNotification(state, event)
    case 'scheduled-prompt':
      // A schedule ran its prompt: tracked by the post-pass (`applySchedules`).
      return state
    case 'command-task-output': {
      const view = commandTaskAt(state, event.toolUseId)
      if (!view) return state
      return setCommandTask(state, event.toolUseId, {
        ...view,
        finalOutput: {
          output: event.output,
          totalBytes: event.totalBytes,
          truncated: event.truncated
        }
      })
    }
    case 'cli-command-details': {
      const cliCommandDetails = cliCommandDetailsFromList(event.commands)
      if (!state.cliCommands?.slashCommands.length && event.commands.length > 0) {
        return {
          ...state,
          cliCommandDetails,
          cliCommands: {
            slashCommands: event.commands.map((c) => c.name),
            terminalSlashCommands: [],
            skills: [],
            cliVersion: null
          }
        }
      }
      return { ...state, cliCommandDetails }
    }
    case 'cli-models':
      // Read through `chat.getModels` (stored per project), not the timeline.
      return state
    case 'cli-effort':
      return state.cliEffort === event.effort ? state : { ...state, cliEffort: event.effort }
    case 'context-usage':
      // Codex reports the context directly (Claude: `applyContextUsage` from its calls).
      if (
        state.usage.contextTokens === event.contextTokens &&
        state.usage.contextWindow === event.contextWindow
      ) {
        return state
      }
      return {
        ...state,
        usage: {
          ...state.usage,
          contextTokens: event.contextTokens,
          contextWindow: event.contextWindow
        }
      }
    case 'user-message-delivery':
      return applyTransportEvent(state, event, ts)
    case 'session-spawn':
      // Bg-shell scoping bookkeeping (handled by applyBgShellEvent post-pass).
      // No timeline item — this is process-lifecycle metadata, not chat content.
      // Also clears any prior end-state: a fresh spawn means a live process,
      // even if no turn-init has fired yet (idle agent waiting for user msg).
      // Without this, "Session ended" sticks in the UI after restart until
      // the first user message triggers turn-init.
      //
      // Flip `notStarted` off — the OS subprocess is now running. ChatPanel
      // uses `notStarted` to suppress the "Session ended, click to restart"
      // banner on hydrate-only tabs (where `sessionEnded` is false but no
      // process has started yet).
      // A new process: the previous one's streams, commands and sub-agents are
      // gone with it.
      return {
        ...failInFlightSubAgents(
          endRunningCommandTasks(resolveAgentProblem(settleStreams(state))),
          'stopped',
          'process'
        ),
        currentSpawnId: event.spawnId,
        sessionEnded: false,
        exitCode: null,
        exitSignal: null,
        notStarted: false
      }
  }
}

// --- token streaming (plan 3.2) ------------------------------------------------

/**
 * The row's stable key: `text:<messageId>:<n>` / `thinking:<messageId>:<n>` (n-th
 * block of that kind in its message — the same live and on replay), or
 * `tool:<id>`. It also names the row's live block in `state.live`.
 */
export function streamKeyOf(item: TimelineItem): string | undefined {
  if (item.kind === 'text' || item.kind === 'thinking') {
    return item.blockOrdinal === undefined
      ? undefined
      : `${item.kind}:${item.messageId}:${item.blockOrdinal}`
  }
  if (item.kind === 'tool') return `tool:${item.invocation.id}`
  return undefined
}

function nextBlockOrdinal(
  state: ChatTimelineState,
  kind: 'text' | 'thinking',
  messageId: string
): number {
  // A message's blocks all belong to one turn: none sits before its last result.
  // Counted as rows are added (`countBlock`), reset by each result row.
  return state.blockOrdinals.get(ordinalKey(kind, messageId)) ?? 0
}

/** The newest still-streaming row of `kind` in message `messageId`, or -1. */
function findStreamingRow(
  state: ChatTimelineState,
  kind: 'text' | 'thinking',
  messageId: string
): number {
  // Every streaming row has a live block: none, no streaming row.
  if (state.live.length === 0) return -1
  // Streams end with their turn (settled at its result): every streaming row is
  // in this turn, and `streamingRows` names them.
  for (let k = state.streamingRows.length - 1; k >= 0; k--) {
    const i = state.streamingRows[k]
    if (i < state.turnStart) break
    const it = rowAt(state.timeline, i)
    if (
      (it.kind === 'text' || it.kind === 'thinking') &&
      it.kind === kind &&
      it.messageId === messageId &&
      it.stream !== undefined
    )
      return i
  }
  return -1
}

function setLive(live: LiveBlocks, block: LiveBlock): LiveBlocks {
  for (let i = 0; i < live.length; i++) {
    if (live[i].key !== block.key) continue
    const next = live.slice()
    next[i] = block
    return next
  }
  return [...live, block]
}

function dropLive(live: LiveBlocks, key: string | undefined): LiveBlocks {
  if (!key) return live
  const at = live.findIndex((b) => b.key === key)
  if (at < 0) return live
  if (live.length === 1) return EMPTY_LIVE
  return live.filter((_, i) => i !== at)
}

/** Replace the row at `at` with its final version; its live block is done. */
function finalizeRow(state: ChatTimelineState, at: number, row: TimelineItem): ChatTimelineState {
  const t = writable(state.timeline)
  t[at] = row
  return {
    ...state,
    timeline: t,
    streamingRows: streamingAfter(state, at, row),
    live: dropLive(state.live, streamKeyOf(row))
  }
}

/** A tool call's streamed input JSON (fallback when no saved call replaced it). */
function parseToolJson(json: string): unknown {
  if (!json) return null
  try {
    return JSON.parse(json)
  } catch {
    return json
  }
}

/**
 * End the stream of the row at `at`, keeping what streamed into it:
 * `closed` (its block stopped; a saved event may still finalize it) or
 * `final` (its turn ended; nothing more will come).
 */
function settleRow(
  state: ChatTimelineState,
  at: number,
  mode: 'closed' | 'final'
): ChatTimelineState {
  const row = at >= 0 ? rowAtIfAny(state.timeline, at) : undefined
  if (!row) return state
  const key = streamKeyOf(row)
  const live = liveBlockOf(state.live, key)
  if (row.kind === 'text' || row.kind === 'thinking') {
    if (row.stream === undefined) return state
    const text = row.stream === 'open' && live ? live.text : row.text
    const t = writable(state.timeline)
    if (mode === 'closed') {
      // Its live block stays until the saved event finalizes it: a row that
      // still streams always has one (so an empty `live` means none does).
      t[at] = { ...row, text, stream: 'closed' }
      return { ...state, timeline: t }
    }
    t[at] = { ...row, text, stream: undefined }
    return {
      ...state,
      timeline: t,
      streamingRows: withoutRowIn(state.streamingRows, at),
      live: dropLive(state.live, key)
    }
  }
  if (row.kind === 'tool' && row.inputStreaming) {
    const input = row.invocation.input ?? parseToolJson(live?.json ?? '')
    const t = writable(state.timeline)
    t[at] = { ...row, inputStreaming: undefined, invocation: { ...row.invocation, input } }
    return {
      ...state,
      timeline: t,
      streamingRows: withoutRowIn(state.streamingRows, at),
      live: dropLive(state.live, key)
    }
  }
  return state
}

/** End every stream still open (turn end, process end): rows keep what they got. */
function settleStreams(state: ChatTimelineState): ChatTimelineState {
  // Nothing streams: no live block (every streaming row has one), no open block.
  if (state.live.length === 0 && state.openBlocks.size === 0) return state
  let next = state
  // Rows of an earlier turn were settled at its end (its `result` row): this
  // turn's streaming rows, newest first.
  const rows = state.streamingRows
  for (let k = rows.length - 1; k >= 0 && rows[k] >= state.turnStart; k--) {
    next = settleRow(next, rows[k], 'final')
  }
  return {
    ...next,
    live: EMPTY_LIVE,
    openBlocks: next.openBlocks.size > 0 ? new Map() : next.openBlocks,
    currentStreamMessageId: null
  }
}

// --- command tasks (plan 3.9) --------------------------------------------------

function commandTaskAt(state: ChatTimelineState, toolUseId: string): CommandTaskView | undefined {
  const indexed = state.commandTasks.get(toolUseId)
  if (indexed) return indexed
  // A late update to a finished task can load its sealed tool row on demand.
  const row = rowAtIfAny(state.timeline, state.toolIndex.get(toolUseId))
  return row?.kind === 'tool' ? row.invocation.task : undefined
}

/** Attach a task the CLI reported before its tool row arrived. */
function attachPendingCommandTask(state: ChatTimelineState, toolUseId: string): ChatTimelineState {
  const task = state.commandTasks.get(toolUseId)
  return task ? setCommandTask(state, toolUseId, task) : state
}

/** The tool row owns the view. The index tracks running and unattached tasks. */
function setCommandTask(
  state: ChatTimelineState,
  toolUseId: string,
  view: CommandTaskView
): ChatTimelineState {
  const at = state.toolIndex.get(toolUseId)
  const row = rowAtIfAny(state.timeline, at)
  const keepIndexed = view.status === 'running' || row?.kind !== 'tool'
  let commandTasks = state.commandTasks
  if (keepIndexed || state.commandTasks.has(toolUseId)) {
    commandTasks = writableMap(state.commandTasks)
    if (keepIndexed) commandTasks.set(toolUseId, view)
    else commandTasks.delete(toolUseId)
  }
  if (at === undefined || row?.kind !== 'tool') return { ...state, commandTasks }
  const t = writable(state.timeline)
  t[at] = { ...row, invocation: { ...row.invocation, task: view } }
  return { ...state, timeline: t, commandTasks }
}

function applyCommandTask(
  state: ChatTimelineState,
  event: Extract<AgentEvent, { kind: 'command-task' }>
): ChatTimelineState {
  const prev = commandTaskAt(state, event.toolUseId)
  const view: CommandTaskView = {
    taskId: event.taskId,
    status: event.status,
    backgrounded: event.backgrounded,
    ...(event.description ? { description: event.description } : {}),
    ...(event.startedAt !== undefined ? { startedAt: event.startedAt } : {}),
    ...(event.endedAt !== undefined ? { endedAt: event.endedAt } : {}),
    ...(prev?.finalOutput ? { finalOutput: prev.finalOutput } : {})
  }
  return setCommandTask(state, event.toolUseId, view)
}

/** The process is gone: its running commands went with it. */
function endRunningCommandTasks(state: ChatTimelineState): ChatTimelineState {
  let next = state
  for (const [toolUseId, view] of state.commandTasks) {
    if (view.status === 'running')
      next = setCommandTask(next, toolUseId, { ...view, status: 'killed' })
  }
  return next
}

/** `{attachments}` for a message's content when it has any (spread into its item). */
function attachmentsOf(content: UserContentBlock[] | undefined): {
  attachments?: ChatAttachment[]
} {
  const files = content ? userMessageAttachments(content) : []
  return files.length > 0 ? { attachments: files } : {}
}

/** Next `cliCommands` for a turn-init: unchanged content keeps the old reference; no list keeps what was known. */
function nextCliCommands(
  prev: CliCommandList | null,
  event: Extract<AgentEvent, { kind: 'turn-init' }>
): CliCommandList | null {
  const next = cliCommandListFromTurnInit(event)
  if (!next || sameCliCommandList(prev, next)) return prev
  return next
}

/** True when the current turn (after the last user-text) holds a failed compaction with this error. */
function isCurrentTurnCompactionError(state: ChatTimelineState, text: string): boolean {
  for (let i = state.timeline.length - 1; i >= 0; i--) {
    const it = rowAt(state.timeline, i)
    if (it.kind === 'user-text') return false
    if (it.kind === 'compaction' && it.outcome === 'failed') {
      return (it.error ?? '').trim() === text.trim()
    }
  }
  return false
}

/** Command name of the latest user message when it was a `/name …` command, else null. */
function lastSentCommand(timeline: TimelineRows): string | null {
  for (let i = timeline.length - 1; i >= 0; i--) {
    const it = rowAt(timeline, i)
    if (it.kind === 'user-text') return /^\/(\S+)/.exec(it.text.trim())?.[1] ?? null
  }
  return null
}

/**
 * Fold one `result` into the session usage. `totalCostUsd` is cumulative for the
 * CLI session, so this turn's cost is the delta to the previous result; a total
 * that went DOWN means a respawned CLI restarted its counter (it then counts
 * from 0). Only providers that report per-model accounting (`modelUsage`) carry
 * meaningful cost + context-window data — the rest (Codex) leave usage untouched.
 */
function applyResultCost(
  usage: SessionUsage,
  model: string | null,
  event: Extract<AgentEvent, { kind: 'result' }>
): { usage: SessionUsage; turnCostUsd: number | undefined } {
  const models = event.modelUsage ?? {}
  if (Object.keys(models).length === 0) {
    // No accounting: a total of 0 means no cost was reported (Codex), not a free turn.
    return { usage, turnCostUsd: event.totalCostUsd > 0 ? event.totalCostUsd : undefined }
  }
  const total = event.totalCostUsd
  const turnCostUsd = total >= usage.lastTotalCostUsd ? total - usage.lastTotalCostUsd : total
  return {
    turnCostUsd,
    usage: {
      ...usage,
      sessionCostUsd: (usage.sessionCostUsd ?? 0) + turnCostUsd,
      lastTotalCostUsd: total,
      contextWindow: resolveContextWindow(models, model) ?? usage.contextWindow
    }
  }
}

/** The session model's context window; else the window of the model that did the most work. */
function resolveContextWindow(
  models: Record<string, ModelUsage>,
  model: string | null
): number | null {
  const exact = model ? models[model]?.contextWindow : undefined
  if (exact && exact > 0) return exact
  let best: { work: number; window: number } | null = null
  for (const m of Object.values(models)) {
    if (!m.contextWindow || m.contextWindow <= 0) continue
    const work =
      m.inputTokens + m.cacheReadInputTokens + m.cacheCreationInputTokens + m.outputTokens
    if (!best || work > best.work) best = { work, window: m.contextWindow }
  }
  return best ? best.window : null
}

/** Prompt size of one API call. */
function promptTokens(u: TokenUsage): number {
  return u.inputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens
}

/**
 * Post-pass: the latest main-thread API call's prompt size is the context the
 * conversation occupies. Sub-agent calls (`parentToolUseId`) run in their own
 * context and are ignored.
 */
function applyContextUsage(state: ChatTimelineState, event: AgentEvent): ChatTimelineState {
  if (
    event.kind !== 'assistant-text' &&
    event.kind !== 'assistant-thinking' &&
    event.kind !== 'tool-call'
  ) {
    return state
  }
  if (!event.usage || event.parentToolUseId) return state
  const contextTokens = promptTokens(event.usage)
  if (state.usage.contextTokens === contextTokens) return state
  return { ...state, usage: { ...state.usage, contextTokens } }
}

/** What the composer's context meter can show. Null when the provider reported nothing. */
export interface UsageSummary {
  contextTokens: number | null
  contextWindow: number | null
  sessionCostUsd: number | null
}

/**
 * Encoded bytes of the files this conversation carries since its last
 * compaction (or fresh start) — the composer's view of the attachment budget
 * (the server checks it again).
 */
export function selectConversationAttachmentBytes(state: ChatTimelineState): number {
  const entries: BudgetEntry[] = []
  for (const it of state.timeline) {
    if (!it) continue
    if (it.kind === 'user-text') {
      if (it.attachments)
        entries.push({
          type: 'message',
          ...(it.id ? { id: it.id } : {}),
          attachments: it.attachments
        })
    } else if (
      (it.kind === 'compaction' && it.outcome === 'compacted') ||
      (it.kind === 'notice' && it.code === 'resume-failed-fresh-start')
    ) {
      entries.push({ type: 'boundary' })
    }
  }
  return conversationAttachmentBytes(entries)
}

export function selectUsageSummary(state: ChatTimelineState): UsageSummary | null {
  const { contextTokens, contextWindow, sessionCostUsd } = state.usage
  if (contextTokens === null && contextWindow === null && sessionCostUsd === null) return null
  return { contextTokens, contextWindow, sessionCostUsd }
}

/** Derive whether we're waiting for a response. True if user sent more messages than we've seen results for. */
/**
 * Timeline indexes the conversation no longer holds: every fold of a
 * `conversation-branch` item (rewound, left behind by a fork, a previous
 * conversation).
 */
export function selectFoldedIndexes(
  timeline: Iterable<TimelineItem | undefined>,
  openBranches?: ReadonlySet<string>
): ReadonlySet<number> {
  const folded = new Set<number>()
  for (const it of timeline) {
    if (it?.kind !== 'conversation-branch' || openBranches?.has(it.id)) continue
    for (let i = it.hiddenFrom; i < it.hiddenFrom + it.hiddenCount; i++) folded.add(i)
  }
  return folded
}

/**
 * The user messages (with an id) the conversation still holds, oldest first —
 * what edit / rewind / fork can act on (the server resolves the same list from
 * its log). A failed message never reached the agent.
 */
export function selectActiveUserIds(timeline: Readonly<TimelineRows>): string[] {
  const folded = selectFoldedIndexes(timeline)
  const ids: string[] = []
  timeline.forEach((it, i) => {
    if (it?.kind !== 'user-text' || !it.id || folded.has(i) || it.parentToolUseId != null) return
    if (it.delivery === 'failed') return
    ids.push(it.id)
  })
  return ids
}

/**
 * Where the reducer's lookup indexes disagree with a scan of the rows they
 * replace — empty when they agree. The replay guard checks it after every
 * event (`chat-timeline-replay.test.ts`).
 */
export function replayIndexProblems(state: ChatTimelineState): string[] {
  const problems: string[] = []
  const userRows = new Map<string, number[]>()
  let idless = 0
  let turnStart = 0
  const branchRows: number[] = []
  const streamingRows: number[] = []
  state.timeline.forEach((it, i) => {
    if (!it) return
    if (it.kind === 'result') turnStart = i + 1
    if (it.kind === 'conversation-branch') branchRows.push(i)
    if (isStreamingRow(it)) streamingRows.push(i)
    if (it.kind !== 'user-text') return
    if (it.id) userRows.set(it.id, [...(userRows.get(it.id) ?? []), i])
    else if (it.optimistic) idless++
  })
  for (const [id, rows] of userRows) {
    const indexed = state.userIndex.get(id)
    if (indexed?.join() !== rows.join())
      problems.push(`userIndex[${id}] = ${indexed}, scan finds rows ${rows}`)
  }
  if (state.userIndex.size !== userRows.size)
    problems.push(`userIndex has ${state.userIndex.size} ids, the rows ${userRows.size}`)
  if (state.idlessOptimistic !== idless)
    problems.push(`idlessOptimistic = ${state.idlessOptimistic}, scan counts ${idless}`)
  if (state.turnStart !== turnStart)
    problems.push(`turnStart = ${state.turnStart}, scan finds ${turnStart}`)
  if (state.branchRows.join() !== branchRows.join())
    problems.push(`branchRows [${state.branchRows}], scan [${branchRows}]`)
  if (state.streamingRows.join() !== streamingRows.join())
    problems.push(`streamingRows [${state.streamingRows}], scan [${streamingRows}]`)
  const inFlight = inFlightSubAgentRows(state.subAgentIndex, state.timeline)
  if (state.inFlightSubAgents.join() !== inFlight.join())
    problems.push(`inFlightSubAgents [${state.inFlightSubAgents}], scan [${inFlight}]`)
  const blocks = new Map<string, number>()
  for (let i = turnStart; i < state.timeline.length; i++) {
    const it = state.timeline[i]
    if (it?.kind !== 'text' && it?.kind !== 'thinking') continue
    const key = ordinalKey(it.kind, it.messageId)
    blocks.set(key, (blocks.get(key) ?? 0) + 1)
  }
  for (const [key, n] of blocks) {
    const indexed = state.blockOrdinals.get(key)
    if (indexed !== n) problems.push(`blockOrdinals[${key}] = ${indexed}, scan counts ${n}`)
  }
  if (state.blockOrdinals.size !== blocks.size)
    problems.push(`blockOrdinals has ${state.blockOrdinals.size} keys, the turn ${blocks.size}`)
  problems.push(...promptIndexProblems(state))
  return problems
}

export function isInFlight(state: ChatTimelineState): boolean {
  return state.userMessagesSent > state.resultCount
}

/**
 * The agent is working: a user's turn is in flight, or a turn the agent started
 * by itself runs. What the chat shows as working (indicator, Stop, Esc) and
 * what makes a new message queue — TUI parity.
 */
export function isTurnOpen(state: ChatTimelineState): boolean {
  const status = state.turnStatus
  if (status?.authoritative) return status.mainTurnOpen && !state.sessionEnded
  return transcriptTurnOpen(state)
}

/**
 * Whether the TRANSCRIPT has a turn open: a user's turn without its end, or an
 * agent-started one. What folding saved events decides on (where a turn's marker
 * goes, which end closes it, the turn identity) — never the live server status
 * (`isTurnOpen`): the status is not saved and reaches a viewer at its own moment,
 * so a replay would fold the same events differently than a live view did.
 */
function transcriptTurnOpen(state: ChatTimelineState): boolean {
  return isInFlight(state) || state.agentTurnOpen
}

/**
 * The output that opens an agent-started turn answering background work (ended
 * sub-agents, notifications): a `turn-trigger` row naming it goes first. A
 * sub-agent's own notification is not named twice (its sub-agent is).
 */
function withTurnTrigger(
  state: ChatTimelineState,
  event: AgentEvent,
  at: number | undefined
): ChatTimelineState {
  if (!hasTurnCauses(state)) return state
  if (!opensAgentTurn(state, event)) return state
  const named = new Set(state.turnTriggers.map((agent) => agent.toolUseId))
  const notifications = state.turnNotifications.filter(
    (n) => n.toolUseId === undefined || !named.has(n.toolUseId)
  )
  const schedules = state.turnSchedules
  const cleared = withoutTurnCauses(state)
  if (state.turnTriggers.length === 0 && notifications.length === 0 && schedules.length === 0)
    return cleared
  const item: TimelineItem = {
    kind: 'turn-trigger',
    subAgents: [...state.turnTriggers],
    ...(notifications.length > 0 ? { notifications } : {}),
    ...(schedules.length > 0 ? { schedules: [...schedules] } : {}),
    timestamp: at ?? Date.now()
  }
  return { ...cleared, timeline: appended(state.timeline, item) }
}

/**
 * A background notification: pending until the turn that answers it opens (or
 * a user message / turn end shows nothing is waiting on it). Once per record.
 */
function withTurnNotification(
  state: ChatTimelineState,
  event: BackgroundNotificationEvent
): ChatTimelineState {
  if (!state.agentStartedTurns || state.importingHistory) return state
  if (state.turnNotifications.some((n) => n.uuid === event.uuid)) return state
  const { kind: _kind, ...notification } = event
  return { ...state, turnNotifications: [...state.turnNotifications, notification] }
}

/** Something told the agent something that its next turn of its own answers. */
function hasTurnCauses(state: ChatTimelineState): boolean {
  return (
    state.turnTriggers.length > 0 ||
    state.turnNotifications.length > 0 ||
    state.turnSchedules.length > 0
  )
}

function withoutTurnCauses(state: ChatTimelineState): ChatTimelineState {
  return {
    ...state,
    turnTriggers: NO_TRIGGERS,
    turnNotifications: NO_NOTIFICATIONS,
    turnSchedules: NO_SCHEDULES
  }
}

/** A user message, a turn's end or the process's: no background end is pending an answer. */
function clearTurnTriggers(state: ChatTimelineState, action: SingleAction): ChatTimelineState {
  if (!hasTurnCauses(state)) return state
  const clears =
    action.type === 'event'
      ? action.event.kind === 'result' ||
        action.event.kind === 'process-exit' ||
        (action.event.kind === 'user-message' && action.event.history !== true)
      : action.type === 'user-sent' ||
        action.type === 'turn-interrupted' ||
        action.type === 'process-exit'
  return clears ? withoutTurnCauses(state) : state
}

/** `event` is the first output no user turn accounts for: it opens an agent-started turn. */
function opensAgentTurn(state: ChatTimelineState, event: AgentEvent): boolean {
  if (!state.agentStartedTurns) return false
  switch (event.kind) {
    case 'assistant-text':
    case 'assistant-thinking':
    case 'tool-call':
    case 'stream-message-start':
    case 'stream-block-start':
    case 'stream-block-delta':
      return !(
        state.agentTurnOpen ||
        state.stopPending ||
        state.importingHistory ||
        event.parentToolUseId != null ||
        isInFlight(state) ||
        hasPendingPrompt(state)
      )
    default:
      return false
  }
}

/**
 * Post-pass of every event: opens an agent-started turn on the first output no
 * user turn accounts for — not a turn-init (Codex's handshake), not while a
 * prompt waits (the turn is parked, not over), not a sub-agent's output, not an
 * imported conversation's past. Mirrors the transport's `opensAgentTurn`; its
 * `result` (or Stop, or the process ending) closes it.
 */
function applyAgentTurn(state: ChatTimelineState, event: AgentEvent): ChatTimelineState {
  // A provider that never starts turns by itself (Codex) has nothing to track.
  if (!state.agentStartedTurns) return state
  switch (event.kind) {
    case 'conversation-branch':
      return state.importingHistory ? state : { ...state, importingHistory: true }
    case 'user-message': {
      const importing = event.history === true
      const next = importing ? state : endStopPending(state)
      return next.importingHistory === importing ? next : { ...next, importingHistory: importing }
    }
    case 'turn-init':
      return state.importingHistory ? { ...state, importingHistory: false } : state
    case 'result': {
      const next = endStopPending(state)
      return next.importingHistory ? { ...next, importingHistory: false } : next
    }
    case 'session-spawn':
    case 'process-exit':
      return endStopPending(state)
    default:
      return opensAgentTurn(state, event) ? { ...state, agentTurnOpen: true } : state
  }
}

/** A stopped turn's end (`stopPending`): output opens agent-started turns again. */
function endStopPending(state: ChatTimelineState): ChatTimelineState {
  return state.stopPending ? { ...state, stopPending: false } : state
}

/** The process ended (mid agent-started turn: close it where it was cut). */
function endAgentTurn(prev: ChatTimelineState, ts: number): ChatTimelineState {
  const state = endStopPending(prev)
  if (!state.agentTurnOpen) return state
  const item: TimelineItem = { kind: 'interrupted', timestamp: ts }
  const failed = failInFlightSubAgents(settleStreams(state), 'interrupted')
  return {
    ...failed,
    timeline: appended(failed.timeline, item),
    agentTurnOpen: false,
    openBlocks: state.openBlocks.size > 0 ? new Map() : state.openBlocks,
    currentStreamMessageId: null,
    compacting: false
  }
}

/**
 * AskUserQuestion parks the turn on user input. The card itself surfaces the
 * prompt + answer UI, so a typing indicator below would falsely imply the
 * agent is still working. True while the latest tool in the current turn is
 * an unanswered AskUserQuestion (no later user-text yet).
 */
export function isAwaitingUserQuestion(state: ChatTimelineState): boolean {
  for (let i = state.timeline.length - 1; i >= 0; i--) {
    const item = state.timeline[i]
    // A display question over what is loaded: an unloaded row ends the look.
    if (!item || item.kind === 'user-text') return false
    if (item.kind === 'tool' && item.invocation.name === 'AskUserQuestion') return true
  }
  return false
}

/**
 * Drift recovery: when a NEW user-turn boundary lands (user-sent / fresh
 * user-message / process-exit) while counters still say in-flight, the prior
 * turn was orphaned — its terminator (`result` / `interrupted` /
 * `user-message-popped`) never reached the buffer (process killed, app crash,
 * dropped event). Append a synthetic `interrupted` marker, balance counters,
 * and clear stream state so `inFlight` drops and the typing indicator can't
 * sit on a stranded open block.
 *
 * Pure reducer math — idempotent across replays, no persistence needed. Each
 * replay re-derives the same heal points from the buffer's gaps.
 */
/** A tool result's text (a string, or its text blocks). */
function resultText(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (!Array.isArray(raw)) return ''
  return raw
    .map((b) =>
      b && typeof b === 'object' && typeof (b as { text?: unknown }).text === 'string'
        ? (b as { text: string }).text
        : ''
    )
    .join('\n')
}

/**
 * The row of the PreToolUse hook whose block the error result of the call at
 * `toolAt` carries: a not yet folded `blocked` row after the call whose reason
 * is in the result, which the CLI writes as `<hook name> hook error: …`. The
 * newest match wins; -1 when none (any other error).
 */
function blockingHookIndex(timeline: TimelineRows, toolAt: number, raw: unknown): number {
  const text = resultText(raw)
  if (!text) return -1
  for (let i = timeline.length - 1; i > toolAt; i--) {
    const it = rowAt(timeline, i)
    if (it.kind !== 'hook' || it.effect !== 'blocked' || it.hookEvent !== 'PreToolUse') continue
    if (it.foldedInto !== undefined) continue
    const reason = it.text.trim()
    if (text.startsWith(`${it.hookName} hook error`) && (reason === '' || text.includes(reason))) {
      return i
    }
  }
  return -1
}

function healOrphanedTurn(
  state: ChatTimelineState,
  ts: number,
  reason?: 'watchdog'
): ChatTimelineState {
  if (!isInFlight(state)) return state
  const item: TimelineItem = {
    kind: 'interrupted',
    timestamp: ts,
    ...(reason ? { reason } : {})
  }
  const failed = failInFlightSubAgents(settleStreams(state), 'interrupted')
  return {
    ...failed,
    timeline: appended(failed.timeline, item),
    resultCount: state.userMessagesSent,
    openBlocks: state.openBlocks.size > 0 ? new Map() : state.openBlocks,
    currentStreamMessageId: null,
    compacting: false
  }
}

/**
 * If `event` is the `tool-result` for an in-flight sub-agent's outer Task
 * call, flip its phase to `'completed'`/`'failed'`. This is the canonical
 * close signal — the SDK guarantees one tool_result per tool_use.
 */
function closeSubAgentForToolResult(
  state: ChatTimelineState,
  event: ToolResultEvent
): ChatTimelineState {
  const idx = state.subAgentIndex.get(event.toolUseId)
  if (idx === undefined) return state
  const row = rowAtIfAny(state.timeline, idx)
  if (row?.kind !== 'sub-agent' || row.phase !== 'in-flight') return state
  // A background run outlives its call's result (a sub-agent resumed by
  // SendMessage: "Resuming agent …"). Its notification (or its process ending)
  // closes it — the rule `ChatBackgroundWork` follows too.
  if (row.backgrounded) return state
  if (isAsyncAgentLaunch(event)) {
    // Launched in the background: still running.
    const t = writable(state.timeline)
    t[idx] = { ...row, backgrounded: true }
    return { ...state, timeline: t }
  }
  const closed: TimelineItem = {
    ...row,
    phase: event.isError ? 'failed' : 'completed',
    status: row.status ?? (event.isError ? 'failed' : 'completed')
  }
  const t = writable(state.timeline)
  t[idx] = closed
  return { ...state, timeline: t, inFlightSubAgents: withoutRowIn(state.inFlightSubAgents, idx) }
}

/**
 * Flip every still-in-flight sub-agent row to `'failed'` with the given status
 * label. Used by the interrupt / process-exit / orphan-heal paths so a Stop
 * press or subprocess crash mid-Task can't leave the row spinning forever
 * (the outer `tool-result` that would normally close it never arrives).
 */
function failInFlightSubAgents(
  state: ChatTimelineState,
  statusLabel: string,
  /**
   * `turn` (the turn ended): a background sub-agent outlives it and keeps
   * running. `process` (the agent process is gone): every one ended with it.
   */
  scope: 'turn' | 'process' = 'turn'
): ChatTimelineState {
  // Only the in-flight ones (`inFlightSubAgents`): never a sweep of every sub-agent.
  if (state.inFlightSubAgents.length === 0) return state
  const nextTimeline = writable(state.timeline)
  const stillRunning: number[] = []
  for (const idx of state.inFlightSubAgents) {
    const row = rowAt(state.timeline, idx)
    if (row.kind !== 'sub-agent' || row.phase !== 'in-flight') continue
    if (scope === 'turn' && row.backgrounded) {
      stillRunning.push(idx)
      continue
    }
    nextTimeline[idx] = { ...row, phase: 'failed', status: row.status ?? statusLabel }
  }
  if (stillRunning.length === state.inFlightSubAgents.length) return state
  return { ...state, timeline: nextTimeline, inFlightSubAgents: stillRunning }
}

/** The status a `task_notification` ends a command task in; null = still running. */
function endedCommandStatus(status: string | undefined): CommandTaskStatus | null {
  if (status === 'completed' || status === 'failed') return status
  if (status === 'killed' || status === 'stopped') return 'killed'
  return null
}

/**
 * A turn stopped and not yet ended (`stopPending`) showed output after its
 * marker: the CLI ran on before it read the Stop.
 */
function workedSinceStop(state: ChatTimelineState): boolean {
  if (!state.stopPending) return false
  for (let i = state.timeline.length - 1; i >= 0; i--) {
    const it = state.timeline[i]
    if (!it) return false
    if (it.parentToolUseId != null) continue
    return it.kind !== 'interrupted'
  }
  return false
}

/**
 * An `interrupted` closing a turn that directly continues a user turn already
 * marked interrupted (a Stop the CLI never saw: the message ran anyway and was
 * stopped again) — one turn, one marker. The earlier marker is superseded in
 * place, so no row moves. `stoppedAgain`: the stopped turn ran on without
 * reopening (`stopPending`).
 */
function supersedeContinuedInterrupt(
  state: ChatTimelineState,
  stoppedAgain: boolean
): ChatTimelineState {
  if (!state.agentTurnOpen && !stoppedAgain) return state
  for (let i = state.timeline.length - 1; i >= 0; i--) {
    const it = state.timeline[i]
    if (!it) return state
    if (it.parentToolUseId != null) continue
    if (it.kind === 'interrupted') {
      if (it.superseded) return state
      const t = writable(state.timeline)
      t[i] = { ...it, superseded: true }
      return { ...state, timeline: t }
    }
    if (it.kind === 'user-text' || it.kind === 'result' || it.kind === 'session-start') return state
  }
  return state
}

/**
 * Derive a short status label to show next to the in-flight loading animation.
 * Returns null when there's nothing meaningful to show (caller falls back to
 * generic indicator).
 *
 * Priority (top wins):
 *  1. Latest api-retry / rate-limit in current turn — explains stalls.
 *  2. Latest open stream block — current phase (thinking / writing / tool).
 *  3. Latest pending tool or in-flight sub-agent in the current turn.
 */
export function deriveLoadingLabel(state: ChatTimelineState): string | null {
  if (state.compacting) return 'Compacting conversation…'
  // The current turn's rows only: back to its user message — or, for a turn
  // the agent started by itself, to the previous turn's result.
  // (Over what is loaded: an unloaded row ends the look, like a turn boundary.)
  for (let i = state.timeline.length - 1; i >= 0; i--) {
    const item = state.timeline[i]
    if (!item || item.kind === 'user-text' || item.kind === 'result') break
    // Only while it is the turn's newest row: once anything follows, the
    // request went through and the label moves on.
    if (item.kind === 'api-retry' && i === state.timeline.length - 1) {
      const sec = Math.max(1, Math.round(item.delayMs / 1000))
      return `Retrying (${item.attempt}/${item.maxRetries}) in ${sec}s…`
    }
    if (item.kind === 'rate-limit') {
      return `Rate limited (${item.status})`
    }
  }

  let latestOpen: OpenBlock | null = null
  let latestKey = -1
  for (const [k, v] of state.openBlocks) {
    if (k > latestKey) {
      latestKey = k
      latestOpen = v
    }
  }
  if (latestOpen) {
    if (latestOpen.blockType === 'tool_use') {
      const item =
        latestOpen.timelineIndex >= 0 ? (state.timeline[latestOpen.timelineIndex] ?? null) : null
      if (item?.kind !== 'tool' || item.invocation.status === 'pending') {
        return formatToolLabel(latestOpen.toolName, item)
      }
    }
    if (latestOpen.blockType === 'thinking') return 'Thinking…'
    if (latestOpen.blockType === 'text') return 'Writing…'
  }

  for (let i = state.timeline.length - 1; i >= 0; i--) {
    const item = state.timeline[i]
    if (!item || item.kind === 'user-text' || item.kind === 'result') break
    if (item.kind === 'tool' && item.invocation.status === 'pending') {
      return formatToolLabel(item.invocation.name, item)
    }
    if (item.kind === 'sub-agent' && item.phase === 'in-flight') return 'Sub-agent…'
  }

  return null
}

function formatToolLabel(name: string | undefined, item: TimelineItem | null): string {
  if (name === 'Bash' || name === 'codex/commandExecution') return 'Running command…'
  const verb = toolVerb(name)
  const target = item?.kind === 'tool' ? extractToolTarget(item.invocation.input) : null
  return target ? `${verb} ${target}` : `${verb}…`
}

function toolVerb(name: string | undefined): string {
  if (!name) return 'Working'
  switch (name) {
    case 'Read':
    case 'Glob':
    case 'Grep':
    case 'NotebookRead':
      return 'Read'
    case 'Edit':
    case 'Write':
    case 'MultiEdit':
    case 'NotebookEdit':
      return 'Edit'
    case 'Bash':
    case 'BashOutput':
    case 'KillShell':
      return 'Run'
    case 'WebFetch':
    case 'WebSearch':
      return 'Fetch'
    case 'Task':
      return 'Sub-agent'
    case 'TodoWrite':
      return 'Plan'
    default:
      return name
  }
}

function extractToolTarget(input: unknown): string | null {
  if (!input || typeof input !== 'object') return null
  const obj = input as Record<string, unknown>
  if (typeof obj.file_path === 'string') return basename(obj.file_path)
  if (typeof obj.path === 'string') return basename(obj.path)
  if (typeof obj.command === 'string') return truncate(obj.command, 32)
  if (typeof obj.pattern === 'string') return truncate(obj.pattern, 32)
  if (typeof obj.url === 'string') return truncate(obj.url, 32)
  if (typeof obj.query === 'string') return truncate(obj.query, 32)
  if (typeof obj.description === 'string') return truncate(obj.description, 32)
  return null
}

function basename(p: string): string {
  const idx = p.lastIndexOf('/')
  return idx === -1 ? p : p.slice(idx + 1)
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s
  return `${s.slice(0, Math.max(1, max - 1))}…`
}

/** Cap kept stdout/stderr to bound memory under chatty bg processes. */
const BG_OUTPUT_KEEP = 4_000

/**
 * Soft cap on retained terminal-status (completed/killed/failed/unknown)
 * shells. Active shells (pending/running) are always kept. Long sessions can
 * accumulate dozens of one-shot bg jobs — without eviction the map grows
 * unboundedly. Oldest terminal entries are evicted first (FIFO over
 * `bgShellOrder`).
 */
const BG_TERMINAL_HISTORY_KEEP = 30

const TERMINAL_BG_STATUSES: ReadonlySet<BgShellStatus> = new Set([
  'completed',
  'killed',
  'failed',
  'unknown'
])

function tail(s: string, max: number): string {
  return s.length > max ? s.slice(s.length - max) : s
}

function evictTerminalShells(
  shells: Map<string, BgShell>,
  order: string[]
): {
  shells: Map<string, BgShell>
  order: string[]
} {
  let terminalCount = 0
  for (const s of shells.values()) {
    if (TERMINAL_BG_STATUSES.has(s.status)) terminalCount++
  }
  if (terminalCount <= BG_TERMINAL_HISTORY_KEEP) {
    return { shells, order }
  }
  let toEvict = terminalCount - BG_TERMINAL_HISTORY_KEEP
  const evicted = new Set<string>()
  for (const id of order) {
    if (toEvict <= 0) break
    const shell = shells.get(id)
    if (shell && TERMINAL_BG_STATUSES.has(shell.status)) {
      evicted.add(id)
      toEvict--
    }
  }
  if (evicted.size === 0) return { shells, order }
  const nextShells = new Map<string, BgShell>()
  for (const [k, v] of shells) if (!evicted.has(k)) nextShells.set(k, v)
  const nextOrder = order.filter((id) => !evicted.has(id))
  return { shells: nextShells, order: nextOrder }
}

function setBgShell(state: ChatTimelineState, shell: BgShell): ChatTimelineState {
  const isNew = !state.bgShells.has(shell.spawnToolUseId)
  const shellMap = new Map(state.bgShells)
  shellMap.set(shell.spawnToolUseId, shell)
  const order = isNew ? [...state.bgShellOrder, shell.spawnToolUseId] : state.bgShellOrder
  // Eviction runs on every setBgShell so terminal-history bound holds across
  // both new spawns AND status transitions (running→completed bumps count).
  const evicted = evictTerminalShells(shellMap, order)
  return {
    ...state,
    bgShells: evicted.shells,
    bgShellOrder: evicted.order
  }
}

function applyBgShellEvent(
  state: ChatTimelineState,
  event: AgentEvent,
  ts: number
): ChatTimelineState {
  if (event.kind === 'command-task') return applyBgShellCommandTask(state, event, ts)
  if (event.kind === 'command-task-output') {
    const shell = state.bgShells.get(event.toolUseId)
    if (!shell) return state
    return setBgShell(state, { ...shell, latestStdout: tail(event.output, BG_OUTPUT_KEEP) })
  }
  if (event.kind === 'tool-call') return applyBgShellToolCall(state, event, ts)
  if (event.kind === 'tool-result') return applyBgShellToolResult(state, event, ts)
  if (event.kind === 'session-spawn') return invalidateForeignSpawnShells(state, event.spawnId)
  if (event.kind === 'process-exit') return invalidateActiveShells(state)
  return state
}

/**
 * Post-pass: the schedules the agent set (`agent-schedules.ts`). Another
 * process starting ends the last one's; an imported conversation's past sets
 * none. A schedule running its prompt waits, like a background notification,
 * for the agent-started turn it opens (its `turn-trigger` row names it).
 */
function applySchedules(
  state: ChatTimelineState,
  event: AgentEvent,
  at: number,
  spawnBefore: string | null
): ChatTimelineState {
  if (event.kind === 'session-spawn') {
    return event.spawnId === spawnBefore ? state : withoutSchedules(state)
  }
  if (state.importingHistory) return state
  let next = state
  if (
    event.kind === 'scheduled-prompt' &&
    state.agentStartedTurns &&
    !state.turnSchedules.some((s) => s.uuid === event.uuid)
  ) {
    const schedule = scheduleForPrompt(state.schedules, event.prompt)
    const cause: TurnTriggerSchedule = {
      uuid: event.uuid,
      prompt: event.prompt,
      ...(schedule
        ? { jobId: schedule.id, schedule: schedule.schedule, recurring: schedule.recurring }
        : {})
    }
    next = { ...state, turnSchedules: [...state.turnSchedules, cause] }
  }
  const schedules = applyScheduleEvent(next.schedules, event, at)
  return schedules === next.schedules ? next : { ...next, schedules }
}

function withoutSchedules(state: ChatTimelineState): ChatTimelineState {
  const schedules = clearSchedules(state.schedules)
  return schedules === state.schedules ? state : { ...state, schedules }
}

const ACTIVE_BG_STATUSES: ReadonlySet<BgShellStatus> = new Set(['pending', 'running'])

/**
 * On a fresh `session-spawn`, drop any active (`pending`/`running`) bg shells
 * whose `spawnedInSpawnId` differs from the new id. Bg shells are children of
 * the OS process, so a new spawn implies the prior process (and its shells)
 * are dead — and we have no exit code, no output, no actionable state to
 * preserve. Removing them entirely keeps the banner free of orphan rows the
 * user can't dismiss or act on. Handles app-restart, force-quit, and resume —
 * all of which produce a new spawn even when `sessionId` is preserved.
 */
function invalidateForeignSpawnShells(
  state: ChatTimelineState,
  newSpawnId: string
): ChatTimelineState {
  return dropActiveShells(state, (shell) => shell.spawnedInSpawnId !== newSpawnId)
}

/**
 * On `process-exit` for the current subprocess, drop any active bg shells.
 * The OS reaped them with the parent — they are no longer running, and no
 * useful exit/output state survived. Complements
 * `invalidateForeignSpawnShells` for the in-session graceful-exit case (no
 * follow-up spawn until the user reopens the chat).
 */
function invalidateActiveShells(state: ChatTimelineState): ChatTimelineState {
  return dropActiveShells(state, () => true)
}

function dropActiveShells(
  state: ChatTimelineState,
  predicate: (shell: BgShell) => boolean
): ChatTimelineState {
  const toDrop = new Set<string>()
  for (const [id, shell] of state.bgShells) {
    if (!ACTIVE_BG_STATUSES.has(shell.status)) continue
    if (!predicate(shell)) continue
    toDrop.add(id)
  }
  if (toDrop.size === 0) return state
  const nextShells = new Map<string, BgShell>()
  for (const [id, shell] of state.bgShells) {
    if (!toDrop.has(id)) nextShells.set(id, shell)
  }
  const nextOrder = state.bgShellOrder.filter((id) => !toDrop.has(id))
  return { ...state, bgShells: nextShells, bgShellOrder: nextOrder }
}

/** The open turn's identity (`turnsClosed`), null when none is open. */
function openTurn(state: ChatTimelineState): number | null {
  return transcriptTurnOpen(state) ? state.turnsClosed : null
}

/**
 * The background jobs, in start order: every job but those the open turn
 * started — the agent is still on those (a Codex command past its yield window,
 * a `run_in_background` one), and its tool card shows them running. They join
 * once that turn closes. Any status: the caller picks the ones it shows.
 */
export function selectBackgroundJobs(state: ChatTimelineState): readonly BgShell[] {
  const open = openTurn(state)
  // The same list for the same jobs and turn: a render reading it stays memoized.
  const cached = backgroundJobsCache.get(state.bgShells)
  if (cached && cached.order === state.bgShellOrder && cached.open === open) return cached.jobs
  const jobs: BgShell[] = []
  for (const id of state.bgShellOrder) {
    const shell = state.bgShells.get(id)
    if (shell && (open === null || shell.spawnedInTurn !== open)) jobs.push(shell)
  }
  backgroundJobsCache.set(state.bgShells, { order: state.bgShellOrder, open, jobs })
  return jobs
}

/** By `bgShells` (never changed once a reducer call returned it). */
const backgroundJobsCache = new WeakMap<
  ReadonlyMap<string, BgShell>,
  { order: readonly string[]; open: number | null; jobs: readonly BgShell[] }
>()

/**
 * A background command task (a `run_in_background` call, or one moved there)
 * is a background job: its task id is the shell id, its status the CLI's.
 */
function applyBgShellCommandTask(
  state: ChatTimelineState,
  event: Extract<AgentEvent, { kind: 'command-task' }>,
  ts: number
): ChatTimelineState {
  const existing = state.bgShells.get(event.toolUseId)
  if (!existing && !event.backgrounded) return state
  const status: BgShellStatus = event.status
  if (existing) return setBgShell(state, { ...existing, shellId: event.taskId, status })
  const at = state.toolIndex.get(event.toolUseId)
  const row = rowAtIfAny(state.timeline, at)
  const input =
    row?.kind === 'tool' ? ((row.invocation.input ?? {}) as Record<string, unknown>) : {}
  return setBgShell(state, {
    spawnToolUseId: event.toolUseId,
    shellId: event.taskId,
    command: typeof input.command === 'string' ? input.command : '',
    description:
      event.description ?? (typeof input.description === 'string' ? input.description : undefined),
    status,
    exitCode: null,
    spawnedAt: event.startedAt ?? ts,
    lastPolledAt: null,
    latestStdout: '',
    latestStderr: '',
    spawnedInSpawnId: state.currentSpawnId,
    spawnedInTurn: openTurn(state)
  })
}

function applyBgShellToolCall(
  state: ChatTimelineState,
  event: ToolCallEvent,
  ts: number
): ChatTimelineState {
  // 1. Bash with run_in_background=true → register a new shell (status pending).
  const spawn = extractBgShellSpawn(event)
  if (spawn) {
    if (state.bgShells.has(spawn.toolUseId)) return state
    const shell: BgShell = {
      spawnToolUseId: spawn.toolUseId,
      shellId: null,
      command: spawn.command,
      description: spawn.description,
      status: 'pending',
      exitCode: null,
      spawnedAt: ts,
      lastPolledAt: null,
      latestStdout: '',
      latestStderr: '',
      spawnedInSpawnId: state.currentSpawnId,
      spawnedInTurn: openTurn(state)
    }
    return setBgShell(state, shell)
  }
  // File the target on the tool row. A late result can load that row even after sealing.
  const kill = extractKillShellCall(event)
  const poll = kill ?? extractBashOutputCall(event)
  if (!poll) return state
  const owner = findShellByShellId(state, poll.shellId)
  const at = state.toolIndex.get(event.id)
  const row = rowAtIfAny(state.timeline, at)
  if (!owner || at === undefined || row?.kind !== 'tool') return state
  const t = writable(state.timeline)
  t[at] = {
    ...row,
    invocation: {
      ...row.invocation,
      shellPoll: {
        spawnToolUseId: owner.spawnToolUseId,
        spawnedAt: owner.spawnedAt,
        spawnId: owner.spawnedInSpawnId,
        kill: Boolean(kill)
      }
    }
  }
  return { ...state, timeline: t }
}

function applyBgShellToolResult(
  state: ChatTimelineState,
  event: ToolResultEvent,
  ts: number
): ChatTimelineState {
  // 1. Spawn result → assign shell id.
  const spawnOwner = state.bgShells.get(event.toolUseId)
  if (spawnOwner && spawnOwner.shellId === null) {
    const shellId = extractShellIdFromSpawnResult(event)
    const next: BgShell = {
      ...spawnOwner,
      shellId: shellId ?? spawnOwner.shellId,
      // Spawn ack means the shell was accepted; promote pending → running.
      status: event.isError ? 'failed' : 'running'
    }
    return setBgShell(state, next)
  }
  // 2. BashOutput / KillShell result → update status/output for the owning shell.
  const row = rowAtIfAny(state.timeline, state.toolIndex.get(event.toolUseId))
  const ref = row?.kind === 'tool' ? row.invocation.shellPoll : undefined
  if (!ref) return state
  const owner = state.bgShells.get(ref.spawnToolUseId)
  if (!owner || owner.spawnedInSpawnId !== ref.spawnId || owner.spawnedAt !== ref.spawnedAt)
    return state
  const sig = extractBashOutputResult(event)
  // KillShell tool_results often omit explicit status. When the originating
  // call was a KillShell and the result wasn't an error, force 'killed' so
  // the UI doesn't perpetually show 'running' for a terminated shell.
  let nextStatus = pickStatus(owner.status, sig.status)
  if (ref.kill && !event.isError && nextStatus !== 'killed') {
    nextStatus = 'killed'
  }
  const next: BgShell = {
    ...owner,
    status: nextStatus,
    exitCode: sig.exitCode ?? owner.exitCode,
    lastPolledAt: ts,
    latestStdout: sig.stdout ? tail(sig.stdout, BG_OUTPUT_KEEP) : owner.latestStdout,
    latestStderr: sig.stderr ? tail(sig.stderr, BG_OUTPUT_KEEP) : owner.latestStderr
  }
  return setBgShell(state, next)
}

function pickStatus(prev: BgShellStatus, incoming: BgShellStatusSignal): BgShellStatus {
  if (incoming) return incoming
  // No status from this result. Don't downgrade a terminal status to running.
  if (prev === 'completed' || prev === 'killed' || prev === 'failed') return prev
  return prev === 'pending' ? 'running' : prev
}

type BgShellStatusSignal = ReturnType<typeof extractBashOutputResult>['status']

function findShellByShellId(state: ChatTimelineState, shellId: string): BgShell | null {
  for (const shell of state.bgShells.values()) {
    if (shell.shellId === shellId) return shell
  }
  return null
}

export { selectCodexPlanReview, type CodexPlanReview } from './codex-plan-review'
