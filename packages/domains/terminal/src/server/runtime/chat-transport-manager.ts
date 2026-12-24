import type { ChatAttachmentReader } from '../agents/chat-attachment-reader'
import { spawn as realSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import {
  ChatWorkspaceTracker,
  type WorkspaceCaptureBackend,
  type WorkspaceChangesStore
} from './chat-workspace-tracker'
import type {
  AgentEvent,
  CommandTaskOutput,
  OutgoingUserMessage,
  ResultEvent,
  ChatSavedSummary,
  ChatTurnState,
  ChatTurnStatus
} from '@slayzone/terminal-contracts'
import {
  chatCapabilitiesForMode,
  parseToolPreviewVersion,
  type ChatHistoryDisplay,
  type ChatRowDetailRef,
  type ChatToolDetailChunk,
  type ChatToolSearchResult,
  defaultChatModeForMode,
  SIDE_QUESTION_TIMEOUT_MS,
  userMessageText,
  type SideAnswer,
  type SideQuestionRequest,
  type BackgroundWorkDetail
} from '@slayzone/terminal-contracts'
import {
  TIMELINE_PROJECTION_VERSION,
  TimelineProjection,
  historyOfEvents,
  type TimelineHistorySource,
  type TimelineOpen,
  packTimelineOpen,
  type TimelinePagesResult,
  type TimelineProjectionStore,
  type TimelineProjectionHandle,
  type BeginTimelineProjection
} from './chat-timeline-projection'
import type {
  RewindFilesPreview,
  RewindResult,
  RewindScope,
  StopResult,
  UserContentBlock
} from '@slayzone/terminal-contracts'
import type { AgentWaitingOn, ChatSessionStateEntry } from '@slayzone/terminal-contracts'
import type {
  ChatEventPage,
  ChatHistoryPageBudget,
  ChatReplayPage,
  ChatTimelineFullOpen
} from '@slayzone/terminal-contracts'
import type { AgentBackend, ChatSessionDriver, PermissionDecision } from '../agents/types'
import { getBackend } from '../agents/registry'
import { getPtyHostBridge } from '../pty-host'
import { whichBinary as realWhichBinary } from '../shell-env'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import type { DiagnosticEvent } from '@slayzone/diagnostics/shared'
import { TypedEmitter } from '@slayzone/platform/events'
import { childProcessEnv, type EnvOverlay } from '@slayzone/platform'
import { assertHubProcessesEnabled } from '@slayzone/platform/hub-switch-refusal'
import type { ConversationOrigin, SessionMoveStopped } from '@slayzone/terminal-contracts'
import {
  conversationInUseMessage,
  createConversationRegistry,
  defaultConversationRegistry,
  type ConversationRegistry
} from './live-conversations'
import {
  ChatEventLog,
  pageOfRows,
  tailStartOfRows,
  type BufferedEvent,
  type ChatEventPersistence
} from '../chat-events-store'
import { ChatBackgroundWork } from './chat-background-work'
import { ChatLifecycleShadow } from './chat-lifecycle-shadow'
import type {
  ChatLifecycleSignal,
  ChatLifecycleSnapshot,
  reduceChatLifecycle
} from '../../shared/chat-lifecycle'
// `chatMode` is an opaque, provider-specific runtime/permission mode id
// (Claude `ChatMode` for claude-chat, Codex runtime mode for codex-chat) —
// typed `string`. `shared/chat-mode-catalog.ts` owns the per-mode vocabulary.
// `chatModel` is an opaque, provider-specific model id (`claude --model`
// alias for claude-chat, Codex model id for codex-chat) — typed as `string`.
// The provider-aware catalog (`shared/chat-model-catalog.ts`) owns validity.
import type { ChatCollaborationMode } from '@slayzone/terminal-contracts'
import {
  markSessionUserInput,
  clearSessionUserInputMark,
  hasSessionUserInput
} from '../user-input-tracker'
import type { AgentStateRecorder } from './pty-manager'
import { ptyEvents } from './pty-events'
import {
  chatWaitingOf,
  NOT_WAITING,
  pendingPromptOf,
  sameChatWaiting,
  type ChatWaiting,
  type PendingPrompt
} from './chat-waiting'
import { registerLocalChatRuntime } from './local-chat-runtime'
import { agentStarts } from './agent-starts'
import {
  assertChatCwdExists,
  chatSpawnError,
  childProcessToHandle,
  isChatFolder,
  isChatSpawnError,
  type ChatBackend,
  type ChatProcHandle
} from './chat-proc-handle'
import { ChatProcess } from './chat-process'
import { ChatEventSplitter, isStreamFragment } from './chat-event-splitter'
import { ChatOutbox, type OutboxState } from './chat-outbox'
import { HydrateScan } from './chat-hydrate-scan'
import { classifyResumeEvent } from './chat-resume-guard'
import { runningDeadline, toolBoundMs } from './chat-watchdog'
import { processSuspendClock, type SuspendClock } from '@slayzone/platform/suspend-clock'
import { isCliVersionBelow } from './cli-version'

export { markSessionUserInput }
export type { BufferedEvent } from '../chat-events-store'

/**
 * `not-spawned` — session hydrated from persisted history but the OS subprocess
 * has not been spawned yet. Tab-open hydrates into this state; the first
 * `chat:send` (or queue drain) transitions through `starting → idle`. Skeleton
 * sessions in `not-spawned` are excluded from `listChatSessions` so the registry
 * never advertises them as live.
 */
export type { ChatTurnState }

/**
 * A chat agent's state as clients see it: its turn state, or `background` —
 * the turn is over and nothing waits on the user, but a background sub-agent
 * still runs (a terminal agent's `background`, see `agent-tree.ts`). Derived
 * (`reportedStateOf`); the turn state alone gates sends, the queue and the
 * watchdog, so background work never holds a message back.
 */
export type ChatTerminalState = ChatTurnState | 'background' | 'hibernated'

/**
 * Where a tab's saved events live (insert-only; read back one bounded page at a
 * time — never a whole history at once). Default: nowhere (tests, standalone).
 */
export interface ChatEventStore extends ChatEventPersistence {
  /** Durable sequence floor, including events already removed by retention. */
  nextSeq?(tabId: string): Promise<number>
}

/**
 * A {@link ChatEventStore} over rows kept in memory (tests, standalone hosts):
 * `rows(tabId)` returns them sorted by seq.
 */
export function memoryChatEventReads(
  rows: (tabId: string) => readonly BufferedEvent[]
): Pick<ChatEventStore, 'readPage' | 'tailStart'> {
  return {
    readPage: async (tabId, afterSeq, beforeSeq, budget) =>
      pageOfRows(rows(tabId), afterSeq, beforeSeq, budget),
    tailStart: async (tabId, count) => tailStartOfRows(rows(tabId), count)
  }
}

/**
 * A tab's saved history as of its hydrate, read a page at a time with the event
 * loop running between pages (`ChatEventLog.pages`): through its newest event at
 * that moment — later events reach the projection as they are saved. `initial`:
 * a test's in-memory history instead.
 */
function historySource(
  log: ChatEventLog,
  initial?: readonly BufferedEvent[]
): TimelineHistorySource {
  if (initial) return historyOfEvents(initial)
  const lastSeq = log.newestSeq
  return { lastSeq, pages: (afterSeq) => log.pages(afterSeq, { beforeSeq: lastSeq + 1 }) }
}

/**
 * Where a fork from `messageId` ends, folded in event by event: the last
 * main-chain answer (assistant text / thinking / tool call; with a uuid unless
 * `anyAnswer`) of that message's turn — its latest occurrence. Null: no answer.
 */
class ForkPointScan {
  at: string | null = null
  private inTurn = false

  constructor(
    private readonly messageId: string,
    private readonly anyAnswer: boolean
  ) {}

  add(e: AgentEvent): void {
    if (e.kind === 'user-message' && e.id === this.messageId) {
      this.inTurn = true
      this.at = null
      return
    }
    if (!this.inTurn) return
    if (e.kind === 'user-message' || e.kind === 'conversation-branch') {
      this.inTurn = false
      return
    }
    if (
      (e.kind === 'assistant-text' || e.kind === 'assistant-thinking' || e.kind === 'tool-call') &&
      (e.uuid || this.anyAnswer) &&
      e.parentToolUseId == null
    )
      this.at = e.uuid ?? this.messageId
  }
}

/** Dependency-injection seam for tests AND for production wiring (event persistence). */
export interface TransportDeps {
  /** Recheck durable lifecycle/identity fences at the actual spawn boundary. */
  beforeSpawn?: (tabId: string) => void | Promise<void>
  /** This host owns the admission queue. Its memory wait has no startup deadline. */
  waitsForAdmission?: boolean
  userInputTracker: {
    mark(sessionId: string): void
    clear(sessionId: string): void
    has(sessionId: string): boolean
  }
  diagnostic?: (tabId: string, event: DiagnosticEvent) => void
  attachmentReader?: ChatAttachmentReader
  /**
   * LOCAL spawn primitive. Still `ChildProcess`-shaped: it is what the in-process
   * path uses and what ~30 transport tests inject a fake child through. Ignored
   * when `backend` is set (a routed spawn has no local ChildProcess).
   */
  spawn: (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess
  /**
   * Optional routed spawn seam. When set, ALL spawns go through it and it decides
   * per-spec whether the process runs on the hub or on a computer — the same shape
   * `PtyBackend` has for terminal (PTY) tabs. When unset (tests, and any composition
   * root that never wires it) the local `spawn` above is used directly, so
   * behavior is byte-identical to before this seam existed.
   */
  backend?: ChatBackend
  workspaceCapture?: WorkspaceCaptureBackend
  workspaceStore?: WorkspaceChangesStore
  whichBinary: (name: string) => Promise<string | null>
  /**
   * `seq` is the event's own (saved events), or — for a LIVE event (`live` set:
   * a streaming fragment or a `sending` state, never saved) — the seq of the
   * newest saved event it follows; `live` is the tab's live counter. `at`: when
   * a saved event was saved (ms) — the time its rows show.
   */
  broadcastEvent: (
    tabId: string,
    event: AgentEvent,
    seq: number,
    live?: number,
    at?: number
  ) => void
  /**
   * sessionId tags the dying session so the renderer reducer can drop stale
   * exits (e.g. an old session that died while a new one is starting after reset).
   */
  broadcastExit: (
    tabId: string,
    sessionId: string,
    code: number | null,
    signal: string | null
  ) => void
  /**
   * Broadcast state transitions to clients: the default publishes them on the pty
   * event stream (`pty.onStateChange`, see `publishChatStateChange`), so every
   * client sees chat activity exactly as it sees a terminal agent's.
   */
  broadcastStateChange: (
    sessionId: string,
    newState: ChatTerminalState,
    oldState: ChatTerminalState
  ) => void
  /**
   * Broadcast the session's count of background commands still running, with the
   * background sub-agents still running (`detail.subagents`; the row's background
   * marker): the default publishes it on the pty event stream
   * (`pty.onBackgroundJobs`), as a terminal agent's count is.
   */
  broadcastBackgroundJobs: (sessionId: string, count: number, detail?: BackgroundWorkDetail) => void
  /** The same for a host that relays it (the computer → its hub). Default none. */
  onBackgroundJobsChange?: (sessionId: string, count: number, detail?: BackgroundWorkDetail) => void
  /**
   * Broadcast what the session waits on the user for (`chat-waiting.ts`): the
   * default publishes it on the pty event stream (`'waiting-on'` →
   * `pty.onWaitingOn`), as a terminal agent's is. Called when it changes.
   */
  broadcastWaitingOn: (
    sessionId: string,
    waitingOn: AgentWaitingOn | undefined,
    awaitingUser: boolean
  ) => void
  /** The same pair for a host that relays it (the computer → its hub). Default none. */
  onWaitingOnChange?: (
    sessionId: string,
    waitingOn: AgentWaitingOn | undefined,
    awaitingUser: boolean
  ) => void
  /**
   * Notify main-process global state listeners (e.g. task-automation). Default
   * no-op. chat-handlers wires this to pty-manager's listener set so chat
   * activity drives the same auto-status rules as PTY sessions.
   */
  onStateChange?: (
    sessionId: string,
    newState: ChatTerminalState,
    oldState: ChatTerminalState
  ) => void
  /**
   * Called for every SAVED event once it has its seq (side effects: interaction
   * time, CLI command snapshot, mode sync, prompt recorder). Default no-op.
   * Writing the row is `eventStore`'s job, not this hook's.
   */
  persistEvent: (tabId: string, seq: number, event: AgentEvent) => void
  /** The tabs' saved history. chat-handlers wires the SQLite store. */
  eventStore: ChatEventStore
  lookupUserMessages?(taskId: string, ids: string[]): Promise<Map<string, UserContentBlock[]>>
  /**
   * Where a tab's timeline projection persists (paged history: what a client
   * opens from without replaying every event). Unset: no projection — clients
   * open from the full replay, as before.
   */
  timelineStore?: (tabId: string) => TimelineProjectionStore
  /** Computer composition runs projection CPU work on its shared worker. */
  beginTimelineProjection?: BeginTimelineProjection
  /**
   * Non-destructive process-liveness probe (`process.kill(pid, 0)`-style).
   * Injected so the watchdog tests can control the verdict deterministically.
   */
  isProcessAlive: (pid: number) => boolean
  /**
   * Optional watchdog timeout override — tests set tiny values to avoid real waits.
   * `spawnReplyBoundMs` (how long a start may wait for its process, admission
   * queue included) defaults to `startingBoundMs` in an override; `probeTimeoutMs`
   * (how long a silent agent may take to answer the liveness probe) to `killGraceMs`.
   */
  watchdogTimings?: {
    startingBoundMs: number
    runningStallMs: number
    killGraceMs: number
    spawnReplyBoundMs?: number
    probeTimeoutMs?: number
  }
  /**
   * When this process last came back from a host sleep / suspend — the watchdog
   * does not judge silence it did not witness. Default: the process-wide ticker.
   */
  suspendClock?: Pick<SuspendClock, 'lastResumeAt'>
  /** Test override: how a link-down message write is retried (default 30 s window, 1 s base). */
  outboxRetry?: { windowMs: number; baseMs: number }
}

/**
 * Unified chat event emitter — the source for the tRPC `chat.onEvent` /
 * `chat.onExit` subscriptions. Dual-emitted alongside the legacy
 * `webContents.send('chat:event'|'chat:exit')` broadcasts below; the IPC path
 * stays until the renderer drops `window.api` (slice 5). `live` is set on
 * live-only events (see `TransportDeps.broadcastEvent`).
 */
export type ChatEventMap = {
  'threads-changed': [parentTabId: string]
  'pinned-messages-changed': [tabId: string]
  /** The task of this tab recorded a session (the computer's ledger; the hub refreshes lists). */
  'sessions-changed': [tabId: string]
  /**
   * The task's chat settings changed outside a client's own write (the hub's staged
   * settings landed on its computer): open chats of the task re-read them.
   */
  'settings-changed': [taskId: string]
  'replay-required': [tabId: string, generation: string]
  event: [tabId: string, agentEvent: AgentEvent, seq: number, live?: number, at?: number]
  /**
   * A saved event, as its computer always reports it (docs/direct-link.md) — whether
   * or not the hub relays the full event (it does only while a hub client watches
   * the tab). What hub-side consumers that are not clients listen to.
   */
  saved: [tabId: string, saved: ChatSavedSummary]
  exit: [tabId: string, sessionId: string, code: number | null, signal: string | null]
}

export interface ShutdownOptions {
  termGraceMs?: number
  hardTimeoutMs?: number
}

export interface TransportShutdownResult {
  total: number
  exited: number
  killed: number
  timedOut: number
  errors: Array<{ id: string; phase: string; message: string }>
}

export interface ChatSessionInfo {
  /** Exact live process generation, for transient control requests. */
  spawnId?: string
  storageUnavailable?: boolean
  hibernated?: true
  /**
   * The chat's folder changed while something ran that a new process would kill
   * (`session-move` pending): the agent stays in `cwd` until then, and moves here.
   */
  pendingCwd?: string
  sessionId: string
  tabId: string
  taskId: string
  mode: string
  cwd: string
  pid: number | null
  startedAt: string
  ended: boolean
  /**
   * Resolved permission mode this session was spawned with. In-memory truth
   * — fresher than DB cache because it's set synchronously at spawn time
   * (DB persistence may lag behind). Optional because non-claude adapters
   * don't track a permission mode. Renderer prefers this over `chat:getMode`
   * (DB cache) on mount when a session exists.
   */
  chatMode?: string | null
  /** Resolved chat model id this session was spawned with. */
  chatModel?: string | null
  /** Resolved reasoning effort this session was spawned with. `null` = inherit. */
  /** Claude: a `ChatEffort`; Codex: any effort its model lists (`ultra`, …). */
  chatEffort?: string | null
  /** Resolved collaboration mode this session was spawned with. `null` = provider default. */
  chatCollaboration?: ChatCollaborationMode | null
  /** Whether Codex Fast Mode was enabled for this session's spawn. */
  chatFastMode?: boolean
}

export interface PreparedChatControl {
  spawnId: string
  acknowledged: Promise<unknown>
  onPhysicalExit(listener: () => void): () => void
  ownsPhysicalStop(): boolean
  run<T>(work: () => T | Promise<T>): Promise<T>
  close(): void
}

/**
 * One chat tab. Outlives its agent processes: the saved history (`log`), the
 * outbox and the live state carry across every respawn, so a new process can
 * never re-use a seq or lose a message the old one had not confirmed.
 */
interface ChatTab {
  workspaceTracker?: ChatWorkspaceTracker
  /** Claude conversation id (`--resume` preserves it across processes). */
  sessionId: string
  tabId: string
  /** Parent task id — used to key `pty:state-change` broadcasts matching the main terminal sessionId format `${taskId}:${tabId}`. */
  taskId: string
  mode: string
  cwd: string
  backend: AgentBackend
  /** Sole owner of this tab's seqs; written insert-only. */
  log: ChatEventLog
  /** Its timeline projection, fed every saved event (null: none, or it failed to open). */
  projection: Promise<TimelineProjectionHandle | null>
  splitter: ChatEventSplitter
  outbox: ChatOutbox
  /** The current agent process (generation), or null before the first spawn. */
  proc: ChatProcess | null
  /** Last generation number handed out. */
  gen: number
  /** RAW local child of the current process (tests + the watchdog's probe). */
  rawChild: ChildProcess | null
  /** No live process: never spawned is `false`, exited/killed is `true` (renderer "ended"). */
  ended: boolean
  startedAt: string
  /** Last event flow timestamp (ms). Drives idle-age threshold in agent-status panel. */
  lastOutputTime: number
  hibernated?: boolean
  /** The turn state machine (gates sends, the queue drainer, the watchdog). */
  terminalState: ChatTurnState
  /** The state clients were last told (`reportedStateOf`). */
  reportedState: ChatTerminalState
  /** What the current process runs in the background (sub-agents, commands). */
  work: ChatBackgroundWork
  /**
   * The lifecycle model: the session's turn status (what the server answers and
   * publishes), checked against the runtime's own state (disagreements reported).
   * Null only while the tab is being built.
   */
  shadow: ChatLifecycleShadow | null
  /** The published `turn-status`: this tab instance's epoch, its last revision and value. */
  statusEpoch: string
  statusRevision: number
  statusKey: string
  /** The background-job count clients were last told. */
  reportedJobs: number
  /** The background sub-agent count clients were last told (with the jobs). */
  reportedSubagents: number
  /** What was recorded of each prompt in `pendingPrompts` (and the model's pending
   *  ids) when it arrived: who raised it, what for, since when. */
  promptDetails: Map<string, PendingPrompt>
  /** What clients were last told the tab waits on the user for. */
  reportedWaiting: ChatWaiting
  /** The current process was spawned with --resume. */
  usedResume: boolean
  /** A fresh-start retry after a failed resume is already scheduled. */
  retryScheduled: boolean
  /** Opts needed to respawn. */
  respawnOpts: CreateChatOpts
  /** Resolved chat permission mode this session was spawned with. */
  chatMode: string | null
  /** Resolved chat model id this session was spawned with. */
  chatModel: string | null
  /** Resolved reasoning effort this session was spawned with. */
  chatEffort: string | null
  /** Resolved collaboration mode this session was spawned with. */
  chatCollaboration: ChatCollaborationMode | null
  /** Whether Codex Fast Mode was enabled for this session's spawn. */
  chatFastMode: boolean
  onPersistSessionId?: (arg: { conversationId: string; origin: ConversationOrigin }) => void
  onInvalidResume?: () => void
  /**
   * Liveness watchdog — a single recurring timer that forces a session stuck
   * in `starting`/`running` to a terminal state. `null` when disarmed.
   */
  watchdogTimer: ReturnType<typeof setTimeout> | null
  /** Kill-escalation ladder position for the watchdog. */
  watchdogKillStage: 'none' | 'sigterm' | 'sigkill'
  /** Timestamp (ms) of the last forward-progress signal while `running`. */
  watchdogLastProgress: number
  /** When the watchdog timer was last armed: a freeze after it voids the window. */
  watchdogArmedAt: number
  /**
   * Watchdog kills restarted in a row with no completed turn between (a `result`
   * resets it): bounds an agent that hangs every time it starts or runs.
   */
  watchdogRestarts: number
  /**
   * The prompts (`permission-request` ids: permission cards, AskUserQuestion,
   * plan approval) the CLI is parked on. Non-empty drives the idle flip, so tab
   * indicators / kanban / automations see "waiting on user", and gates the queue
   * drainer: draining a queued user_message into stdin mid-tool would interleave
   * with the pending tool_result the SDK still expects. A COUNT, not a flag:
   * with parallel tool calls the first answer must not reopen the gate while
   * another prompt still waits. Emptied by each prompt's answer or withdrawal,
   * and by the turn's end.
   */
  pendingPrompts: Set<string>
  /**
   * A pending prompt parked the main turn: one arrived while it ran. Answering
   * the last prompt resumes only that turn; a background helper's prompt answered
   * between turns leaves the tab idle. Cleared when no prompt waits.
   */
  promptParkedTurn: boolean
  /**
   * Queued messages added to the running turn ("Send now") that the
   * agent has not picked up yet, by id, with the process they were written to.
   * Still the queue's: no timeline row, no outbox entry until the pickup.
   */
  steers: Map<string, { message: OutgoingUserMessage; gen: number }>
  /** The user stopped the current turn: its aborted `result` is an end, not an error. */
  turnInterrupted: boolean
  /**
   * The chat was opened in another folder while work ran in this one (a task's
   * worktree linked or unlinked): what to open it with once nothing runs that the
   * move would kill (`applyPendingMove`). Null/absent: no move waits.
   */
  pendingMove?: CreateChatOpts | null
  /** Any assistant progress (live or saved) since the last user message. */
  turnProgress: boolean
  /** Live-event counter (see `TransportDeps.broadcastEvent`). */
  liveSeq: number
  /** A respawn in progress — new starts wait for it. */
  respawning: Promise<void> | null
  /** The untested-CLI notice was shown for this tab. */
  versionNoticed: boolean
  /**
   * The CLI version this tab's next spawn most likely runs: the last `turn-init`
   * of its processes, else the hydrate hint. Gates spawn options an older CLI
   * would refuse (`AgentSpawnOpts.cliVersion`).
   */
  cliVersion: string | null
  /** A CLI of this tab refused a version-gated option: spawn without them. */
  optionalFlagsRefused: boolean
  /**
   * A process of this tab reported `sessionId` as its conversation: it exists
   * now (the CLI keeps it), whether or not its id reached the DB yet.
   */
  sessionConfirmed: boolean
  /**
   * `sessionId`'s conversation ran a turn (or was resumed, forked, switched to:
   * one that already had). A CLI that mints the id (Codex) keeps a thread only
   * once it ran one, so until then there is nothing to resume or to save.
   */
  sessionUsed: boolean
  /** A minted id seen before its conversation ran a turn: saved when it does. */
  pendingPersist: { conversationId: string; origin: ConversationOrigin } | null
  /** The next (resuming) spawn reads the conversation's past from the CLI (a switch, Codex). */
  pendingHistoryImport: boolean
  /**
   * A fork (plan 3.3) the CLI has not confirmed yet: `sessionId` is the fork's
   * id, and every spawn until the CLI reports it forks again — an unconfirmed
   * fork wrote nothing, so the same id is still free (chat-a check R3b).
   */
  pendingFork: { fromSessionId: string; atMessageUuid: string } | null
  /** Removed (tab closed / reset): nothing may touch it any more. */
  storageFailed?: boolean
  closed: boolean
  closing: boolean
}

// ---- liveness watchdog ----
// Guarantees every session reaches a terminal state. A session stuck in
// `starting` (subprocess never reported ready) or `running` (a turn making no
// forward progress) is force-killed; a subprocess that died without delivering
// an `exit` event is reaped through the canonical exit handler. Self-healing:
// the timer re-arms across kill escalation, so `dead` is reached even when
// every kill's `exit` event is lost — and for a routed process, whose liveness
// the hub cannot probe, the SIGKILL rung ends it as dead instead of re-probing
// forever.

type WatchdogVector = 'stuck-starting' | 'running-stall' | 'fatal-kill'

export interface CreateChatOpts {
  /** A side discussion must never fall back to resuming its parent's session. */
  isolatedConversation?: boolean
  initialFork?: { fromSessionId: string; atMessageUuid: string }
  tabId: string
  /** Task id — required so `pty:state-change` broadcasts use `${taskId}:${tabId}` keys. */
  taskId: string
  mode: string
  cwd: string
  /** If set, --resume <id>; otherwise fresh --session-id <newUuid>. */
  conversationId: string | null
  /** Shell-parsed flags (e.g. ['--allow-dangerously-skip-permissions']). */
  providerFlags: string[]
  /**
   * Computer this session's agent process should spawn on. `null`/absent = the hub.
   * Mirrors `PtySpawnSpec.computerId` — the routing backend reads it to dispatch,
   * and a non-routing (test/default) setup ignores it entirely.
   */
  computerId?: string | null
  /**
   * Project this session belongs to, so the COMPUTER can resolve its own cwd when
   * `cwd` is empty — the hub cannot, having no path column that could be right
   * about more than one machine. `cwd` still wins when set (a worktree, or a
   * `task.base_dir` the user chose). Mirrors `PtySpawnSpec.projectId`.
   */
  projectId?: string | null
  /** Extra env overrides (PATH enrichment already applied by caller or inherited). */
  env?: EnvOverlay
  /**
   * Agent-start lane on the computer: `foreground` (a user action, default) or
   * `background` (a restore) — restoring many tabs starts their agents a few at
   * a time instead of all at once.
   */
  admission?: 'foreground' | 'background'
  /**
   * Callback when adapter discovers a session_id in the stream. The transport
   * tags it with a provenance `origin` — `slay-spawned-*` when the discovered
   * id matches the one slay sent/minted, `foreign-observed` when it doesn't
   * (e.g. user typed `claude --resume <other>` in the PTY). The caller
   * persists via `recordConversation` in task_conversations.
   */
  onPersistSessionId?: (arg: { conversationId: string; origin: ConversationOrigin }) => void
  /** Called when --resume was attempted but the stored session id is invalid. Clear it. */
  onInvalidResume?: () => void
  /**
   * If true, transport auto-retries a single fresh spawn when --resume is rejected.
   * Default true. The user's message is re-sent to the fresh process.
   */
  autoRetryOnInvalidResume?: boolean
  /**
   * Test override for the tab's saved history. Normally the transport loads it
   * itself (`eventStore`), after any previous instance of the tab finished writing.
   */
  initialBuffer?: BufferedEvent[]
  /** Test override: starting seq (defaults to newest saved seq + 1). */
  initialNextSeq?: number
  /**
   * Resolved chat permission/runtime mode this spawn corresponds to. Stored
   * on the Session and surfaced via ChatSessionInfo. When null, the provider
   * doesn't use a mode concept.
   */
  chatMode?: string | null
  /** Resolved chat model id for the spawn (provider-specific). */
  chatModel?: string | null
  /** Resolved reasoning effort for the spawn (claude --effort). */
  /** Claude: a `ChatEffort`; Codex: any effort its model lists (`ultra`, …). */
  chatEffort?: string | null
  /** Resolved collaboration mode for the spawn (Codex `turn/start.collaborationMode`). */
  chatCollaboration?: ChatCollaborationMode | null
  /** Whether Codex Fast Mode (`serviceTier: 'fast'`) is enabled for the spawn. */
  chatFastMode?: boolean
  /**
   * The CLI version last seen for this task's project + mode (`chat_cli_snapshots`):
   * the tab's first hint for version-gated spawn options (see `ChatTab.cliVersion`).
   */
  cliVersion?: string | null
}

/** A message Stop took back. */
interface PoppedMessage {
  text: string
  id?: string
  content: UserContentBlock[]
}

/** What became of a steered message ("Send now"). */
export type SteerOutcome = 'picked-up' | 'returned'
export type SteerListener = (tabId: string, id: string, outcome: SteerOutcome) => void
/** `ok`: the agent took the request (pickup comes later); else nothing was sent. */
export type SteerResult = { ok: true } | { ok: false; reason: string }

export interface StopTurnResult extends StopResult {
  /** `interrupt`: the process stayed. `respawn`: it was replaced (the fallback). */
  via: 'interrupt' | 'respawn'
}

/**
 * How a client opens a tab: `paged` — the projection's snapshot (state as of
 * `snapshot.seq`, its tail's rows; older rows load by page), the saved events
 * after it, and what streams right now; `full` — replay every event
 * (`getReplay`): no projection, or the client's reducer is another version.
 */
/** Snapshots `openTimeline` takes at most before it answers `full`. */
const OPEN_TIMELINE_ATTEMPTS = 3

export type ChatTimelineOpenResult =
  | {
      kind: 'paged'
      snapshot: ReturnType<typeof packTimelineOpen<TimelineOpen>>
      events: BufferedEvent[]
      live: ChatReplay['live']
    }
  | ChatTimelineFullOpen

/** What a client needs to (re)draw a tab: its saved events, plus what is streaming right now. */
export interface ChatReplay {
  events: BufferedEvent[]
  live: {
    /** The saved seq these live events follow. */
    afterSeq: number
    /** The tab's live counter at this snapshot; later live events are newer. */
    liveSeq: number
    events: AgentEvent[]
  }
}

export class ChatTransportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChatTransportError'
  }
}

/** Independent chat transport. Each computer hub connection owns one instance. */
export function createChatTransport(
  initialDeps: Partial<TransportDeps> = {},
  conversations: ConversationRegistry = createConversationRegistry()
) {
  const { isConversationLive, registerConversationHolder } = conversations

  /**
   * Default broadcast goes through the host bridge (Electron host: real
   * BrowserWindows; tests + standalone server: inert bridge → no-op).
   */
  function electronBroadcast(
    channel: 'chat:event' | 'chat:exit' | 'pty:state-change'
  ): (...args: unknown[]) => void {
    return (...args: unknown[]) => {
      for (const w of getPtyHostBridge().getAllWindows()) {
        if (w.isDestroyed()) continue
        w.webContents.send(channel, ...args)
      }
    }
  }
  const chatEvents = new TypedEmitter<ChatEventMap>()

  /**
   * A chat agent's state change, onto the stream `pty.onStateChange` reads — the same
   * `{ sessionId, newState, oldState }` a terminal agent's carries, keyed
   * `${taskId}:${tabId}`, so every client follows chat agents live with the
   * subscription it already holds (and the owner gate filters them like any session).
   *
   * `not-spawned` is not a client state: a tab hydrated but never started has no
   * process, which in the shared vocabulary is `dead` (`isAliveTerminalState`), and
   * the session registry lists it as no session at all. A transition never LANDS in
   * `not-spawned` (only hydrate sets it); one that leaves it is reported from `dead`.
   */
  function publishChatStateChange(
    sessionId: string,
    newState: ChatTerminalState,
    oldState: ChatTerminalState
  ): void {
    if (newState === 'not-spawned') return
    ptyEvents.emit(
      'state-change',
      sessionId,
      newState,
      oldState === 'not-spawned' ? 'dead' : oldState
    )
  }

  const noEventStore: ChatEventStore = {
    insert: async () => 'inserted',
    ...memoryChatEventReads(() => [])
  }

  const defaultDeps: TransportDeps = {
    userInputTracker: {
      mark: markSessionUserInput,
      clear: clearSessionUserInputMark,
      has: hasSessionUserInput
    },
    spawn: realSpawn,
    whichBinary: realWhichBinary,
    broadcastEvent: (tabId, event, seq, live, at) => {
      chatEvents.emit('event', tabId, event, seq, live, at)
      electronBroadcast('chat:event')(tabId, event, seq, live, at)
    },
    broadcastExit: (tabId, sessionId, code, signal) => {
      chatEvents.emit('exit', tabId, sessionId, code, signal)
      electronBroadcast('chat:exit')(tabId, sessionId, code, signal)
    },
    broadcastStateChange: (sessionId, newState, oldState) => {
      publishChatStateChange(sessionId, newState, oldState)
      electronBroadcast('pty:state-change')(sessionId, newState, oldState)
    },
    broadcastBackgroundJobs: (sessionId, count, detail) => {
      ptyEvents.emit('background-jobs', sessionId, count, undefined, detail)
    },
    broadcastWaitingOn: (sessionId, waitingOn, awaitingUser) => {
      ptyEvents.emit('waiting-on', sessionId, waitingOn, awaitingUser)
    },
    persistEvent: () => {
      // No-op default: side effects are wired in main via configureTransport().
    },
    eventStore: noEventStore,
    isProcessAlive: (pid) => {
      try {
        process.kill(pid, 0)
        return true
      } catch {
        return false
      }
    }
  }

  let deps: TransportDeps = { ...defaultDeps, ...initialDeps }

  function setTransportDepsForTests(override: Partial<TransportDeps>): void {
    deps = { ...defaultDeps, ...override }
  }

  /**
   * Composition-root hook to persist how a chat tab's agent last ended
   * (`terminal_tabs.agent_state`). We can't import the task-terminals package from
   * inside the terminal package (would cycle), so the app wires this at boot. Called
   * `running` on successful spawn and `stopped` on natural / user-initiated exit,
   * unless the app is shutting down (see `setChatShuttingDown`). Same recorder type
   * as the pty manager's — one recorder serves both.
   */
  let agentStateRecorder: AgentStateRecorder | null = null
  function setAgentStateTabRecorder(fn: AgentStateRecorder | null): void {
    agentStateRecorder = fn
  }
  /** See the pty-manager twin: readable so a test can assert the composition root
   *  actually installed a recorder in THIS process. */
  function getAgentStateTabRecorder(): AgentStateRecorder | null {
    return agentStateRecorder
  }

  /**
   * Shutdown gate. When true, the exit handler leaves `agent_state` at `running`
   * so the next boot can auto-restart this chat session. Composition root
   * MUST set this true during app quit before calling `shutdownChatTransports`.
   */
  let isShuttingDown = false
  function setShuttingDown(v: boolean): void {
    isShuttingDown = v
  }

  const DEFAULT_SHUTDOWN_TERM_GRACE_MS = 1500
  const DEFAULT_SHUTDOWN_HARD_TIMEOUT_MS = 5000

  /** Production-side dep injection (e.g. wire persistEvent to SQLite at startup). */
  function configureTransport(override: Partial<TransportDeps>): void {
    deps = { ...deps, ...override }
  }

  function resetTransportDeps(): void {
    deps = defaultDeps
  }

  function getWorkspaceChanges(tabId: string, id: string) {
    return deps.workspaceStore?.get(tabId, id) ?? Promise.resolve(null)
  }

  function getWorkspaceFileDiff(tabId: string, id: string, path: string) {
    return deps.workspaceStore?.getFileDiff?.(tabId, id, path) ?? Promise.resolve(null)
  }

  // Liveness watchdog — guarantees a session always reaches a terminal state.
  // `starting`: max wait for the subprocess to report ready (mirrors the xterm
  // watchdog). `running`: max time with NO forward progress — a sliding window
  // reset by every progress event, so a long healthy turn is never false-killed —
  // and while a tool call is open, that tool's own timeout (chat-watchdog.ts).
  // `kill grace`: wait after a SIGTERM before escalating to SIGKILL.
  const WATCHDOG_STARTING_BOUND_MS = 20_000
  const WATCHDOG_RUNNING_STALL_MS = 300_000
  const WATCHDOG_KILL_GRACE_MS = 2_000
  /** A start waits for its process this long: the computer's admission queue + the link. */
  const WATCHDOG_SPAWN_REPLY_BOUND_MS = 120_000
  /** A silent agent's answer to the liveness probe (`probeLiveness`) may take this long. */
  const WATCHDOG_PROBE_TIMEOUT_MS = 5_000
  /** Watchdog kills restarted in a row (no completed turn between) before one stays stopped. */
  const WATCHDOG_MAX_RESTARTS = 2

  function suspendClock(): Pick<SuspendClock, 'lastResumeAt'> {
    return deps.suspendClock ?? processSuspendClock()
  }

  function watchdogTimings(): {
    startingBoundMs: number
    runningStallMs: number
    killGraceMs: number
    spawnReplyBoundMs: number
    probeTimeoutMs: number
  } {
    const t = deps.watchdogTimings
    if (t)
      return {
        ...t,
        spawnReplyBoundMs: t.spawnReplyBoundMs ?? t.startingBoundMs,
        probeTimeoutMs: t.probeTimeoutMs ?? t.killGraceMs
      }
    return {
      startingBoundMs: WATCHDOG_STARTING_BOUND_MS,
      runningStallMs: WATCHDOG_RUNNING_STALL_MS,
      killGraceMs: WATCHDOG_KILL_GRACE_MS,
      spawnReplyBoundMs: WATCHDOG_SPAWN_REPLY_BOUND_MS,
      probeTimeoutMs: WATCHDOG_PROBE_TIMEOUT_MS
    }
  }

  const tabs = new Map<string, ChatTab>()
  /** Closing tabs' final writes, awaited before the same tab is hydrated again. */
  const closing = new Map<string, { tab: ChatTab; work: Promise<void>; failed: boolean }>()
  const pendingProcessControls = new WeakMap<ChatTab, Promise<void>>()
  type ControlGroup = {
    tab: ChatTab
    proc: ChatProcess
    boundary: ReturnType<ChatProcess['outputBoundary']>
    cut: { candidate?: Promise<PoppedMessage | null> }
    refs: number
    released: boolean
    previousStopping: boolean
    ack?: Promise<unknown>
    ackSettled: boolean
    ackFailed: boolean
    stop?: Promise<unknown>
    unwatchExit?: () => void
    resume(): void
    tail: Promise<void>
    decisionMade: boolean
    removed: boolean
  }
  const controlGroups = new WeakMap<ChatTab, ControlGroup>()
  const controlContinuation = new AsyncLocalStorage<{
    tab: ChatTab
    proc: ChatProcess
    group: ControlGroup
    ack: Promise<unknown>
    release(): void
    used: boolean
  }>()

  function stateKey(tab: ChatTab): string {
    return `${tab.taskId}:${tab.tabId}`
  }

  function diagnostic(
    tab: ChatTab,
    level: 'info' | 'warn' | 'error',
    event: string,
    message: string,
    payload: Record<string, unknown> = {}
  ): void {
    try {
      const record: DiagnosticEvent = {
        level,
        source: 'main',
        event,
        taskId: tab.taskId,
        sessionId: stateKey(tab),
        message,
        payload: { tabId: tab.tabId, mode: tab.mode, ...payload }
      }
      if (deps.diagnostic) deps.diagnostic(tab.tabId, record)
      else recordDiagnosticEvent(record)
    } catch {
      // A diagnostic failure must not copy private content into a fallback log.
      console.error(`[chat-transport] ${event}: diagnostic persistence failed`)
    }
  }

  function clearWatchdog(tab: ChatTab): void {
    if (tab.watchdogTimer !== null) {
      clearTimeout(tab.watchdogTimer)
      tab.watchdogTimer = null
    }
    tab.watchdogKillStage = 'none'
  }

  /**
   * When the running turn counts as stuck: silence window, or the open tools' own
   * bounds — and never sooner than a full silence window after the host last woke
   * (the agent's in-flight call died with the sleep; it needs time to retry).
   */
  function runningDeadlineOf(tab: ChatTab): number {
    const stallMs = watchdogTimings().runningStallMs
    return Math.max(
      runningDeadline({
        lastProgressAt: tab.watchdogLastProgress,
        stallMs,
        openTools: tab.proc?.openTools.values() ?? []
      }),
      suspendClock().lastResumeAt() + stallMs
    )
  }

  /** Arm (or re-arm) the watchdog for the session's current non-terminal state. */
  function armWatchdog(tab: ChatTab): void {
    if (tab.watchdogTimer !== null) clearTimeout(tab.watchdogTimer)
    const t = watchdogTimings()
    let delay: number
    if (tab.terminalState === 'starting') {
      delay = tab.proc && !tab.proc.spawned ? t.spawnReplyBoundMs : t.startingBoundMs
    } else if (tab.terminalState === 'running') {
      delay = Math.max(0, runningDeadlineOf(tab) - Date.now())
    } else {
      tab.watchdogTimer = null
      return
    }
    tab.watchdogArmedAt = Date.now()
    tab.watchdogTimer = setTimeout(() => fireWatchdog(tab), delay)
    tab.watchdogTimer.unref?.()
  }

  /**
   * Arm a short kill-grace tick after a SIGTERM (used by the fatal-error path)
   * so the next fire escalates to SIGKILL regardless of the session's state.
   */
  function armWatchdogForKill(tab: ChatTab): void {
    if (tab.watchdogTimer !== null) clearTimeout(tab.watchdogTimer)
    tab.watchdogKillStage = 'sigterm'
    tab.watchdogTimer = setTimeout(() => fireWatchdog(tab), watchdogTimings().killGraceMs)
    tab.watchdogTimer.unref?.()
  }

  function recordWatchdogFire(
    tab: ChatTab,
    vector: WatchdogVector,
    outcome: 'no-child' | 'missed-exit' | 'alive' | 'unconfirmed-kill',
    killStage: ChatTab['watchdogKillStage']
  ): void {
    diagnostic(tab, 'warn', 'chat.watchdog_fired', `${vector} → ${outcome}`, {
      vector,
      outcome,
      killStage,
      terminalState: tab.terminalState
    })
  }

  async function fireWatchdog(tab: ChatTab): Promise<void> {
    tab.watchdogTimer = null
    // Already terminal / replaced — nothing to do.
    if (tab.closed || tab.ended || tab.terminalState === 'dead' || tabs.get(tab.tabId) !== tab) {
      clearWatchdog(tab)
      return
    }
    // When not mid-kill, only `starting`/`running` are watched. A session resting
    // in `idle`/`error` is correct. Mid-kill (`watchdogKillStage !== 'none'`, set
    // by the fatal-error path) proceeds regardless of state.
    if (
      tab.watchdogKillStage === 'none' &&
      tab.terminalState !== 'starting' &&
      tab.terminalState !== 'running'
    ) {
      clearWatchdog(tab)
      return
    }
    const timings = watchdogTimings()
    // Freeze guard: the host slept (or the process was otherwise frozen) after
    // this timer was armed, so the silence about to be judged was never observed
    // — on wake the agent's in-flight request is retrying, not stuck. Judge again
    // with a window this process is awake for. Mid-kill escalation is not deferred.
    if (tab.watchdogKillStage === 'none') {
      const resumedAt = suspendClock().lastResumeAt()
      if (resumedAt > tab.watchdogArmedAt) {
        diagnostic(
          tab,
          'info',
          'chat.watchdog_after_freeze',
          'host was suspended — re-arming instead of judging',
          { terminalState: tab.terminalState, armedAt: tab.watchdogArmedAt, resumedAt }
        )
        armWatchdog(tab)
        return
      }
    }
    // `running` recheck: progress (or a tool call opening) may have moved the
    // deadline after the timer was set — re-arm for the remainder instead of
    // false-killing.
    if (tab.terminalState === 'running' && tab.watchdogKillStage === 'none') {
      if (runningDeadlineOf(tab) > Date.now()) {
        armWatchdog(tab)
        return
      }
    }
    const vector: WatchdogVector =
      tab.terminalState === 'starting'
        ? 'stuck-starting'
        : tab.terminalState === 'running'
          ? 'running-stall'
          : 'fatal-kill'
    const proc = tab.proc
    if (!proc || proc.ended) {
      recordWatchdogFire(tab, vector, 'no-child', tab.watchdogKillStage)
      transitionState(tab, 'dead')
      clearWatchdog(tab)
      return
    }
    if (proc.waitingForStorage && tab.watchdogKillStage === 'none') {
      // We paused this pipe deliberately. Silence here says nothing about the
      // provider; heartbeats and explicit stop/cancel remain on the host path.
      tab.watchdogLastProgress = Date.now()
      armWatchdog(tab)
      return
    }
    // Liveness probe is LOCAL-ONLY. `deps.isProcessAlive` is `process.kill(pid, 0)`
    // on THIS machine, so probing a routed session's pid would interrogate whatever
    // hub-local process happens to share that number — a false "alive" (or a false
    // "dead" that reaps a healthy remote turn). For a routed spawn we cannot observe
    // liveness from here, so skip straight to kill escalation, whose frames the
    // computer answers authoritatively.
    const pid = proc.pid
    const canProbe = proc.probeable && pid > 0
    const alive = canProbe ? deps.isProcessAlive(pid) : true
    if (!alive) {
      // Subprocess is dead but its `exit` event never arrived (missed-exit race)
      // — reap it through the canonical exit handler, no teardown duplication.
      recordWatchdogFire(tab, vector, 'missed-exit', tab.watchdogKillStage)
      clearWatchdog(tab)
      proc.reap(null, 'SIGKILL')
      return
    }
    if (
      vector === 'running-stall' &&
      tab.watchdogKillStage === 'none' &&
      proc.driver.probeLiveness
    ) {
      const progressAt = tab.watchdogLastProgress
      const responsive = await proc.driver.probeLiveness(timings.probeTimeoutMs).catch(() => false)
      // An answer belongs to this process and this silence window only. Stop,
      // completion, new input, replacement, or progress while probing wins.
      if (
        tab.closed ||
        tab.ended ||
        tabs.get(tab.tabId) !== tab ||
        tab.proc !== proc ||
        proc.ended ||
        proc.stopRequested ||
        proc.stoppingTurn ||
        tab.terminalState !== 'running' ||
        tab.watchdogKillStage !== 'none'
      )
        return
      if (
        responsive ||
        tab.watchdogLastProgress !== progressAt ||
        runningDeadlineOf(tab) > Date.now()
      ) {
        if (responsive) {
          diagnostic(
            tab,
            'info',
            'chat.watchdog_responsive',
            'silent provider answered health probe'
          )
          tab.watchdogLastProgress = Date.now()
        }
        armWatchdog(tab)
        return
      }
    }
    if (tab.watchdogKillStage === 'sigkill' && !canProbe) {
      // Routed: SIGKILL sent a grace ago and still no exit (computer unreachable,
      // or the frame lost). Nothing more can be learned — end it as dead rather
      // than re-probing forever. Its late output, if any, is dropped at the door.
      recordWatchdogFire(tab, vector, 'unconfirmed-kill', tab.watchdogKillStage)
      clearWatchdog(tab)
      // It may still run on its computer: a restart could put two processes on one
      // conversation. It stays stopped.
      proc.watchdogRestart = false
      proc.reap(null, 'SIGKILL')
      return
    }
    // Alive past the bound — escalate one kill rung, then re-arm to verify.
    recordWatchdogFire(tab, vector, 'alive', tab.watchdogKillStage)
    if (tab.watchdogKillStage === 'none') {
      if (vector !== 'fatal-kill') {
        // A stuck agent is not left dead: its exit restarts it (resuming the
        // conversation), unless it already hung that often in a row.
        const restart = tab.watchdogRestarts < WATCHDOG_MAX_RESTARTS
        proc.watchdogRestart = restart
        proc.watchdogKilled = true
        const name = tab.backend.displayName
        // Every failure is visible: say why the agent is being stopped.
        routeHostEvent(tab, {
          kind: 'notice',
          id: randomUUID(),
          level: 'warning',
          code: 'watchdog-killed',
          text:
            vector === 'stuck-starting'
              ? restart
                ? `${name} did not start in time, so it was restarted.`
                : `${name} did not start in time and was stopped.`
              : restart
                ? `${name} stopped responding, so it was restarted. Its last turn was cut off; send a message to continue.`
                : `${name} stopped responding and was stopped.`,
          detail: { vector, restart }
        })
      }
      proc.kill('SIGTERM')
      tab.watchdogKillStage = 'sigterm'
    } else if (tab.watchdogKillStage === 'sigterm') {
      proc.kill('SIGKILL')
      tab.watchdogKillStage = 'sigkill'
    }
    // 'sigkill' already sent (local) — keep re-probing; SIGKILL is uninterceptable
    // so the process dies within a window or two and the next fire reaps it.
    tab.watchdogTimer = setTimeout(() => fireWatchdog(tab), timings.killGraceMs)
    tab.watchdogTimer.unref?.()
  }

  function transitionState(tab: ChatTab, next: ChatTurnState): void {
    if (tab.terminalState === next) return
    // A process the host is stopping only ends: nothing it still says (a late
    // `result`, a prompt) brings the tab back. A respawn clears `tab.proc` first.
    if (next !== 'dead' && tab.proc?.stopRequested && !tab.proc.ended) return
    // Leaving a watched state for a resting/terminal one — disarm.
    if (next === 'idle' || next === 'error' || next === 'dead') {
      clearWatchdog(tab)
    }
    tab.terminalState = next
    const stateSessionId = stateKey(tab)
    // The startup card's agent count: a routed start waits on its computer for an
    // admission slot until `onSpawn` (→ `idle`); an in-process spawn launches at once.
    if (next === 'starting') agentStarts.mark(stateSessionId, deps.backend ? 'queued' : 'booting')
    else agentStarts.clear(stateSessionId)
    publishState(tab)
    // Edge-trigger: any time we land in `idle` (post-result, post-spawn, etc.)
    // give the queue drainer a chance to push the next user-message. Scheduled
    // via setImmediate so the drain's dispatch path doesn't re-enter the event
    // pipeline inside the current event tick.
    if (next === 'idle') kickQueueDrainer(tab)
  }

  /**
   * The state clients see: the turn's, except a turn that is over with nothing
   * waiting on the user while a background sub-agent still runs — `background`
   * (the ladder of `agent-tree.ts`: needs you > working > helpers > idle).
   */
  /**
   * The lifecycle model's status; null when the model gave up (its reducer threw):
   * the runtime's own state applies.
   * The runtime's state still drives its internal mechanics (watchdog, steering,
   * Stop); what the server answers and publishes comes from here.
   */
  function authorityOf(tab: ChatTab): ChatLifecycleSnapshot | null {
    return tab.shadow?.authority() ?? null
  }

  /** The turn state the server answers and publishes (see `authorityOf`). */
  function turnStateOf(tab: ChatTab): ChatTurnState {
    return authorityOf(tab)?.state ?? tab.terminalState
  }

  function reportedStateOf(tab: ChatTab): ChatTurnState | 'background' {
    return authorityOf(tab)?.reportedState ?? runtimeReportedState(tab)
  }

  function runtimeReportedState(tab: ChatTab): ChatTurnState | 'background' {
    if (
      tab.terminalState === 'idle' &&
      tab.pendingPrompts.size === 0 &&
      tab.work.counts().subAgents > 0
    )
      return 'background'
    return tab.terminalState
  }

  /** Tell clients the tab's state and background-job count, when they changed. */
  function publishState(tab: ChatTab): void {
    // The model takes the rows being published in, in order: publish once settled.
    if (publicationBusy.has(tab)) {
      statusDeferred.add(tab)
      return
    }
    const sessionId = stateKey(tab)
    const next = tab.hibernated ? 'hibernated' : reportedStateOf(tab)
    const old = tab.reportedState
    if (next !== old) {
      tab.reportedState = next
      deps.broadcastStateChange(sessionId, next, old)
      deps.onStateChange?.(sessionId, next, old)
    }
    const work = tab.closed ? { jobs: 0, subAgents: 0, schedules: 0 } : tab.work.counts()
    if (work.jobs !== tab.reportedJobs || work.subAgents !== tab.reportedSubagents) {
      tab.reportedJobs = work.jobs
      tab.reportedSubagents = work.subAgents
      const detail: BackgroundWorkDetail = work.subAgents > 0 ? { subagents: work.subAgents } : {}
      deps.broadcastBackgroundJobs(sessionId, work.jobs, detail)
      deps.onBackgroundJobsChange?.(sessionId, work.jobs, detail)
    }
    publishWaiting(tab, sessionId)
    publishStatus(tab)
    if (tab.pendingMove) schedulePendingMove(tab)
  }

  /**
   * Tell clients what the tab waits on the user for, when it changed: its pending
   * prompts (the set that parks the turn), read as `awaitingUser` + `waitingOn`.
   * Nothing once the tab is closed, ended or dormant.
   */
  function publishWaiting(tab: ChatTab, sessionId: string): void {
    const pending = statusOf(tab).pendingRequestIds
    // Details of prompts no longer pending go (answered, withdrawn, turn over).
    for (const id of tab.promptDetails.keys())
      if (!pending.includes(id) && !tab.pendingPrompts.has(id)) tab.promptDetails.delete(id)
    const next =
      tab.closed || tab.ended || tab.hibernated
        ? NOT_WAITING
        : chatWaitingOf(pending, tab.promptDetails)
    if (sameChatWaiting(next, tab.reportedWaiting)) return
    tab.reportedWaiting = next
    deps.broadcastWaitingOn(sessionId, next.waitingOn, next.awaitingUser)
    deps.onWaitingOnChange?.(sessionId, next.waitingOn, next.awaitingUser)
  }

  /**
   * Tell clients the turn status, live on the chat's event stream, when it changed
   * (`turn-status`; the splitter keeps the latest for a viewer attaching later).
   */
  function publishStatus(tab: ChatTab): void {
    if (tab.closed) return
    // Never ahead of the rows being published: sent once they settled (`enqueueEvent`).
    if (publicationBusy.has(tab)) {
      statusDeferred.add(tab)
      return
    }
    const status = statusOf(tab)
    const key = JSON.stringify(status)
    if (key === tab.statusKey) return
    tab.statusKey = key
    const event: AgentEvent = {
      kind: 'turn-status',
      authoritative: true,
      epoch: tab.statusEpoch,
      revision: ++tab.statusRevision,
      ...status
    }
    for (const live of tab.splitter.route(event).live) broadcastLive(tab, live)
  }

  /** The tab's process is new, replaced or gone: none of the old one's work runs on. */
  function clearBackgroundWork(tab: ChatTab): void {
    tab.work.clear()
    publishState(tab)
  }

  /**
   * Let the queue drainer try the next message (it re-checks the gate itself).
   * On every move into `idle`, and whenever the gate may have opened while idle:
   * the last in-flight message settled (the CLI acks `completed` AFTER the turn's
   * result) or the last pending prompt went. Scheduled via setImmediate so the
   * drain's dispatch path doesn't re-enter the event pipeline in this tick.
   */
  function kickQueueDrainer(tab: ChatTab): void {
    if (!queueDrainer || tab.closed || turnStateOf(tab) !== 'idle') return
    const tabId = tab.tabId
    const drain = queueDrainer
    setImmediate(() => drain(tabId))
  }

  let queueDrainer: ((tabId: string) => void) | null = null

  /**
   * Wire a drain callback the transport invokes whenever a session transitions
   * into `idle`. The callback is responsible for popping the head of the
   * persisted chat queue (if any) and dispatching it. Called from
   * chat-queue-handlers at registration time. Single global slot — registering
   * twice replaces.
   */
  function registerChatQueueDrainer(fn: (tabId: string) => void): void {
    queueDrainer = fn
  }

  /**
   * Read the current terminal state for a tab. Used by the queue drainer to
   * gate "should I pop?" — a send during a running turn would interleave with
   * the in-flight assistant response on the subprocess's stdin.
   */
  function getSessionTerminalState(tabId: string): ChatTurnState | null {
    const tab = tabs.get(tabId)
    if (!tab) return null
    // The queue drainer starts a dormant process only when there's a message ready.
    return tab.hibernated ? 'not-spawned' : turnStateOf(tab)
  }

  /**
   * True if the CLI is parked on a user-blocking permission_request (e.g.
   * AskUserQuestion). Drainer must NOT pop queued user_messages in this state —
   * sending them as user_message blocks would interleave with the pending
   * tool_result the SDK still expects.
   */
  function isSessionAwaitingUserInput(tabId: string): boolean {
    const tab = tabs.get(tabId)
    return tab ? statusOf(tab).pendingRequestIds.length > 0 : false
  }

  /**
   * May the queue send its next message to this tab now? Idle, not parked on a
   * prompt, and no earlier message still on its way (accepted, being written, or
   * not yet answered) — the state the drainer re-checks after popping.
   */
  /**
   * Is a turn open on this tab — running, parked on a prompt (which reads as
   * `idle`), or a message on its way to the agent? Replacing the process now
   * would cut that turn.
   */
  function isTurnOpen(tabId: string): boolean {
    const tab = tabs.get(tabId)
    return tab ? turnOpen(tab) : false
  }

  function turnOpen(tab: ChatTab): boolean {
    return authorityOf(tab)?.turnOpen ?? runtimeTurnOpen(tab)
  }

  /** The main turn runs or is parked on its prompt, or a message is on its way. */
  function runtimeMainTurnOpen(tab: ChatTab): boolean {
    return tab.terminalState === 'running' || tab.promptParkedTurn || tab.outbox.inFlight() > 0
  }

  function runtimeTurnOpen(tab: ChatTab): boolean {
    return (
      tab.terminalState === 'running' ||
      tab.pendingPrompts.size > 0 ||
      tab.promptParkedTurn ||
      tab.outbox.inFlight() > 0
    )
  }

  /** The status the server answers and publishes: the model's or the runtime's (`authorityOf`). */
  function statusOf(
    tab: ChatTab
  ): ChatTurnStatus & { reportedState: ChatTurnState | 'background'; mainTurnOpen: boolean } {
    const model = authorityOf(tab)
    if (model)
      return {
        state: model.state,
        reportedState: model.reportedState,
        turnOpen: model.turnOpen,
        mainTurnOpen: model.mainTurnOpen,
        pendingRequestIds: [...model.pendingRequestIds],
        outboxInFlight: model.outboxInFlight
      }
    return {
      state: tab.terminalState,
      reportedState: runtimeReportedState(tab),
      turnOpen: runtimeTurnOpen(tab),
      mainTurnOpen: runtimeMainTurnOpen(tab),
      pendingRequestIds: [...tab.pendingPrompts],
      outboxInFlight: tab.outbox.inFlight()
    }
  }

  /** Where the tab's turn stands (see `ChatTurnStatus`); null for an unknown tab. */
  function getTurnStatus(tabId: string): ChatTurnStatus | null {
    const tab = tabs.get(tabId)
    if (!tab) return null
    const { reportedState: _reported, mainTurnOpen: _main, ...status } = statusOf(tab)
    return status
  }

  function isReadyForQueuedMessage(tabId: string): boolean {
    const tab = tabs.get(tabId)
    if (!tab || !queueGateOpen(tab)) return false
    return authorityOf(tab)?.readyForMessage ?? runtimeReadyForMessage(tab)
  }

  /** Nothing outside the turn holds the queue back (closing, storage, a respawn…). */
  function queueGateOpen(tab: ChatTab): boolean {
    return !(
      tab.closed ||
      tab.ended ||
      tab.storageFailed ||
      tab.hibernated ||
      publicationBusy.has(tab) ||
      tab.respawning ||
      permissionChanges.has(tab.tabId)
    )
  }

  function runtimeReadyForMessage(tab: ChatTab): boolean {
    return (
      tab.terminalState === 'idle' &&
      tab.pendingPrompts.size === 0 &&
      !tab.promptParkedTurn &&
      tab.outbox.inFlight() === 0
    )
  }

  // ---- add to the running turn ("steer") ----

  let steerListener: SteerListener | null = null

  /**
   * Hear what became of each steered message: `picked-up` (the agent took it —
   * its row is in the timeline, the outbox has it) or `returned` (it never got
   * there: withdrawn, dropped, the process ended). Single slot, like the drainer.
   */
  function registerSteerListener(fn: SteerListener | null): void {
    steerListener = fn
  }

  function settleSteer(tab: ChatTab, id: string, outcome: SteerOutcome): void {
    if (!tab.steers.delete(id)) return
    steerListener?.(tab.tabId, id, outcome)
  }

  /** The process a message can be added to now: a running turn, no prompt waiting, not being stopped. */
  function steerableProcess(tab: ChatTab): ChatProcess | null {
    if (tab.closed || !chatCapabilitiesForMode(tab.mode).steerQueued) return null
    if (tab.respawning || permissionChanges.has(tab.tabId)) return null
    if (tab.terminalState !== 'running' || tab.pendingPrompts.size > 0) return null
    const proc = liveProcess(tab.tabId)
    if (
      !proc ||
      !proc.ready ||
      proc.stoppingTurn ||
      proc.stopsPending > 0 ||
      !proc.driver.steerUserTurn
    )
      return null
    return proc
  }

  /** Can a queued message be added to this tab's running turn now? */
  function canSteer(tabId: string): boolean {
    const tab = tabs.get(tabId)
    return tab ? steerableProcess(tab) !== null : false
  }

  /**
   * Add a queued message to the running turn. Resolves `ok` once the agent took
   * the request (Claude: the stdin write; Codex: `turn/steer` accepted) — it is
   * not picked up yet: that is reported to the steer listener. Refused (nothing
   * sent, the message stays an ordinary queued one) when no turn runs, a prompt
   * waits, or the agent turned it down (Codex: the turn had just ended).
   */
  async function steerUserMessage(
    tabId: string,
    message: OutgoingUserMessage
  ): Promise<SteerResult> {
    const tab = tabs.get(tabId)
    if (!tab || tab.closed) return { ok: false, reason: 'This chat tab is closed.' }
    const proc = steerableProcess(tab)
    if (!proc) return { ok: false, reason: `${tab.backend.displayName} is not working right now.` }
    if (tab.steers.has(message.id) || tab.outbox.state(message.id) !== null) {
      return { ok: false, reason: 'That message was already sent.' }
    }
    tab.steers.set(message.id, { message, gen: proc.gen })
    try {
      const prepared =
        proc.driver.prepareUserTurn && !message.content.every((b) => b.type === 'text')
          ? await proc.driver.prepareUserTurn(message)
          : undefined
      // The process ended (or was replaced) while its files were read.
      if (!tab.steers.has(message.id)) return { ok: false, reason: 'The agent stopped.' }
      if (tab.proc !== proc || proc.ended) {
        tab.steers.delete(message.id)
        return { ok: false, reason: 'The agent stopped.' }
      }
      await proc.driver.steerUserTurn!(message, prepared)
      return { ok: true }
    } catch (err) {
      tab.steers.delete(message.id)
      // The provider's own wording ("no active turn to steer") stays in the log.
      diagnostic(tab, 'info', 'chat.steer_refused', 'the agent did not take the message', {
        error: toErrorMessage(err)
      })
      return { ok: false, reason: `${tab.backend.displayName} could not take it right now.` }
    }
  }

  /**
   * Take back a steered message the agent has not picked up (Claude:
   * `cancel_async_message`). True: withdrawn — reported `returned`. False: it
   * was picked up, or the provider cannot withdraw it.
   */
  async function withdrawSteer(tabId: string, id: string): Promise<boolean> {
    const tab = tabs.get(tabId)
    const steer = tab?.steers.get(id)
    if (!tab || !steer || !chatCapabilitiesForMode(tab.mode).withdrawSteered) return false
    const proc = liveProcess(tabId)
    if (!proc || proc.gen !== steer.gen || !proc.driver.applyControl) return false
    try {
      const res = await proc.driver.applyControl(
        { subtype: 'cancel_async_message', message_uuid: id },
        STOP_FOLLOW_UP_TIMEOUT_MS
      )
      if (controlPayload(res)?.cancelled !== true) return false
    } catch (err) {
      diagnostic(tab, 'warn', 'chat.withdraw_failed', 'cancel_async_message failed', {
        error: toErrorMessage(err)
      })
      return false
    }
    settleSteer(tab, id, 'returned')
    return true
  }

  /**
   * The agent took a steered message: its row goes into the timeline HERE —
   * where the agent read it, after the tool call it followed — and the outbox
   * follows it to its answer. A CLI that held it past the turn's end starts a
   * turn with it (Claude, when no tool call came): running again.
   */
  async function pickUpSteer(tab: ChatTab, proc: ChatProcess, id: string): Promise<void> {
    const steer = tab.steers.get(id)
    if (!steer || steer.gen !== proc.gen) return
    const joinsTurn = tab.terminalState === 'running'
    const message: AgentEvent = {
      kind: 'user-message',
      id,
      text: userMessageText(steer.message.content),
      content: steer.message.content,
      ...(joinsTurn ? { joinsTurn: true as const } : {})
    }
    await commitEventNow(tab, message)
    if (!joinsTurn) markTurnStarted(tab, id)
    // Same observer order as a routed host event: the turn starts, then its message.
    shadowEvent(tab, tab.gen, message)
    tab.outbox.join(steer.message, proc.gen)
    settleSteer(tab, id, 'picked-up')
  }

  /** Every steered message of `gen` goes back to the queue (its process ended / is being stopped). */
  function returnSteers(tab: ChatTab, gen: number): void {
    for (const [id, steer] of [...tab.steers]) {
      if (steer.gen === gen) settleSteer(tab, id, 'returned')
    }
  }

  // ---- event pipeline ----
  // process → [generation gate] → transport-internal (outbox / watchdog) → resume
  // guard → splitter → live broadcast | saved (log + broadcast + state machine).

  /** Broadcast a live-only event: shown, never saved. */
  function broadcastLive(tab: ChatTab, event: AgentEvent): void {
    tab.liveSeq++
    deps.broadcastEvent(tab.tabId, event, tab.log.lastSeq, tab.liveSeq)
  }

  function failEventPipeline(tab: ChatTab, error: unknown): void {
    if (tab.storageFailed) return
    tab.storageFailed = true
    try {
      broadcastLive(tab, {
        kind: 'error',
        message: 'Chat storage is unavailable. Fix storage and restart chat.',
        detail: { code: 'storage-unavailable' }
      })
      transitionState(tab, 'error')
    } catch (reportError) {
      console.error('[chat-transport] reporting event failure:', reportError)
    }
    kill(tab.tabId)
    console.error('[chat-transport] event pipeline unavailable:', error)
  }

  const publicationTail = new WeakMap<ChatTab, Promise<void>>()
  const publicationBusy = new WeakSet<ChatTab>()
  /** A turn-status change held while publication was busy (`publishStatus`). */
  const statusDeferred = new WeakSet<ChatTab>()
  /**
   * The lifecycle shadow compares itself with production state; while a publication
   * is in flight that state is mid-commit. Its signals wait, in order, until the
   * publication settles (main's synchronous pipeline gave it the same consistency).
   */
  const shadowBacklog = new WeakMap<ChatTab, Array<(shadow: ChatLifecycleShadow) => void>>()
  function observeLifecycle(tab: ChatTab, observe: (shadow: ChatLifecycleShadow) => void): void {
    if (!tab.shadow) return
    if (!publicationBusy.has(tab)) {
      observe(tab.shadow)
      // The model is the session's status: what it now says is published.
      publishState(tab)
      return
    }
    const backlog = shadowBacklog.get(tab)
    if (backlog) backlog.push(observe)
    else shadowBacklog.set(tab, [observe])
  }
  function flushLifecycle(tab: ChatTab): void {
    const backlog = shadowBacklog.get(tab)
    if (!backlog) return
    shadowBacklog.delete(tab)
    for (const observe of backlog) if (tab.shadow) observe(tab.shadow)
  }
  /**
   * The host ends the tab's process (kill, failed start, shutdown): the runtime
   * reads `dead` at once, so the lifecycle model hears it at once too — ahead of
   * output still being published, which can no longer move either of them.
   */
  function processEnded(tab: ChatTab): void {
    tab.shadow?.feed(tab.gen, { type: 'process-ended' })
  }
  function shadowFeed(tab: ChatTab, generation: number, signal: ChatLifecycleSignal): void {
    observeLifecycle(tab, (shadow) => shadow.feed(generation, signal))
  }
  function shadowEvent(tab: ChatTab, generation: number, event: AgentEvent): void {
    observeLifecycle(tab, (shadow) => shadow.event(generation, event))
  }
  /** One accepted producer order for saved events, live fragments and their effects. */
  function enqueueEvent(tab: ChatTab, work: () => Promise<void>): Promise<void> {
    if (tab.closed) return Promise.resolve()
    if (tab.storageFailed) return publicationTail.get(tab) ?? tab.log.flush()
    const result = (publicationTail.get(tab) ?? Promise.resolve()).then(work)
    publicationTail.set(tab, result)
    publicationBusy.add(tab)
    tab.proc?.holdOutputUntil(result)
    const settled = () => {
      if (publicationTail.get(tab) !== result) return
      publicationBusy.delete(tab)
      flushLifecycle(tab)
      statusDeferred.delete(tab)
      publishState(tab)
      kickQueueDrainer(tab)
    }
    void result.then(settled, (error) => {
      failEventPipeline(tab, error)
      settled()
    })
    return result
  }
  async function flushEvents(tab: ChatTab): Promise<void> {
    for (;;) {
      const prefix = publicationTail.get(tab)
      await tab.proc?.flushOutput()
      await prefix
      await tab.log.flush()
      // An accepted action may produce a notice/delivery event. Drain those too.
      if (prefix === publicationTail.get(tab)) return
    }
  }

  /** An event the transport itself produces (user message, marker, notice, error…). */
  function routeHostEvent(tab: ChatTab, event: AgentEvent): Promise<void> {
    const gen = tab.gen
    return enqueueEvent(tab, async () => {
      // Observed in publication order, with process events (`handleProcessEventNow`).
      shadowEvent(tab, gen, event)
      const split = tab.splitter.route(event)
      for (const live of split.live) broadcastLive(tab, live)
      for (const saved of split.saved) await commitEventNow(tab, saved)
    })
  }

  /** `current`: false for a stale turn's background event — it cannot open a turn. */
  async function commitEventNow(
    tab: ChatTab,
    raw: AgentEvent,
    current = true,
    interruptsAtReceipt?: number
  ): Promise<void> {
    const process = tab.proc
    const entry = await tab.log.append(raw)
    // As saved (binary payloads out-of-line): what memory, clients and replays all see.
    const { seq, at, event } = entry
    // Folded into the projection before any client can ask for rows after it.
    void tab.projection.then((p) => p?.apply(entry))
    tab.lastOutputTime = Date.now()
    if (current) observeAgentTurn(tab, process, event, interruptsAtReceipt)
    // Before the state machine below: a turn's end with a background sub-agent
    // still running is ONE move, running → background, never through idle.
    tab.work.apply(event, at)
    deps.broadcastEvent(tab.tabId, event, seq, undefined, at)
    try {
      deps.persistEvent(tab.tabId, seq, event)
    } catch (err) {
      console.error('[chat-transport] persistEvent failed:', err)
    }

    // Feed chat activity into the shared terminal-state channel so tab indicators,
    // kanban cards, and task automations react to chat sessions the same way as PTY.
    // Semantics:
    //   running — mid-turn (processing user msg or tool call)
    //   idle    — turn finished, waiting on user
    //   error   — result came back with isError
    //   dead    — process exited
    if (event.kind === 'permission-request') {
      // Turn parks on user input (a permission card, AskUserQuestion, plan
      // approval) — flip to idle so tab indicators, kanban cards, and automations
      // see the same "waiting on user" state PTY adapters signal via completion
      // stamp / approval modal. The pending set gates the queue drainer so a
      // queued user-message doesn't interleave with the SDK's pending tool_result.
      if (tab.terminalState === 'running') tab.promptParkedTurn = true
      tab.pendingPrompts.add(event.requestId)
      tab.promptDetails.set(event.requestId, pendingPromptOf(event, at ?? Date.now()))
      transitionState(tab, 'idle')
    } else {
      // Only a prompt's own answer (`permission-resolved`) or withdrawal
      // (`permission-cancelled`) takes it out of the set; the turn's end clears
      // it. Progress events don't: with parallel prompts, a tool that ran after
      // the first answer must not reopen the gate while the second still waits.
      if (event.kind === 'permission-resolved' || event.kind === 'permission-cancelled') {
        tab.pendingPrompts.delete(event.requestId)
        if (tab.pendingPrompts.size === 0) kickQueueDrainer(tab)
      } else if (
        event.kind === 'result' ||
        event.kind === 'interrupted' ||
        event.kind === 'process-exit'
      ) {
        tab.pendingPrompts.clear()
      }
      // An answer resumes the parked turn once nothing else waits: back to
      // running, so the tab stops reading "needs you" while the approved tool
      // runs. The TUI's plain "No" (deny + interrupt) ends the turn instead — its
      // `result` settles the state. A background helper's prompt answered between
      // turns parked nothing: the tab stays idle (its helper reads `background`).
      // A withdrawn prompt does not end the turn it parked: the CLI goes on
      // (or ends it) — the turn stays open until its end (`result` …).
      // The TUI's "No" ends the turn at its `interrupted` marker (emitted right
      // after the answer), not at the answer itself.
      const parkedTurn = tab.promptParkedTurn
      const deniedWithInterrupt =
        event.kind === 'permission-resolved' &&
        event.decision.behavior === 'deny' &&
        Boolean(event.decision.interrupt)
      if (
        (event.kind === 'permission-resolved' &&
          tab.pendingPrompts.size === 0 &&
          !deniedWithInterrupt) ||
        event.kind === 'result' ||
        event.kind === 'interrupted' ||
        event.kind === 'process-exit'
      )
        tab.promptParkedTurn = false
      if (
        event.kind === 'permission-resolved' &&
        parkedTurn &&
        tab.pendingPrompts.size === 0 &&
        !deniedWithInterrupt
      ) {
        transitionState(tab, 'running')
        // Watched again from here (the open tool's own bound applies).
        tab.watchdogLastProgress = Date.now()
        armWatchdog(tab)
      }
      // `turn-init` is session metadata (id/model/cwd/tools), NOT a turn-open
      // signal. Claude's SDK emits it mid-first-turn so it *looks* turn-aligned,
      // but Codex's driver emits a synthetic one at handshake — before any turn.
      // Treating it as turn-open left Codex sessions stuck `running` post-spawn/
      // -resume. A turn opens when the outbox WRITES a user message
      // (`markTurnStarted`) — not when one is accepted, which may be before the
      // process even runs; main-thread `tool-call` stays as a mid-turn safety
      // net. Child activity cannot reopen the parent, and parallel tool activity
      // cannot unpark a turn while another prompt still needs the user.
      if (
        event.kind === 'tool-call' &&
        event.parentToolUseId == null &&
        tab.pendingPrompts.size === 0
      ) {
        transitionState(tab, 'running')
      } else if (event.kind === 'result') {
        if (process) tab.outbox.onResult(process.gen)
        // A completed turn: the agent is responsive, its watchdog restarts start over.
        tab.watchdogRestarts = 0
        // A turn the user stopped ends with the CLI's aborted result: an end, not
        // a failure (the same for the TUI's plain "No", deny + interrupt).
        const stopped = tab.turnInterrupted || isAbortedResult(event)
        transitionState(tab, event.isError && !stopped ? 'error' : 'idle')
      } else if (event.kind === 'process-exit') {
        transitionState(tab, 'dead')
      }
    }
    // Background work or the pending prompts changed without a turn move.
    publishState(tab)

    // Liveness watchdog: while `running`, (re)arm on every forward-progress event.
    if (
      tab.terminalState === 'running' &&
      (event.kind === 'tool-call' || isProgressEventKind(event.kind))
    ) {
      tab.watchdogLastProgress = Date.now()
      armWatchdog(tab)
    }

    if (event.kind === 'turn-init') {
      if (event.cliVersion) tab.cliVersion = event.cliVersion
      checkCliVersion(tab, event.cliVersion)
    }

    // Surface discovered session id for persistence (resume-on-reopen).
    // Provenance gate: the persisted id is only honored on next read when it
    // matches what slay actually spawned. A foreign id (e.g. user manually typed
    // `claude --resume X` in the PTY) is recorded as `foreign-observed` — audit
    // trail only, never the resume target. See conversation-id-robustness plan.
    const extracted = process?.driver.extractSessionId(event) ?? null
    // A CLI that mints the id (Codex): the first one a fresh or forked spawn
    // reports IS the conversation slay started — there was nothing to match.
    if (
      extracted &&
      tab.backend.mintsConversationId &&
      !tab.usedResume &&
      !tab.sessionConfirmed &&
      extracted !== tab.sessionId
    ) {
      tab.sessionId = extracted
    }
    const forked = Boolean(process?.fork) && extracted === tab.sessionId
    if (extracted && extracted === tab.sessionId) {
      tab.sessionConfirmed = true
      tab.pendingFork = null
    }
    if (extracted && tab.onPersistSessionId) {
      const origin =
        extracted === tab.sessionId
          ? forked
            ? 'slay-spawned-fork'
            : tab.usedResume
              ? 'slay-spawned-resume'
              : 'slay-spawned-fresh'
          : 'foreign-observed'
      // A thread the CLI minted is not kept until it runs a turn: saved then,
      // or a later start would resume nothing (`markSessionUsed`).
      if (origin === 'slay-spawned-fresh' && tab.backend.mintsConversationId && !tab.sessionUsed)
        tab.pendingPersist = { conversationId: extracted, origin }
      else tab.onPersistSessionId({ conversationId: extracted, origin })
    }
  }

  /** The tab's conversation runs a turn: from now on it is kept, and resumed. */
  function markSessionUsed(tab: ChatTab): void {
    if (tab.sessionUsed) return
    tab.sessionUsed = true
    const pending = tab.pendingPersist
    tab.pendingPersist = null
    if (pending && pending.conversationId === tab.sessionId) tab.onPersistSessionId?.(pending)
  }

  /**
   * The tab's conversation can be resumed: a process confirmed it and — a CLI
   * that mints the id (Codex) keeps a thread only once it ran a turn — it ran one.
   */
  function sessionResumable(tab: ChatTab): boolean {
    return tab.sessionConfirmed && (tab.sessionUsed || !tab.backend.mintsConversationId)
  }

  /** Say so (once per tab) when the agent's CLI is older than the newest tested one. */
  function checkCliVersion(tab: ChatTab, version: string | undefined): void {
    const minimum = tab.backend.minTestedCliVersion
    if (!minimum || !version || tab.versionNoticed) return
    if (!isCliVersionBelow(version, minimum)) return
    tab.versionNoticed = true
    routeHostEvent(tab, {
      kind: 'notice',
      id: randomUUID(),
      level: 'warning',
      code: 'cli-version-untested',
      text: `Untested ${tab.backend.displayName} version ${version}: chat is tested with ${minimum} and newer. Some things may not work; update with \`${tab.backend.updateCommand}\`.`,
      detail: { version, minimum }
    })
  }

  /**
   * The CLI refused a version-gated spawn option (its version was not the one the
   * tab expected — e.g. another computer's older CLI): spawn this tab without
   * them from now on, and say so once.
   */
  function noteRefusedOption(tab: ChatTab, stderr: string): void {
    if (tab.optionalFlagsRefused) return
    const flag = tab.backend.refusedOptionalFlag?.(stderr)
    if (!flag) return
    tab.optionalFlagsRefused = true
    routeHostEvent(tab, {
      kind: 'notice',
      id: randomUUID(),
      level: 'warning',
      code: 'cli-option-refused',
      text: `This ${tab.backend.displayName} does not support \`${flag}\`; chat starts it without that option from now on. Retry to start it again, or update with \`${tab.backend.updateCommand}\`.`,
      detail: { flag }
    })
  }

  /** An event from a process — already through the generation gate. */
  function handleProcessEvent(tab: ChatTab, proc: ChatProcess, event: AgentEvent): void {
    if (tab.closed || tab.storageFailed || tab.proc !== proc) return
    if (event.kind === 'heartbeat') {
      noteAlive(tab)
      return
    }
    // Liveness does not wait for storage; an attributed stale turn's event is not
    // the current turn's progress (checked again, in order, when it is published).
    if (isProgressEventKind(event.kind) && !staleExecution(proc, event.execution)) noteProgress(tab)
    // Decided interrupts when this event arrived: a turn it opens keeps a later Stop.
    const interrupts = proc.interruptsAtReceipt
    void enqueueEvent(tab, () => handleProcessEventNow(tab, proc, event, interrupts))
  }

  /** An attributed root event of a turn this process ended, or of another turn than expected. */
  function staleExecution(proc: ChatProcess, execution: AgentEvent['execution']): boolean {
    return Boolean(
      execution &&
        (execution.turnId === proc.lastEndedExecution ||
          (proc.execution && execution.turnId !== proc.execution.turnId) ||
          (execution.messageId &&
            proc.expectedMessageId &&
            execution.messageId !== proc.expectedMessageId))
    )
  }

  async function handleProcessEventNow(
    tab: ChatTab,
    proc: ChatProcess,
    event: AgentEvent,
    interruptsAtReceipt?: number
  ): Promise<void> {
    if (proc.resumeFailed || proc.forkFailed) return
    if (tab.closing || proc.retiring) {
      if (proc.resumeFailed || proc.forkFailed) return
      // The old pipe still owns this tail. Save it before the lifecycle boundary;
      // it cannot drive the replacement's state machine or outbox.
      if (
        event.kind === 'command-lifecycle' ||
        event.kind === 'user-replay' ||
        event.kind === 'heartbeat'
      )
        return
      const split = tab.splitter.route(event)
      for (const live of split.live) {
        observeAgentTurn(tab, proc, live)
        broadcastLive(tab, live)
      }
      for (const saved of split.saved) await commitHistoryNow(tab, saved)
      return
    }

    const execution = event.execution
    const child = 'parentToolUseId' in event && event.parentToolUseId != null
    const background =
      child ||
      event.kind === 'sub-agent' ||
      event.kind === 'command-task' ||
      event.kind === 'command-task-output' ||
      event.kind === 'tool-result'
    if (event.kind === 'turn-started') {
      if (proc.lastEndedExecution === event.execution.turnId) return
      if (
        proc.expectedMessageId &&
        event.execution.messageId &&
        proc.expectedMessageId !== event.execution.messageId
      )
        return
      if (proc.execution && proc.execution.turnId !== event.execution.turnId) return
      proc.execution = { ...event.execution }
      shadowEvent(tab, proc.gen, event)
      // The CLI started a written message after the turn running when it was
      // written ended: the message's turn runs from here.
      if (
        event.execution.messageId &&
        // A steered message's pickup decides that itself (`pickUpSteer`).
        !tab.steers.has(event.execution.messageId) &&
        tab.terminalState !== 'running' &&
        tab.pendingPrompts.size === 0
      ) {
        transitionState(tab, 'running')
        tab.watchdogLastProgress = Date.now()
        armWatchdog(tab)
      }
      return
    }
    // Attributed old root events cannot touch the stream, outbox, prompts,
    // watchdog or state machine. Background work retains its original owner.
    const stale = staleExecution(proc, execution)
    if (stale && !background) {
      // A Claude helper may supply only agent_id, so its prompt carries the
      // main turn's execution even when the helper outlives it. The driver
      // matched this reply to a pending request. Close its card in history
      // without changing the new turn's queue, watchdog or waiting state.
      if (event.kind === 'permission-resolved' || event.kind === 'permission-cancelled')
        await commitHistoryNow(tab, event)
      return
    }
    if (child && (event.kind === 'result' || event.kind === 'interrupted')) return
    const currentProgress = !stale

    // Transport-internal: they move the outbox / watchdog, never the timeline.
    switch (event.kind) {
      case 'command-lifecycle':
        if (tab.steers.has(event.commandUuid)) {
          // `started` (or `completed` of one it had already): picked up; `cancelled`: dropped.
          if (event.state === 'cancelled') settleSteer(tab, event.commandUuid, 'returned')
          else if (event.state !== 'queued') await pickUpSteer(tab, proc, event.commandUuid)
        }
        tab.outbox.onLifecycle(proc.gen, event.commandUuid, event.state)
        if (proc.lateTurnOf === event.commandUuid) onLateTurnLifecycle(tab, proc, event.state)
        noteAlive(tab)
        return
      case 'user-replay':
        // The agent echoes a message as it takes it: a steered one is picked up.
        if (tab.steers.has(event.uuid)) await pickUpSteer(tab, proc, event.uuid)
        tab.outbox.onReplay(proc.gen, event.uuid)
        return
      case 'heartbeat':
        noteAlive(tab)
        return
    }

    // Fatal driver-start failure (handshake could not complete). Unlike a resume
    // failure — recoverable, respawns fresh — an `initialize` / `thread/start`
    // failure has nowhere to go. Surface the error, then kill the subprocess so
    // the existing exit path drives the session to its terminal `dead` state
    // (Retry overlay). Without this the session lingers half-alive and silently
    // queues any further input.
    if (
      event.kind === 'error' &&
      typeof event.detail === 'object' &&
      event.detail !== null &&
      (event.detail as { fatal?: unknown }).fatal === true
    ) {
      const detail = event.detail as { phase?: unknown; reason?: unknown }
      if (detail.phase === 'fork' && proc.fork && tab.pendingFork) {
        // The CLI could not branch the conversation (Codex `thread/fork`): the
        // tab goes back to the original once this process ended (`onForkFailure`).
        proc.forkFailed = true
      } else if (detail.phase === 'resume') {
        // The resume failed, but not because the conversation is gone: it stays
        // the tab's (no fresh start, nothing cleared) and Retry resumes it.
        proc.resumeSettled = true
        const reason = typeof detail.reason === 'string' ? detail.reason : event.message
        routeHostEvent(tab, {
          kind: 'notice',
          id: randomUUID(),
          level: 'warning',
          code: 'resume-failed-kept',
          text: `${tab.backend.displayName} could not reopen the conversation (${reason}). It is kept: press Retry to try again.`,
          detail: { reason }
        })
      } else {
        routeHostEvent(tab, event)
      }
      if (!proc.ended) {
        proc.kill('SIGTERM')
        // Backstop: if SIGTERM is ignored, the watchdog escalates to SIGKILL
        // and guarantees the session reaches `dead`.
        armWatchdogForKill(tab)
      } else {
        transitionState(tab, 'dead')
      }
      return
    }

    // Resume guard: only the CLI's real "can't resume" signals are withheld.
    let shown: AgentEvent | null = event
    if (
      tab.usedResume &&
      !proc.resumeSettled &&
      tab.respawnOpts.autoRetryOnInvalidResume !== false
    ) {
      const verdict = classifyResumeEvent(event, proc)
      if (verdict.verdict === 'failure') {
        onResumeFailure(tab, proc)
        shown = verdict.event
      } else if (verdict.verdict === 'confirm') {
        proc.resumeSettled = true
      }
    }
    if (proc.resumeFailed) {
      // The failed resume's remaining output is part of the failure.
      if (shown?.kind === 'result' || shown?.kind === 'process-exit') return
    }
    if (!shown) return
    if (shown.kind === 'stderr') noteRefusedOption(tab, shown.text)

    // The user took this turn's message back (Stop before any output): whatever the
    // turn still says is gone from the conversation too (rewound), so it never
    // reaches the timeline. Its end settles the state.
    if (proc.discardTurn && DISCARDED_TURN_KINDS.has(shown.kind)) {
      if (shown.kind === 'result' || shown.kind === 'interrupted') {
        proc.discardTurn = false
        proc.lateTurnOf = null
        // Its identity ends with it, as any turn's does (below): the next turn is
        // not this one's late output.
        if (proc.execution) proc.lastEndedExecution = proc.execution.turnId
        proc.execution = null
        proc.expectedMessageId = null
        proc.openTools.clear()
        tab.outbox.onResult(proc.gen)
        tab.pendingPrompts.clear()
        tab.promptParkedTurn = false
        shadowFeed(tab, proc.gen, { type: 'turn-cancel' })
        transitionState(tab, 'idle')
      } else if (proc.lateTurnOf !== null) {
        interruptLateTurn(tab, proc)
      }
      return
    }

    // Stop cut this turn (`stoppedTurn`): its last fragments are not drawn; its
    // saved events and its end still land.
    if (proc.stoppedTurn) {
      if (shown.kind === 'result') proc.stoppedTurn = false
      else if (isStreamFragment(shown.kind)) {
        // Codex has no consolidated assistant event: these fragments are also
        // the source of its saved blocks. Suppress their live preview only.
        const split = tab.splitter.route(shown)
        for (const saved of split.saved) await commitEventNow(tab, saved)
        return
      }
    }

    shadowEvent(tab, proc.gen, shown)

    if (shown.kind === 'result' || shown.kind === 'interrupted')
      void tab.workspaceTracker?.finish(proc.gen)
    trackTools(proc, shown)
    if (currentProgress && !child && isTurnProgress(shown.kind)) tab.outbox.onProgress(proc.gen)
    // Before the commit's awaits: a queued message the result releases owns the
    // next expectation, and this turn's end must not clear it afterwards.
    if (shown.kind === 'result' && execution) {
      proc.lastEndedExecution = execution.turnId
      proc.execution = null
      // A turn the CLI started by itself (proven by its lifecycle records) ended
      // ahead of the written message: that message is still the one expected.
      if (execution.messageId || execution.source !== 'lifecycle') proc.expectedMessageId = null
    }

    const split = tab.splitter.route(shown)
    for (const live of split.live) {
      if (currentProgress) observeAgentTurn(tab, proc, live, interruptsAtReceipt)
      broadcastLive(tab, live)
    }
    for (const saved of split.saved)
      await commitEventNow(tab, saved, currentProgress, interruptsAtReceipt)
  }

  /** What a popped turn may still say: its output and its end. */
  /**
   * The CLI reports the message Stop took back before its turn started
   * (`proc.lateTurnOf`): still queued → withdraw it; started → interrupt it;
   * cancelled → it never ran, nothing of its turn will come.
   */
  function onLateTurnLifecycle(
    tab: ChatTab,
    proc: ChatProcess,
    state: 'queued' | 'started' | 'completed' | 'cancelled'
  ): void {
    const id = proc.lateTurnOf
    if (id === null) return
    if (state === 'queued') {
      void withdrawQueued(tab, proc, id).then((withdrawn) => {
        if (withdrawn && proc.lateTurnOf === id) settleLateTurn(tab, proc)
      })
    } else if (state === 'started') {
      interruptLateTurn(tab, proc)
    } else if (state === 'cancelled') {
      settleLateTurn(tab, proc)
    } else {
      proc.lateTurnOf = null
    }
  }

  /** Interrupt the turn of a message Stop took back (once). */
  function interruptLateTurn(tab: ChatTab, proc: ChatProcess): void {
    proc.lateTurnOf = null
    if (!proc.driver.applyControl) return
    proc.driver
      .applyControl({ subtype: 'interrupt' }, STOP_FOLLOW_UP_TIMEOUT_MS)
      .catch((err: unknown) => {
        diagnostic(tab, 'warn', 'chat.late_turn_interrupt_failed', 'late turn not interrupted', {
          error: toErrorMessage(err)
        })
      })
  }

  /** The taken-back message never ran: no turn to drop, the tab is idle again. */
  function settleLateTurn(tab: ChatTab, proc: ChatProcess): void {
    proc.lateTurnOf = null
    proc.discardTurn = false
    if (!tab.closed && tab.proc === proc && tab.outbox.inFlight() === 0) {
      shadowFeed(tab, proc.gen, { type: 'turn-cancel' })
      transitionState(tab, 'idle')
    }
  }

  const DISCARDED_TURN_KINDS: ReadonlySet<AgentEvent['kind']> = new Set<AgentEvent['kind']>([
    'assistant-text',
    'assistant-thinking',
    'tool-call',
    'tool-result',
    'sub-agent',
    'agent-plan',
    'command-output',
    'permission-request',
    'stream-message-start',
    'stream-block-start',
    'stream-block-delta',
    'stream-block-stop',
    'stream-message-stop',
    'result',
    'interrupted'
  ])

  /** Open/close tool calls (the watchdog bounds a silent turn by them). */
  function trackTools(proc: ChatProcess, event: AgentEvent): void {
    if (event.kind === 'tool-call') {
      proc.openTools.set(event.id, {
        startedAt: Date.now(),
        boundMs: toolBoundMs(event.name, event.input, process.env)
      })
    } else if (event.kind === 'tool-result') {
      proc.openTools.delete(event.toolUseId)
    } else if (event.kind === 'result' || event.kind === 'interrupted') {
      proc.openTools.clear()
    }
  }

  /** Assistant progress: the turn produced something (Stop no longer pops its message). */
  function noteProgress(tab: ChatTab): void {
    tab.turnProgress = true
    noteAlive(tab)
  }

  /** Proof of life for the watchdog only (heartbeats, delivery acks). */
  function noteAlive(tab: ChatTab): void {
    if (tab.terminalState === 'running') {
      tab.watchdogLastProgress = Date.now()
      if (tab.watchdogKillStage === 'none') armWatchdog(tab)
    }
  }

  /** Events that prove a written user message reached a turn (old-CLI delivery fallback). */
  function isTurnProgress(kind: AgentEvent['kind']): boolean {
    return (
      kind === 'turn-init' ||
      kind === 'assistant-text' ||
      kind === 'assistant-thinking' ||
      kind === 'tool-call' ||
      isStreamFragment(kind)
    )
  }

  /**
   * The agent started a turn by itself — Claude Code answers a finished
   * background task (`task_notification`) with a new turn no user message opened:
   * its first main-thread output while the tab is between turns. `turn-init` alone
   * is not one (Codex sends it at handshake), nor output while a prompt waits (that
   * turn is parked, not over), nor a background sub-agent's output.
   */
  function opensAgentTurn(tab: ChatTab, event: AgentEvent): boolean {
    if (tab.terminalState !== 'idle' && tab.terminalState !== 'error') return false
    if (tab.pendingPrompts.size > 0) return false
    if (event.kind === 'turn-init' || !isTurnProgress(event.kind)) return false
    return !('parentToolUseId' in event) || event.parentToolUseId == null
  }

  function observeAgentTurn(
    tab: ChatTab,
    proc: ChatProcess | null,
    event: AgentEvent,
    interruptsAtReceipt?: number
  ): void {
    if (!proc || proc.retiring || !opensAgentTurn(tab, event)) return
    tab.workspaceTracker?.observeAgentTurn({
      tabId: tab.tabId,
      gen: proc.gen,
      rootPath: tab.cwd,
      computerId: tab.respawnOpts.computerId ?? null,
      projectId: tab.respawnOpts.projectId
    })
    markAgentTurnStarted(tab, interruptsAtReceipt)
  }

  /**
   * A turn the agent opened (`opensAgentTurn`): running until its result. Its stop
   * flags reset unless an interrupt was decided after its first output arrived
   * (`interruptsAtReceipt`): that Stop targeted this turn.
   */
  function markAgentTurnStarted(tab: ChatTab, interruptsAtReceipt?: number): void {
    if (!stoppedSince(tab, interruptsAtReceipt)) {
      tab.turnInterrupted = false
      if (tab.proc) {
        tab.proc.stoppedTurn = false
        tab.proc.stoppingTurn = false
      }
    }
    transitionState(tab, 'running')
    tab.watchdogLastProgress = Date.now()
    armWatchdog(tab)
  }

  /**
   * A write's turn starts after everything the agent said before it: output the
   * process still holds, then publications already queued. A previous turn's
   * late end therefore settles that turn, never the new one.
   *
   * Intended consequence: while that earlier tail is still being published (slow
   * storage), the tab keeps reading idle — `running`, the user-input mark and the
   * watchdog wait — although the agent already has the message. Bounded by that
   * publication; no double send (`isReadyForQueuedMessage` counts the in-flight
   * write). An interrupt issued after the write keeps its stop flags (`interruptSeq`).
   */
  function markTurnStartedInOrder(tab: ChatTab, messageId: string): void {
    const proc = tab.proc,
      interrupts = proc?.interruptSeq ?? 0
    afterEarlierOutput(tab, proc, () => markTurnStarted(tab, messageId, interrupts))
  }

  /** An interrupt was decided for the tab's process since it had `interrupts` decided. */
  function stoppedSince(tab: ChatTab, interrupts: number | undefined): boolean {
    return interrupts !== undefined && !!tab.proc && tab.proc.interruptSeq !== interrupts
  }

  /** A decided interrupt went to `proc`'s turn: it is being stopped (see `interruptSeq`). */
  function noteStopping(proc: ChatProcess): void {
    proc.stoppingTurn = true
    proc.interruptSeq++
  }

  /**
   * Run `fn` after everything `proc` said before now: output it still holds, then
   * publications already queued (at once when nothing waits). Skipped when the
   * tab closed or moved on to another process meanwhile.
   */
  function afterEarlierOutput(tab: ChatTab, proc: ChatProcess | null, fn: () => void): void {
    const run = () => {
      if (tab.closed || tab.proc !== proc) return
      if (!publicationBusy.has(tab)) {
        fn()
        return
      }
      void enqueueEvent(tab, async () => {
        if (!tab.closed && tab.proc === proc) fn()
      })
    }
    if (proc) proc.afterAcceptedOutput(run)
    else run()
  }

  /**
   * A user message's turn starts. `interruptsAtWrite`: the process's interrupt count
   * when the message was written; a Stop issued since then targeted this turn, and
   * its stop flags stay.
   */
  function markTurnStarted(tab: ChatTab, messageId: string, interruptsAtWrite?: number): void {
    markSessionUsed(tab)
    // A turn the CLI itself bounds (`command_lifecycle`) keeps running: a message
    // written meanwhile is queued by the CLI and starts at its own `started`
    // (`turn-started`), so the running turn's output stays its own.
    if (tab.proc && tab.proc.execution?.source !== 'lifecycle') {
      tab.proc.expectedMessageId = messageId
      tab.proc.execution = null
    }
    shadowFeed(tab, tab.gen, { type: 'turn-start', turnId: messageId, origin: 'user' })
    tab.turnProgress = false
    if (!stoppedSince(tab, interruptsAtWrite)) {
      tab.turnInterrupted = false
      if (tab.proc) {
        tab.proc.stoppedTurn = false
        tab.proc.stoppingTurn = false
      }
    }
    deps.userInputTracker.mark(stateKey(tab))
    // A prompt still waits on the user: the tab keeps reading "needs you" (the
    // agent takes the message after it); answering it resumes the turn.
    if (tab.pendingPrompts.size > 0) {
      tab.promptParkedTurn = true
      return
    }
    transitionState(tab, 'running')
    tab.watchdogLastProgress = Date.now()
    armWatchdog(tab)
  }

  function onResumeFailure(tab: ChatTab, proc: ChatProcess): void {
    if (proc.resumeFailed) return
    proc.resumeFailed = true
    proc.resumeSettled = true
    if (tab.onInvalidResume) {
      tab.onInvalidResume()
      tab.onInvalidResume = undefined
    }
    if (tab.retryScheduled) return
    tab.retryScheduled = true
    routeHostEvent(tab, {
      kind: 'notice',
      id: randomUUID(),
      level: 'warning',
      code: 'resume-failed-fresh-start',
      text: `The previous conversation could not be resumed, so ${tab.backend.displayName} started a new one. It does not remember the earlier messages.`
    })
    setImmediate(() => {
      void respawnFresh(tab).catch((err) => {
        console.error('[chat-transport] auto-retry after invalid resume failed:', err)
      })
    })
  }

  /** Start over without `--resume`, on the same tab (history, outbox kept). */
  async function respawnFresh(tab: ChatTab): Promise<void> {
    if (tab.closed) return
    await respawnTab(
      tab,
      {
        ...tab.respawnOpts,
        conversationId: null,
        // Don't loop: a second failure is shown, not retried.
        autoRetryOnInvalidResume: false
      },
      { fresh: true }
    )
  }

  function handleProcessExit(
    tab: ChatTab,
    proc: ChatProcess,
    code: number | null,
    signal: string | null,
    unconfirmed = false
  ): void {
    void enqueueEvent(tab, async () => handleProcessExitNow(tab, proc, code, signal, unconfirmed))
  }

  function handleProcessExitNow(
    tab: ChatTab,
    proc: ChatProcess,
    code: number | null,
    signal: string | null,
    unconfirmed = false
  ): void {
    const current = !tab.closed && tabs.get(tab.tabId) === tab && tab.proc === proc
    if (current)
      void tab.workspaceTracker?.finish(
        proc.gen,
        unconfirmed || (code === null && signal === null)
          ? 'Agent exit could not be confirmed.'
          : proc.replaced
            ? 'Agent process was replaced.'
            : undefined
      )
    // A fork the CLI refused: it ends on its own, before confirming, with an error
    // (an unknown fork point exits 1 at startup — chat-a check R3b).
    if (
      current &&
      proc.fork &&
      tab.pendingFork &&
      !proc.replaced &&
      !proc.stopRequested &&
      code !== 0
    ) {
      proc.forkFailed = true
    }
    // Undelivered messages of a REPLACED process (or a failed resume / fork) go to
    // the next one; any other end fails them, visibly.
    const resend = proc.replaced || proc.resumeFailed || proc.forkFailed
    // Steered messages it never picked up are the queue's again.
    returnSteers(tab, proc.gen)
    if (!tab.closed && !tab.closing) {
      // A failed resume never had a conversation: even what it confirmed is re-sent.
      tab.outbox.onProcessEnded(proc.gen, {
        resend,
        resendDelivered: proc.resumeFailed || proc.forkFailed
      })
    }
    if (proc.forkFailed && !tab.closing) {
      onForkFailure(tab, proc)
      return
    }
    // If this process was already replaced in the tab (respawn, reset, a failed
    // resume), swallow the exit so the UI doesn't revert to "Session ended".
    if (!current || proc.replaced || proc.resumeFailed) return
    clearWatchdog(tab)
    tab.ended = true
    // The watchdog stopped a stuck agent and decided it restarts (see fireWatchdog).
    const restart = proc.watchdogRestart && !isShuttingDown && !tab.storageFailed
    // Record `stopped` UNLESS we're in app shutdown — in which case the row stays
    // `running` so next boot restores — or it restarts right away (still running).
    // Subprocess crashes / claude-side exits count as stopped because there's
    // nothing to "restore" anymore.
    if (!isShuttingDown && !restart) {
      try {
        agentStateRecorder?.(tab.tabId, 'stopped')
      } catch (err) {
        console.error('[chat-transport] agent state (stopped) write failed:', err)
      }
    }
    routeHostEvent(tab, {
      kind: 'process-exit',
      code,
      signal,
      ...(proc.watchdogKilled ? { reason: 'watchdog' as const } : {})
    })
    deps.broadcastExit(tab.tabId, tab.sessionId, code, signal)
    deps.userInputTracker.clear(stateKey(tab))
    if (restart) {
      tab.watchdogRestarts++
      setImmediate(() => {
        // Not if the tab went away or something else already started it.
        if (tab.closed || tab.storageFailed || tabs.get(tab.tabId) !== tab || tab.proc !== proc)
          return
        // Resumes the conversation (`startProcess`: a confirmed session is resumed).
        void ensureSpawned(tab.tabId).catch((err) => {
          console.error('[chat-transport] restart after a watchdog kill failed:', err)
        })
      })
    }
  }

  /**
   * The CLI refused a fork: the tab goes back to the conversation it forked from
   * (a process resumes it at once, as before the fork), and says so. The fork's
   * marker is answered by `fork-failed`, which unfolds it.
   */
  function onForkFailure(tab: ChatTab, proc: ChatProcess): void {
    if (tab.respawnOpts.isolatedConversation) {
      failStart(
        tab,
        new Error(
          `${tab.backend.displayName} could not create this thread. Retry to fork again; the main conversation was left unchanged.`
        )
      )
      return
    }
    const from = proc.fork!.fromSessionId
    clearWatchdog(tab)
    tab.pendingFork = null
    tab.sessionId = from
    tab.sessionConfirmed = true
    tab.respawnOpts = { ...tab.respawnOpts, conversationId: from }
    routeHostEvent(tab, {
      kind: 'conversation-branch',
      reason: 'fork-failed',
      conversationId: from
    })
    routeHostEvent(tab, {
      kind: 'notice',
      id: randomUUID(),
      level: 'error',
      code: 'fork-failed',
      text: `${tab.backend.displayName} could not fork from that message, so this chat stays in the original conversation.`
    })
    setImmediate(() => {
      if (tab.closed || tab.storageFailed || tab.proc !== proc) return
      void respawnTab(tab, { ...tab.respawnOpts }).catch((err) => {
        console.error('[chat-transport] resume after a refused fork failed:', err)
      })
    })
  }

  /** The agent could not be started: visible error, `dead`, waiting messages failed. */
  function failStart(tab: ChatTab, err: unknown): void {
    if (tab.closed) return
    processEnded(tab)
    const error = err instanceof Error ? err : new Error(String(err))
    const code = isChatSpawnError(error) ? error.code : 'spawn-failed'
    routeHostEvent(tab, {
      kind: 'error',
      message: error.message,
      detail: {
        code,
        ...(isChatSpawnError(error) && error.binary ? { binary: error.binary } : {}),
        ...(isChatSpawnError(error) && error.path ? { path: error.path } : {}),
        ...(tab.respawnOpts.computerId ? { computerId: tab.respawnOpts.computerId } : {})
      }
    })
    tab.ended = true
    transitionState(tab, 'dead')
    if (!isShuttingDown) {
      try {
        agentStateRecorder?.(tab.tabId, 'stopped')
      } catch (err2) {
        console.error('[chat-transport] agent state (stopped) write failed:', err2)
      }
    }
  }

  /** Dedupe for concurrent hydrates of one tab (renderer hydrate racing chat.start). */
  const inFlightHydrates = new Map<string, Promise<ChatSessionInfo>>()

  /**
   * Hydrate a chat session WITHOUT spawning a subprocess. Loads persisted history
   * into the tab's event log, populates resolved chatMode/Model/Effort, and inserts
   * a `not-spawned` skeleton. The actual OS subprocess is started lazily by
   * `ensureSpawned` on the first `chat:send` (or queue drain).
   *
   * Idempotent: if a live session (or any prior skeleton) already exists for the
   * tab, returns its info. Zombie sessions (identity mismatch on tabId) are torn
   * down and replaced. History is read only after a previous instance of the tab
   * finished writing, so a new log can never re-use one of its seqs.
   */
  async function hydrateSession(opts: CreateChatOpts): Promise<ChatSessionInfo> {
    if (isShuttingDown) {
      throw new ChatTransportError('Cannot hydrate chat session while app is shutting down.')
    }
    const pending = inFlightHydrates.get(opts.tabId)
    if (pending) {
      await pending.catch(() => undefined)
      return hydrateSession(opts)
    }
    const existing = tabs.get(opts.tabId)
    if (existing) {
      // Invariant: a tabId must only ever back ONE (taskId, cwd, mode) tuple. If the
      // caller asks to hydrate the same tabId but a different identity, the prior
      // session is a zombie (e.g. tab was closed without chat:remove). Returning
      // it would stream another task's events into the new panel — exactly the symptom
      // of the cross-task chat leak. Tear it down and re-hydrate.
      if (
        existing.taskId === opts.taskId &&
        existing.cwd === opts.cwd &&
        existing.mode === opts.mode
      ) {
        // Reattach: live session or pre-spawn skeleton — both already carry
        // history + resolved chat state, just return current info. Opened in
        // its own folder again: a move that waited is off.
        if (existing.pendingMove) cancelPendingMove(existing)
        return toInfo(existing)
      }
      if (existing.taskId === opts.taskId && existing.mode === opts.mode) {
        // The same chat in another folder: its task's worktree was linked or
        // unlinked. Not a zombie — a move, which replaces the process. Never
        // under work it would kill: that waits (`session-move` pending).
        if (readyToMove(existing)) return moveTab(existing, opts, stoppedByMove(existing))
        deferMove(existing, opts)
        return toInfo(existing)
      }
      console.warn(
        `[chat-transport] zombie session for tabId=${opts.tabId} ` +
          `had (taskId=${existing.taskId}, cwd=${existing.cwd}, mode=${existing.mode}); ` +
          `replacing with (taskId=${opts.taskId}, cwd=${opts.cwd}, mode=${opts.mode})`
      )
      void removeSession(opts.tabId)
    }
    const promise = createTab(opts)
    inFlightHydrates.set(opts.tabId, promise)
    try {
      return await promise
    } finally {
      inFlightHydrates.delete(opts.tabId)
    }
  }

  /**
   * After a restart: a fork the CLI never confirmed (no message was sent in it, so
   * the task still names the original) is still the tab's conversation — the
   * saved `forked` marker says so. The next spawn forks again.
   */
  /** The newest `conversation-branch` of the saved history (`HydrateScan`) re-arms an unconfirmed fork. */
  function rearmPendingFork(tab: ChatTab, newestBranch: AgentEvent | null): void {
    const e = newestBranch
    if (e?.kind !== 'conversation-branch') return
    if (
      e.reason === 'forked' &&
      e.conversationId &&
      e.fromConversationId &&
      e.atMessageUuid &&
      tab.sessionId === e.fromConversationId
    ) {
      tab.pendingFork = { fromSessionId: e.fromConversationId, atMessageUuid: e.atMessageUuid }
      tab.sessionId = e.conversationId
      tab.sessionConfirmed = false
      tab.usedResume = false
      tab.respawnOpts = { ...tab.respawnOpts, conversationId: null }
    }
  }

  async function createTab(opts: CreateChatOpts): Promise<ChatSessionInfo> {
    const hydrateStarted = performance.now()
    const backend = getBackend(opts.mode)
    if (!backend) {
      throw new ChatTransportError(`No agent backend registered for mode "${opts.mode}"`)
    }
    // A previous instance of this tab may still be writing its last events.
    await closing.get(opts.tabId)?.work
    // Durable sequence floor (the log never numbers below it, nor below its newest event).
    const nextSeq = opts.initialNextSeq ?? (await deps.eventStore.nextSeq?.(opts.tabId)) ?? 0

    // Skeleton sessionId placeholder. When the resume id is set in providerCfg we
    // honor it (so `--resume <id>` fires on first spawn); otherwise a fresh id.
    const sessionId = opts.conversationId || randomUUID()

    const tab = {
      sessionId,
      tabId: opts.tabId,
      taskId: opts.taskId,
      mode: opts.mode,
      cwd: opts.cwd,
      backend,
      splitter: new ChatEventSplitter(),
      proc: null,
      gen: 0,
      rawChild: null,
      ended: false,
      startedAt: new Date().toISOString(),
      lastOutputTime: Date.now(),
      terminalState: 'not-spawned',
      reportedState: 'not-spawned',
      work: new ChatBackgroundWork(),
      shadow: null,
      statusEpoch: randomUUID(),
      statusRevision: 0,
      statusKey: '',
      reportedJobs: 0,
      reportedSubagents: 0,
      promptDetails: new Map(),
      reportedWaiting: NOT_WAITING,
      usedResume: Boolean(opts.conversationId),
      retryScheduled: false,
      respawnOpts: opts,
      chatMode: opts.chatMode ?? null,
      chatModel: opts.chatModel ?? null,
      chatEffort: opts.chatEffort ?? null,
      chatCollaboration: opts.chatCollaboration ?? null,
      chatFastMode: opts.chatFastMode ?? false,
      onPersistSessionId: opts.onPersistSessionId,
      onInvalidResume: opts.onInvalidResume,
      watchdogTimer: null,
      watchdogKillStage: 'none',
      watchdogLastProgress: Date.now(),
      watchdogArmedAt: Date.now(),
      watchdogRestarts: 0,
      pendingPrompts: new Set<string>(),
      promptParkedTurn: false,
      steers: new Map(),
      turnInterrupted: false,
      turnProgress: false,
      liveSeq: 0,
      respawning: null,
      versionNoticed: false,
      cliVersion: opts.cliVersion ?? null,
      optionalFlagsRefused: false,
      sessionConfirmed: Boolean(opts.conversationId),
      sessionUsed: Boolean(opts.conversationId || opts.initialFork),
      pendingPersist: null,
      pendingHistoryImport: false,
      pendingFork: opts.initialFork ?? null,
      closed: false,
      closing: false
    } as Omit<ChatTab, 'log' | 'outbox'> as ChatTab
    const logOptions: ConstructorParameters<typeof ChatEventLog>[3] = {
      onClash: (seq, event) =>
        diagnostic(
          tab,
          'error',
          'chat.event_seq_clash',
          `seq ${seq} already saved; kept the existing row`,
          {
            seq,
            kind: event.kind
          }
        ),
      onWriteError: (seq, err) => {
        console.error(`[chat-transport] saving event ${seq} of ${opts.tabId} failed:`, err)
        failEventPipeline(tab, err)
      }
    }
    // A checkpoint can open with no event bodies. History actions load the
    // bounded recent window when they need it.
    tab.log = opts.initialBuffer
      ? new ChatEventLog(
          opts.tabId,
          deps.eventStore,
          { events: opts.initialBuffer, nextSeq },
          logOptions
        )
      : await ChatEventLog.open(opts.tabId, deps.eventStore, nextSeq, {
          ...logOptions,
          deferSeed: true
        })
    // Resume the restart bookkeeping and projection from the same checkpoint.
    // Each uncached saved event feeds both in a single pass.
    const history = historySource(tab.log, opts.initialBuffer)
    const scanStarted = performance.now()
    const begun = await beginProjection(opts.tabId, opts.mode, history.lastSeq)
    const scan = new HydrateScan(begun?.hydrate)
    let projection = begun?.projection ?? null
    const projectionMs = performance.now() - scanStarted
    let scannedEvents = 0
    for await (const page of history.pages(begun?.hydrate ? begun.from : -1)) {
      scannedEvents += page.length
      for (const entry of page) scan.add(entry.event)
      if (projection) projection = await feedProjection(opts.tabId, projection, page)
    }
    if (projection) projection = await finishProjection(opts.tabId, projection)
    const scanMs = performance.now() - scanStarted
    rearmPendingFork(tab, scan.newestBranch)
    if (deps.workspaceCapture && deps.workspaceStore) {
      tab.workspaceTracker = new ChatWorkspaceTracker({
        backend: deps.workspaceCapture,
        store: deps.workspaceStore,
        emit: (event) => {
          if (!tab.closed && tabs.get(tab.tabId) === tab) routeHostEvent(tab, event)
        }
      })
    }
    tab.outbox = createOutbox(tab)
    tab.shadow = new ChatLifecycleShadow(opts.tabId, {
      autonomous: chatCapabilitiesForMode(opts.mode).agentStartedTurns,
      ...(lifecycleReducerForTests ? { reduce: lifecycleReducerForTests } : {}),
      observe: () => {
        const work = tab.work.counts()
        return {
          generation: tab.gen,
          conversationId: tab.sessionConfirmed ? tab.sessionId : null,
          state: tab.terminalState,
          reportedState: runtimeReportedState(tab),
          turnOpen: runtimeTurnOpen(tab),
          mainTurnOpen: runtimeMainTurnOpen(tab),
          pendingRequestIds: [...tab.pendingPrompts],
          outboxInFlight: tab.outbox.inFlight(),
          backgroundHelpers: work.subAgents,
          backgroundJobs: work.jobs,
          readyForMessage: runtimeReadyForMessage(tab),
          seq: tab.log.lastSeq,
          live: tab.liveSeq
        }
      },
      report: (record) =>
        diagnostic(
          tab,
          'warn',
          `chat.lifecycle_shadow_${record.kind}`,
          record.kind === 'mismatch'
            ? 'candidate lifecycle differs from current runtime'
            : 'candidate lifecycle observer disabled',
          { ...record }
        )
    })
    tab.projection = Promise.resolve(projection)
    tabs.set(opts.tabId, tab)

    // Messages the previous run never got confirmed are failed (Retry), not lost.
    tab.outbox.restore(scan.outbox)

    // Restored history with an unfinished turn → emit synthetic `interrupted` so
    // the renderer reducer rebalances userMessagesSent/resultCount. Otherwise the
    // tab badge and the chat panel's inFlight (true, counting stale persisted
    // user-messages without matching results) drift apart. Emitted at HYDRATE
    // time (was: at spawn time) so the marker shows even before the user
    // triggers a spawn — critical for lazy mode where a buffer with an
    // unfinished turn may sit unspawned indefinitely.
    if (scan.unfinishedTurn) await routeHostEvent(tab, { kind: 'interrupted' })
    // A move the previous instance left waiting is over: this one has none (the
    // panel opening it in a folder decides again).
    if (scan.waitingMove)
      await routeHostEvent(tab, { kind: 'session-move', phase: 'cancelled', ...scan.waitingMove })
    for (const event of (await deps.workspaceStore?.recover?.(tab.tabId)) ?? [])
      await routeHostEvent(tab, event)
    // Every tab instance states its status from the start (a new `epoch`): a
    // viewer attaching now never falls back to guessing from its transcript.
    publishStatus(tab)

    diagnostic(tab, 'info', 'chat.open_hydrate', 'chat hydrate timing', {
      totalMs: Math.round(performance.now() - hydrateStarted),
      scanMs: Math.round(scanMs),
      projectionBeginMs: Math.round(projectionMs),
      scannedEvents,
      restored: begun?.checkpointMiss === null,
      fedEvents: begun ? Math.max(0, history.lastSeq - begun.from) : 0,
      projectionUsable: projection?.usable === true,
      ...(begun?.checkpointMiss && history.lastSeq >= 0 ? { checkpoint: begun.checkpointMiss } : {})
    })
    return toInfo(tab)
  }

  function createOutbox(tab: ChatTab): ChatOutbox {
    const current = (): ChatProcess | null =>
      !permissionChanges.has(tab.tabId) && tab.proc && !tab.proc.ended && !tab.proc.replaced
        ? tab.proc
        : null
    return new ChatOutbox({
      current,
      onCancelled: (id) => tab.workspaceTracker?.cancel(id),
      beforeWriting: async (proc, id) => {
        await pendingProcessControls.get(tab)
        await tab.workspaceTracker?.beforeSend(
          {
            tabId: tab.tabId,
            gen: proc.gen,
            rootPath: tab.cwd,
            computerId: tab.respawnOpts.computerId ?? null,
            projectId: tab.respawnOpts.projectId
          },
          id
        )
        // A control can arrive while the workspace baseline is still pending.
        // Its durable stop decides cancellation before this queued write runs.
        await pendingProcessControls.get(tab)
      },
      ensureReady: async () => {
        await permissionChanges.get(tab.tabId)
        if (tab.closed) throw new ChatTransportError('This chat tab was closed.')
        await ensureSpawned(tab.tabId, { prioritize: true })
        const proc = current()
        if (!proc || !proc.ready)
          throw new ChatTransportError(`${tab.backend.displayName} is not running.`)
        return proc
      },
      // The model's count of messages on their way: every change, also a message
      // just taken (queued until its write) — the queue's readiness reads it.
      onInFlightChange: (inFlight) => {
        shadowFeed(tab, tab.gen, { type: 'outbox', inFlight })
        publishStatus(tab)
      },
      onChange: ({ id, state, error }) => {
        publishStatus(tab)
        const event: AgentEvent = {
          kind: 'user-message-delivery',
          id,
          state,
          ...(error ? { error } : {})
        }
        // `sending` is transient: shown, never saved.
        if (state === 'sending') broadcastLive(tab, event)
        else routeHostEvent(tab, event)
        if (state === 'answered' || state === 'failed' || state === 'cancelled') {
          kickQueueDrainer(tab)
        }
      },
      onWriting: (id) => markTurnStartedInOrder(tab, id),
      afterEarlierOutput: (p, fn) => afterEarlierOutput(tab, p as ChatProcess, fn),
      onAlreadyInConversation: (id) => onAlreadyInConversation(tab, id),
      ...(deps.outboxRetry
        ? { retryWindowMs: deps.outboxRetry.windowMs, retryBaseMs: deps.outboxRetry.baseMs }
        : {}),
      onLifecycleMissing: (gen) =>
        diagnostic(
          tab,
          'info',
          'chat.lifecycle_missing',
          'the CLI sent no command_lifecycle; delivery inferred from turn progress',
          { gen }
        )
    })
  }

  /**
   * Dedupe map for concurrent `ensureSpawned` callers (e.g. simultaneous
   * `chat:send` + queue drainer racing on the same tab). Keyed by tabId; the
   * stored promise resolves when the spawn is READY (or rejects on error). All
   * concurrent callers await the same promise, preventing double-spawn.
   */
  const inFlightSpawns = new Map<string, Promise<ChatSessionInfo>>()

  /**
   * Idempotent spawn primitive. Resolves once the tab's process is READY — the OS
   * confirmed it runs AND its protocol driver started — so a message written right
   * after can never meet a driver without its IO (it was dropped: P0 N1). Starts a
   * process when the tab has none (or its last one ended).
   *
   * Throws if the tab has no hydrated session (caller must hydrate first), or if
   * the agent could not be started (the error is also shown in the chat).
   *
   * `prioritize`: someone is waiting on it now (a user start). A start already
   * queued for an agent-start slot on its computer — e.g. the hub's boot restore —
   * is moved to the front instead of waiting its FIFO turn.
   */
  async function ensureSpawned(
    tabId: string,
    opts: { prioritize?: boolean } = {}
  ): Promise<ChatSessionInfo> {
    if (isShuttingDown) {
      throw new ChatTransportError('Cannot spawn chat session while app is shutting down.')
    }
    const tab = tabs.get(tabId)
    if (!tab) {
      throw new ChatTransportError(
        `ensureSpawned: no hydrated session for tabId=${tabId} — call hydrateSession first`
      )
    }
    await deps.beforeSpawn?.(tabId)
    if (tab.storageFailed)
      throw new ChatTransportError(
        'Chat storage is unavailable. Restart chat after fixing storage.'
      )
    while (tab.respawning) await tab.respawning.catch(() => undefined)
    if (tab.hibernated && opts.prioritize === false) return toInfo(tab)
    if (tab.hibernated || opts.prioritize) tab.respawnOpts.admission = 'foreground'
    const proc = tab.proc
    if (proc && !proc.ended && !proc.replaced) {
      if (!proc.spawned && opts.prioritize) deps.backend?.prioritize?.(stateKey(tab))
      await proc.readyPromise
      await flushEvents(tab)
      return toInfo(tab)
    }
    const pending = inFlightSpawns.get(tabId)
    if (pending) {
      if (opts.prioritize) deps.backend?.prioritize?.(stateKey(tab))
      return pending
    }
    const promise = (async (): Promise<ChatSessionInfo> => {
      try {
        const started = await startProcess(tab)
        await started.readyPromise
        return toInfo(tab)
      } finally {
        inFlightSpawns.delete(tabId)
      }
    })()
    inFlightSpawns.set(tabId, promise)
    return promise
  }

  /**
   * Start the next generation for a tab: spawn (routed or local), wire it, and
   * return it as soon as it exists (`readyPromise` says when it can take writes).
   */
  async function startProcess(tab: ChatTab): Promise<ChatProcess> {
    if (isShuttingDown) {
      throw new ChatTransportError('Cannot spawn chat session while app is shutting down.')
    }
    // A conversation a process already confirmed is resumed, also when the
    // caller never stored it (a restart of a dead tab): starting over would drop
    // its context (Codex: a new thread; Claude: `--session-id` of a used id).
    // A minted thread that never ran a turn has none: a new one starts.
    if (!tab.respawnOpts.conversationId && sessionResumable(tab) && !tab.pendingFork) {
      tab.respawnOpts = { ...tab.respawnOpts, conversationId: tab.sessionId }
    }
    const opts = tab.respawnOpts
    const backend = tab.backend
    const resume = Boolean(opts.conversationId)
    tab.usedResume = resume
    // A new conversation has run nothing yet; a resumed or forked one has. A CLI
    // that mints the id reports the new one: the unused one it replaces is gone.
    tab.sessionUsed = resume || tab.pendingFork !== null
    if (!tab.sessionUsed) {
      tab.pendingPersist = null
      if (backend.mintsConversationId) tab.sessionConfirmed = false
    }
    const sessionId = tab.sessionId
    await flushEvents(tab)
    const gen = ++tab.gen
    shadowFeed(tab, gen, {
      type: 'process-start',
      conversationId: tab.sessionConfirmed ? tab.sessionId : null
    })
    const spawnId = randomUUID()
    const cliVersion = tab.optionalFlagsRefused ? null : (tab.cliVersion ?? opts.cliVersion ?? null)
    // A new process has no prompt pending (the old one's expired with it), nor
    // the old one's background work.
    tab.pendingPrompts.clear()
    tab.promptParkedTurn = false
    clearBackgroundWork(tab)
    const fork = tab.pendingFork
    // One spawn reads a switched-to conversation's past from the CLI (Codex).
    const importHistory = tab.pendingHistoryImport && resume
    tab.pendingHistoryImport = false
    const { args } = backend.buildSpawnArgs({
      sessionId,
      resume,
      cwd: opts.cwd,
      providerFlags: opts.providerFlags,
      ...(cliVersion ? { cliVersion } : {}),
      ...(fork ? { fork } : {})
    })
    // The agent's own env (e.g. Claude's file checkpoints) under the per-spawn overlay.
    const env: EnvOverlay = { ...backend.spawnEnv, ...opts.env }
    // Never two processes on one conversation (plan 3.10): the terminal runs it.
    if (resume && isConversationLive('terminal', tab.taskId, sessionId)) {
      const err = chatSpawnError('conversation-in-use', conversationInUseMessage('terminal'))
      failStart(tab, err)
      throw err
    }

    tab.ended = false
    tab.hibernated = false
    // Move out of `not-spawned` / `dead`. `onSpawn` promotes to `idle` once the
    // process is confirmed to run.
    transitionState(tab, 'starting')
    if (!deps.waitsForAdmission) armWatchdog(tab)

    let handle: ChatProcHandle
    let rawChild: ChildProcess | null = null
    try {
      if (deps.backend) {
        await deps.beforeSpawn?.(tab.tabId)
        // Routed (or routing-capable) spawn. Binary resolution is NOT done here:
        // `whichBinary` runs a LOCAL login shell, so a hub-resolved absolute path is
        // meaningless on a computer's filesystem. The spec carries the binary NAME and
        // whoever executes it resolves it against its own PATH. Likewise no
        // `sanitizeSpawnEnv(process.env)` base — that would ship the HUB's
        // environment; the executor merges its own sanitized base under `env`.
        handle = await deps.backend.spawn({
          sessionId: stateKey(tab),
          taskId: tab.taskId,
          computerId: opts.computerId ?? null,
          binaryName: backend.binaryName,
          args,
          // Carried so a chat agent resolves its cwd exactly as a terminal agent
          // does. Without it chat depended on the hub-computed path, which is the
          // one thing the hub cannot know for another machine.
          projectId: opts.projectId ?? null,
          cwd: opts.cwd,
          // `opts.env` values may be undefined (an `EnvOverlay`); the wire
          // contract is `Record<string, string>`, so drop unset keys rather than
          // shipping `undefined` values a zod record would reject.
          env: Object.fromEntries(
            Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined)
          ),
          admission: opts.admission ?? 'foreground'
        })
      } else {
        // In-process path: resolve on this machine's PATH and spawn. Refused first
        // on a hub with processes switched off — `whichBinary` itself already runs a
        // login shell here.
        assertHubProcessesEnabled('hub.process.spawn', {
          op: 'chat.spawn',
          detail: { taskId: tab.taskId, tabId: tab.tabId }
        })
        assertChatCwdExists(opts.cwd)
        const binary = await deps.whichBinary(backend.binaryName)
        if (!binary) {
          throw chatSpawnError(
            'cli-not-installed',
            `Binary "${backend.binaryName}" not found on PATH. Install it or fix your shell's PATH.`,
            backend.binaryName
          )
        }
        await deps.beforeSpawn?.(tab.tabId)
        rawChild = deps.spawn(binary, args, {
          cwd: opts.cwd,
          // Sanitized base (user env survives; SlayZone infra/secret/identity
          // stripped, fail closed on unmanifested SLAYZONE_*) + the per-spawn
          // overlay `opts.env` (the mcpEnv identity for this chat agent) on top.
          env: childProcessEnv(env),
          stdio: ['pipe', 'pipe', 'pipe'],
          shell: false
        })
        handle = childProcessToHandle(rawChild)
      }
    } catch (err) {
      failStart(tab, err)
      throw err
    }

    tab.rawChild = rawChild
    // Record this tab's agent as running so a crash / unclean quit can restore it
    // on next boot. The exit handler records `stopped` on natural/user exit (NOT on
    // app shutdown — that's the whole point).
    try {
      agentStateRecorder?.(tab.tabId, 'running')
    } catch (err) {
      console.error('[chat-transport] agent state (running) write failed:', err)
    }

    const driver: ChatSessionDriver = backend.createDriver()
    const proc = new ChatProcess({
      gen,
      spawnId,
      handle,
      driver,
      probeable: rawChild !== null,
      ctx: {
        cwd: opts.cwd,
        attachmentReader: deps.attachmentReader,
        sessionId,
        resume,
        providerFlags: opts.providerFlags,
        chatModel: tab.chatModel,
        chatEffort: tab.chatEffort,
        chatMode: tab.chatMode,
        chatCollaboration: tab.chatCollaboration,
        chatFastMode: tab.chatFastMode,
        ...(fork ? { fork } : {}),
        ...(importHistory ? { importHistory } : {}),
        ...(deps.lookupUserMessages
          ? { lookupUserMessages: (ids: string[]) => deps.lookupUserMessages!(tab.taskId, ids) }
          : {})
      },
      hooks: {
        onHistory: (p, events) => {
          if (tab.proc !== p || tab.closed) return
          // One provider response owns one queue entry; append its rows in turn.
          void enqueueEvent(tab, async () => {
            for (const event of events) await commitHistoryNow(tab, event)
          })
        },
        onSpawned: async (p) => {
          if (tab.proc !== p || tab.closed) return
          if (deps.waitsForAdmission) armWatchdog(tab)
          await routeHostEvent(tab, { kind: 'session-spawn', spawnId: p.spawnId })
          if (tab.proc !== p || tab.closed) return
          // Production leaves `starting` once the spawn row is published; the
          // lifecycle observer hears it at that same point.
          shadowFeed(tab, p.gen, { type: 'process-ready' })
          if (!tab.storageFailed && tab.terminalState === 'starting') transitionState(tab, 'idle')
        },
        onEvent: (p, event) => handleProcessEvent(tab, p, event),
        // The runtime never lets a process it is stopping leave its state but to
        // `dead` (`transitionState`), checked when each event is applied — so
        // output still being published when the stop came is already too late.
        // The lifecycle model hears the stop at once, ahead of that output.
        onStopRequested: (p) => tab.shadow?.feed(p.gen, { type: 'process-stopping' }),
        onExit: (p, code, signal, unconfirmed) =>
          handleProcessExit(tab, p, code, signal, unconfirmed),
        onStartError: (p, err) => {
          tab.outbox.onProcessEnded(p.gen, { resend: false })
          if (tab.proc === p) failStart(tab, err)
        },
        onStale: (p, event) => {
          if (isStreamFragment(event.kind)) return
          diagnostic(
            tab,
            'info',
            'chat.stale_generation_event',
            `dropped ${event.kind} from a replaced or ended process`,
            {
              gen: p.gen,
              currentGen: tab.proc?.gen ?? null,
              kind: event.kind
            }
          )
        }
      }
    })
    proc.fork = fork
    tab.proc = proc
    // A written message can now go out as soon as the process is ready.
    void proc.readyPromise.then(
      () => {
        if (tab.proc === proc) tab.outbox.pump()
      },
      () => undefined
    )
    return proc
  }

  /**
   * Replace a tab's process: stop the current one (SIGTERM, wait; SIGKILL after
   * the grace; give up after a second grace), then start the next generation with
   * `nextOpts`. What the old one writes until it exits is stored as its tail,
   * before the next generation starts; it drives nothing, and nothing after its
   * exit (or the give-up) counts. The tab's history, outbox and
   * queue carry over; nothing is re-read from the DB. Messages the old process had
   * not confirmed are re-sent to the new one.
   *
   * No tab yet: hydrates one and starts it.
   */
  async function respawn(tabId: string, nextOpts: CreateChatOpts): Promise<ChatSessionInfo> {
    assertCapturedControlGeneration()
    const tab = tabs.get(tabId)
    if (!tab || tab.closed) {
      await hydrateSession(nextOpts)
      return ensureSpawned(tabId)
    }
    return startedInfo(tab, await respawnTab(tab, nextOpts))
  }

  /**
   * The tab once the process a respawn started can take writes. Its failed start is
   * the answer (thrown): `ensureSpawned` alone would find no running process and
   * start — and fail — a second time. Replaced meanwhile: whatever runs now.
   */
  async function startedInfo(tab: ChatTab, started: ChatProcess | null): Promise<ChatSessionInfo> {
    if (started) {
      const failure = await started.readyPromise.then(
        () => null,
        (error: unknown) => ({ error })
      )
      if (tab.proc === started && started.ended) {
        if (failure) throw failure.error
        return toInfo(tab)
      }
    }
    return ensureSpawned(tab.tabId)
  }

  async function respawnTab(
    tab: ChatTab,
    nextOpts: CreateChatOpts,
    {
      fresh = false,
      between
    }: {
      fresh?: boolean
      /** Runs once the old process is gone, before the next one starts. */
      between?: () => void | Promise<void>
    } = {}
  ): Promise<ChatProcess | null> {
    while (tab.respawning) await tab.respawning.catch(() => undefined)
    assertCapturedControlGeneration()
    const run = (async (): Promise<ChatProcess | null> => {
      const old = tab.proc
      if (old && !old.ended) {
        // From here on it drives nothing and its exit is swallowed; its output
        // until it exits is kept as its tail (`retiring`).
        old.retiring = true
        clearWatchdog(tab)
        const outcome = await old.stop(2000, 2000)
        await old.exited
        if (outcome === 'abandoned') {
          diagnostic(
            tab,
            'warn',
            'chat.respawn_abandoned',
            'the replaced process never confirmed its exit',
            {
              gen: old.gen
            }
          )
        }
      }
      if (tab.closed) return null
      await flushEvents(tab)
      await between?.()
      applyRespawnOpts(tab, nextOpts, fresh)
      tab.proc = null
      return startProcess(tab)
    })()
    const settled = run.then(
      () => undefined,
      () => undefined
    )
    tab.respawning = settled
    try {
      return await run
    } finally {
      if (tab.respawning === settled) tab.respawning = null
    }
  }

  /** Take a respawn's spawn settings; the tab's identity and history stay. */
  function applyRespawnOpts(tab: ChatTab, next: CreateChatOpts, fresh: boolean): void {
    // Which conversation the next process runs:
    //   - `fresh` (a failed resume): a new one, new id;
    //   - the caller's stored id, when it has one;
    //   - else the tab's own conversation if a process already confirmed it — its
    //     id may not have reached the DB yet (written as it was seen), and
    //     starting over would drop the context (or re-use the id with
    //     `--session-id`, which the CLI refuses);
    //   - else the tab's id, still unused.
    let conversationId = next.conversationId
    if (fresh) {
      conversationId = null
      tab.sessionId = randomUUID()
      tab.sessionConfirmed = false
      tab.pendingFork = null
    } else if (tab.pendingFork) {
      // An unconfirmed fork is the tab's conversation (the caller's stored id is
      // still the original's): it forks again.
      conversationId = null
    } else if (conversationId) {
      tab.sessionId = conversationId
    } else if (sessionResumable(tab)) {
      conversationId = tab.sessionId
    }
    tab.respawnOpts = {
      ...next,
      conversationId,
      // Never re-seed history on a respawn: the log is the tab's.
      initialBuffer: undefined,
      initialNextSeq: undefined
    }
    if (next.chatMode !== undefined) tab.chatMode = next.chatMode
    if (next.chatModel !== undefined) tab.chatModel = next.chatModel
    if (next.chatEffort !== undefined) tab.chatEffort = next.chatEffort
    if (next.chatCollaboration !== undefined) tab.chatCollaboration = next.chatCollaboration
    if (next.chatFastMode !== undefined) tab.chatFastMode = next.chatFastMode
    if (next.onPersistSessionId) tab.onPersistSessionId = next.onPersistSessionId
    if (next.onInvalidResume) tab.onInvalidResume = next.onInvalidResume
    if (next.conversationId) tab.retryScheduled = false
  }

  /**
   * Send a user message: record it, then hand it to the outbox, which writes it
   * once the agent is ready (starting one if needed) and tracks it until the agent
   * confirmed and answered it — or says why it failed. Idempotent by id: a known
   * id is retried if it failed, never sent twice.
   */
  const dispatching = new WeakMap<
    ChatTab,
    Map<string, Promise<{ id: string; state: OutboxState }>>
  >()
  function dispatchUserMessage(
    tabId: string,
    message: OutgoingUserMessage
  ): Promise<{ id: string; state: OutboxState }> {
    const tab = tabs.get(tabId)
    if (!tab || tab.closed)
      return Promise.reject(new ChatTransportError(`No chat session for tab ${tabId}`))
    if (tab.storageFailed)
      return Promise.reject(new ChatTransportError('Chat storage is unavailable.'))
    let pending = dispatching.get(tab)
    if (!pending) dispatching.set(tab, (pending = new Map()))
    const same = pending.get(message.id)
    if (same) return same
    const result = (async () => {
      const known = tab.outbox.state(message.id)
      if (known) {
        if (known === 'failed') tab.outbox.retry(message.id)
        await flushEvents(tab)
        return { id: message.id, state: tab.outbox.state(message.id) ?? known }
      }
      if (tab.outbox.inFlight() === 0 && tab.terminalState !== 'running') tab.turnProgress = false
      await routeHostEvent(tab, {
        kind: 'user-message',
        id: message.id,
        text: userMessageText(message.content),
        content: message.content
      })
      if (tab.closed || tab.storageFailed || tabs.get(tabId) !== tab)
        throw new ChatTransportError('Chat changed while saving the message.')
      const state = tab.outbox.accept(message)
      await flushEvents(tab)
      return { id: message.id, state }
    })()
    pending.set(message.id, result)
    void result.then(
      () => pending.delete(message.id),
      () => pending.delete(message.id)
    )
    return result
  }

  /** Persist a host-owned Codex plan review decision in the chat event log. */
  function recordCodexPlanDecision(
    tabId: string,
    event: Extract<AgentEvent, { kind: 'codex-plan-decision' }>
  ): Promise<void> {
    const tab = tabs.get(tabId)
    if (!tab || tab.closed) throw new ChatTransportError(`No chat session for tab ${tabId}`)
    return routeHostEvent(tab, event)
  }

  /** Legacy text send (queue drain, tests): a message with a fresh id. False: no tab. */
  async function sendUserMessage(tabId: string, text: string): Promise<boolean> {
    const tab = tabs.get(tabId)
    if (!tab || tab.closed) return false
    await dispatchUserMessage(tabId, { id: randomUUID(), content: [{ type: 'text', text }] })
    return true
  }

  /**
   * Resolve a pending `tool_use_id` by writing a `tool_result` content block on
   * stdin. Used by inline-answer flows like AskUserQuestion so the SDK's turn
   * machinery sees a normal completion instead of an orphaned tool_use that
   * skews stop_reason / usage accounting. Returns false when the session is
   * gone or the driver lacks a structured-input channel — caller falls back
   * to `sendUserMessage`.
   */
  function sendToolResult(
    tabId: string,
    args: { toolUseId: string; content: string; isError?: boolean }
  ): boolean {
    const proc = liveProcess(tabId)
    if (!proc || !proc.driver.sendToolResult) return false
    return proc.driver.sendToolResult(args)
  }

  function liveProcess(tabId: string): ChatProcess | null {
    const tab = tabs.get(tabId)
    if (!tab || tab.closed || tab.ended) return null
    const proc = tab.proc
    return proc && !proc.ended && !proc.replaced && proc.started ? proc : null
  }

  /**
   * Send a control request to the driver and resolve when the provider
   * acknowledges. Rejects on driver lacking a control channel, on timeout, on
   * provider error, or on session exit before a response arrives. Used to flip
   * permission mode / model / interrupt without restarting the subprocess.
   */
  function sendControlRequest(
    tabId: string,
    request: Record<string, unknown>,
    timeoutMs = 30_000
  ): Promise<unknown> {
    return controlRequest(tabId, request, timeoutMs, 'decided')
  }

  /**
   * `provisional`: a durable control's early ACK interrupt. It is undone unless its
   * Stop is decided, so it does not count as a decided stop (`interruptSeq`).
   */
  function controlRequest(
    tabId: string,
    request: Record<string, unknown>,
    timeoutMs: number,
    stop: 'decided' | 'provisional'
  ): Promise<unknown> {
    const proc = liveProcess(tabId)
    if (!proc) return Promise.reject(new Error('no live session'))
    if (!proc.driver.applyControl) {
      return Promise.reject(new Error('driver has no control channel'))
    }
    // A 0-turn error after an interrupt is the interrupt, not a failed resume.
    if (request.subtype === 'interrupt' || request.subtype === 'interrupt_and_wait') {
      proc.interruptIssued = true
      if (stop === 'decided') noteStopping(proc)
      else proc.stoppingTurn = true
    }
    return applyProcessControl(proc, request, timeoutMs)
  }

  function applyProcessControl(
    proc: ChatProcess,
    request: Record<string, unknown>,
    timeoutMs: number
  ): Promise<unknown> {
    const continuation = controlContinuation.getStore()
    if (continuation && request.subtype === 'interrupt' && !continuation.used) {
      if (
        continuation.proc !== proc ||
        tabs.get(continuation.tab.tabId) !== continuation.tab ||
        continuation.tab.proc !== proc
      )
        return Promise.reject(new Error('Chat control generation changed before continuation'))
      continuation.used = true
      continuation.release()
      return continuation.ack
    }
    return proc.driver.applyControl!(request, timeoutMs)
  }

  function prepareDurableControl(
    tabId: string,
    method: 'interrupt' | 'abortAndPop' | 'kill' | 'remove'
  ): PreparedChatControl | null {
    const tab = tabs.get(tabId)
    if (!tab) return null
    let group = controlGroups.get(tab)
    const proc = group?.proc ?? liveProcess(tabId)
    if (!proc || (!group && proc.physicallyExited)) return null
    if (group && (group.released || group.proc !== tab.proc || proc.replaced))
      throw new Error('Chat control generation changed')
    if (!group) {
      let resume!: () => void
      const waiting = new Promise<void>((r) => {
        resume = r
      })
      const cut: ControlGroup['cut'] = {}
      group = {
        tab,
        proc,
        cut,
        boundary: proc.outputBoundary(() => {
          cut.candidate = peekTrailingUserMessage(tab)
          void cut.candidate.catch(() => undefined)
        }),
        refs: 0,
        released: false,
        previousStopping: proc.stoppingTurn,
        ackSettled: false,
        ackFailed: false,
        resume,
        tail: Promise.resolve(),
        decisionMade: false,
        removed: false
      }
      controlGroups.set(tab, group)
      pendingProcessControls.set(tab, waiting)
      const captured = group
      captured.unwatchExit = proc.onPhysicalExit(() => finishControlGroup(captured))
    }
    const captured = group,
      stoppingProcess = method === 'kill' || method === 'remove'
    captured.refs++
    // Provisional until decided: `finishControlGroup` rolls it back, so it is not a
    // decided stop and leaves `interruptSeq` alone (the decision, if any, counts).
    proc.stoppingTurn = true
    if (stoppingProcess && !captured.stop)
      captured.stop = controlSession(tabId, proc.spawnId, 'kill')
    if (!stoppingProcess && !captured.ack && !captured.stop) {
      captured.ack = controlRequest(
        tabId,
        { subtype: 'interrupt' },
        STOP_INTERRUPT_TIMEOUT_MS,
        'provisional'
      )
      void captured.ack.then(
        () => {
          captured.ackSettled = true
          finishControlGroup(captured)
        },
        () => {
          captured.ackSettled = true
          captured.ackFailed = true
          finishControlGroup(captured)
        }
      )
    }
    if (captured.stop)
      void captured.stop.catch(() => {
        // An unconfirmed physical stop retains its generation fence until actual exit.
      })
    const acknowledged = stoppingProcess ? captured.stop! : (captured.stop ?? captured.ack!)
    let closed = false
    return {
      spawnId: proc.spawnId,
      acknowledged,
      onPhysicalExit: (listener) => proc.onPhysicalExit(listener),
      ownsPhysicalStop: () => !!captured.stop,
      async run<T>(work: () => T | Promise<T>): Promise<T> {
        let releaseTurn!: () => void
        const previous = captured.tail
        captured.tail = new Promise<void>((r) => {
          releaseTurn = r
        })
        try {
          await previous
          await captured.boundary.ready
          const current = tabs.get(tabId),
            ownsRemoval = captured.removed && !current
          if (
            closed ||
            captured.released ||
            tab.proc !== proc ||
            (proc.replaced && !ownsRemoval) ||
            (current !== tab && !ownsRemoval)
          )
            throw new Error('Chat control generation changed before durable continuation')
          const result = await controlContinuation.run(
            {
              tab,
              proc,
              group: captured,
              ack: captured.ack ?? acknowledged,
              release: captured.boundary.release,
              used: false
            },
            work
          )
          if (method === 'remove') captured.removed = true
          return result
        } finally {
          captured.boundary.release()
          releaseTurn()
        }
      },
      close() {
        if (closed) return
        closed = true
        captured.refs--
        finishControlGroup(captured)
      }
    }
  }

  /** Revalidate at the actual effect, after any handler data/workspace await. */
  function assertCapturedControlGeneration(): void {
    const captured = controlContinuation.getStore()
    if (!captured) return
    const current = tabs.get(captured.tab.tabId)
    if (!current && captured.group.removed) return
    if (current !== captured.tab || current.proc !== captured.proc)
      throw new Error('Chat control generation changed before effect')
  }

  function finishControlGroup(group: ControlGroup): void {
    if (group.refs || group.released) return
    group.boundary.release()
    if (!group.proc.physicallyExited) {
      if (group.stop || (group.ack && !group.ackSettled)) return
      if (group.ackFailed) {
        group.stop = controlSession(group.tab.tabId, group.proc.spawnId, 'kill')
        void group.stop.catch(() => {
          // Keep unknown physical ownership; actual exit settles the fence.
        })
        return
      }
    }
    group.released = true
    group.unwatchExit?.()
    if (controlGroups.get(group.tab) === group) controlGroups.delete(group.tab)
    pendingProcessControls.delete(group.tab)
    group.resume()
    if (!group.decisionMade && group.tab.proc === group.proc)
      group.proc.stoppingTurn = group.previousStopping
  }

  /** Existing process only: never hydrate, read paths, persist receipts or respawn. */
  async function controlSession(tabId: string, spawnId: string, action: 'interrupt' | 'kill') {
    const tab = tabs.get(tabId),
      proc = tab?.proc
    if (
      !tab ||
      tab.closed ||
      tab.ended ||
      !proc ||
      proc.ended ||
      proc.replaced ||
      proc.spawnId !== spawnId
    )
      throw new Error('Chat process generation mismatch')
    if (action === 'interrupt') await sendControlRequest(tabId, { subtype: 'interrupt' })
    else if ((await proc.stop()) === 'abandoned')
      throw new Error('Chat process exit is unconfirmed')
    if (tabs.get(tabId) !== tab || tab.proc !== proc || proc.replaced)
      throw new Error('Chat process generation changed during control')
    return { acknowledged: true, spawnId, scope: action === 'interrupt' ? 'provider' : 'process' }
  }

  /** Permission transitions keep queued messages behind the continuation. */
  /**
   * Ask a side question (`/btw`) on the tab's agent process, started first when
   * the tab has none (after a reload). The answer never enters the conversation,
   * and a running turn keeps running. The tab must be hydrated.
   */
  async function askSideQuestion(
    tabId: string,
    request: SideQuestionRequest,
    timeoutMs = SIDE_QUESTION_TIMEOUT_MS
  ): Promise<SideAnswer> {
    await ensureSpawned(tabId)
    const proc = liveProcess(tabId)
    if (!proc) throw new ChatTransportError('The agent is not running')
    if (!proc.driver.askSideQuestion)
      throw new ChatTransportError('This agent cannot answer side questions')
    return proc.driver.askSideQuestion(request, timeoutMs)
  }

  /** Withdraw a running side question (its `askSideQuestion` rejects); no-op when it is gone. */
  function cancelSideQuestion(tabId: string, requestId: string): void {
    liveProcess(tabId)?.driver.cancelSideQuestion?.(requestId)
  }

  const permissionChanges = new Map<string, Promise<void>>()

  async function changeCodexPermissionsAndResume(
    tabId: string,
    mode: string,
    persist: () => Promise<void>
  ): Promise<ChatSessionInfo> {
    const tab = tabs.get(tabId)
    const proc = liveProcess(tabId)
    if (!tab || tab.mode !== 'codex-chat' || !proc)
      throw new ChatTransportError('No running Codex session')
    if (permissionChanges.has(tabId))
      throw new ChatTransportError('Permissions are already changing')
    const shouldResume = turnOpen(tab)
    let release!: () => void
    const paused = new Promise<void>((resolve) => {
      release = resolve
    })
    permissionChanges.set(tabId, paused)
    try {
      if (shouldResume) await sendControlRequest(tabId, { subtype: 'interrupt_and_wait' }, 10_000)
      if (tabs.get(tabId) !== tab || liveProcess(tabId) !== proc)
        throw new ChatTransportError('Codex session changed while updating permissions')
      await sendControlRequest(tabId, { subtype: 'set_permission_mode', mode })
      try {
        await persist()
      } catch (err) {
        // No new turn has started: restore the old policy before reopening sends.
        await sendControlRequest(tabId, {
          subtype: 'set_permission_mode',
          mode: tab.chatMode ?? defaultChatModeForMode(tab.mode)
        })
        throw err
      }
      if (tabs.get(tabId) !== tab || liveProcess(tabId) !== proc)
        throw new ChatTransportError('Codex session changed while saving permissions')
      updateSessionChatMode(tabId, mode)
      // Accept before releasing the queue. The outbox waits on the same gate,
      // so the continuation cannot start until persistence has succeeded.
      if (shouldResume) {
        const delivery = await dispatchUserMessage(tabId, {
          id: randomUUID(),
          content: [
            { type: 'text', text: 'Continue the interrupted task with the updated permissions.' }
          ]
        })
        if (delivery.state === 'failed') throw new ChatTransportError('Continuation failed to send')
      }
      return getSessionInfo(tabId)!
    } finally {
      permissionChanges.delete(tabId)
      release()
      kickQueueDrainer(tab)
    }
  }

  /**
   * The output so far of a command the tab's agent runs as a task (plan 3.9),
   * from its live process: `gone` when there is none (the task died with a
   * replaced or ended process), `unsupported` when the provider reports no task
   * output (Codex — whose control channel would "succeed" with nothing).
   */
  function getCommandTaskOutput(tabId: string, taskId: string): Promise<CommandTaskOutput> {
    const proc = liveProcess(tabId)
    if (!proc) return Promise.resolve({ state: 'gone' })
    if (!proc.driver.commandTaskOutput) return Promise.resolve({ state: 'unsupported' })
    return proc.driver.commandTaskOutput(taskId)
  }

  /** Kill a running command task of the tab's live process. */
  function stopCommandTask(tabId: string, taskId: string): Promise<void> {
    const proc = liveProcess(tabId)
    if (!proc) return Promise.reject(new ChatTransportError('no live session'))
    if (!proc.driver.stopCommandTask) {
      return Promise.reject(new ChatTransportError('this agent cannot stop a command'))
    }
    return proc.driver.stopCommandTask(taskId)
  }

  /** Stop one running sub-agent of the tab's live process (by its row's tool_use_id). */
  function stopSubAgent(tabId: string, toolUseId: string): Promise<void> {
    const proc = liveProcess(tabId)
    if (!proc) return Promise.reject(new ChatTransportError('no live session'))
    if (!proc.driver.stopSubAgent) {
      return Promise.reject(new ChatTransportError('this agent cannot stop a sub-agent'))
    }
    return proc.driver.stopSubAgent(toolUseId)
  }

  /** Move a running foreground command of the tab's live process to the background. */
  function backgroundCommandTask(tabId: string, toolUseId: string): Promise<boolean> {
    const proc = liveProcess(tabId)
    if (!proc || !proc.driver.backgroundCommandTask) return Promise.resolve(false)
    return proc.driver.backgroundCommandTask(toolUseId)
  }

  /**
   * Mutate the in-memory `Session.chatMode`. Called after a successful
   * `set_permission_mode` control_request so `getSessionInfo` reflects the new
   * mode without waiting for a turn-init drift sync.
   */
  function updateSessionChatMode(tabId: string, mode: string | null): void {
    const tab = tabs.get(tabId)
    if (!tab) return
    tab.chatMode = mode
  }

  /**
   * Mutate the in-memory `Session.chatModel`. Called after a successful
   * `set_model` control_request so `getSessionInfo` reflects the new model
   * without waiting for a turn-init drift sync.
   */
  function updateSessionChatModel(tabId: string, model: string | null): void {
    const tab = tabs.get(tabId)
    if (!tab) return
    tab.chatModel = model
  }

  /**
   * Mutate the in-memory `Session.chatEffort`. Used by the pre-spawn fast path of
   * `chat:setEffort` so a skeleton session reflects the new value before the
   * next spawn picks it up via buildSpawnArgs.
   */
  function updateSessionChatEffort(tabId: string, effort: string | null): void {
    const tab = tabs.get(tabId)
    if (!tab) return
    tab.chatEffort = effort
  }

  /**
   * Mutate the in-memory `Session.chatCollaboration`. Used by the pre-spawn fast
   * path of `chat:setCollaboration` so a skeleton session reflects the new value
   * before the next spawn picks it up.
   */
  function updateSessionChatCollaboration(
    tabId: string,
    collaboration: ChatCollaborationMode | null
  ): void {
    const tab = tabs.get(tabId)
    if (!tab) return
    tab.chatCollaboration = collaboration
  }

  /**
   * Mutate the in-memory `Session.chatFastMode`. Used by the pre-spawn fast path
   * of `chat:setFastMode` so a skeleton session reflects the new value before
   * the next spawn picks it up.
   */
  function updateSessionChatFastMode(tabId: string, fastMode: boolean): void {
    const tab = tabs.get(tabId)
    if (!tab) return
    tab.chatFastMode = fastMode
  }

  /**
   * Reply to an inbound `control_request` (e.g. `subtype:'can_use_tool'` from
   * `--permission-prompt-tool stdio`). The renderer has surfaced the prompt
   * to the user and gathered their decision; the driver translates it to the
   * provider's approval reply. Returns false when session/driver can't carry
   * the reply — caller handles fallback.
   */
  function respondToPermissionRequest(
    tabId: string,
    args: { requestId: string; decision: PermissionDecision; optionId?: string }
  ): boolean {
    const proc = liveProcess(tabId)
    if (!proc || !proc.driver.respondPermission) return false
    return proc.driver.respondPermission(args)
  }

  /**
   * Persist an `interrupted` marker into the session's event log. Called by
   * `chat:interrupt` before kill+respawn so timeline replay sees a turn boundary
   * even though the original turn never produced a `result`. No-op if the
   * session is gone or already ended.
   */
  function recordInterrupted(tabId: string): void {
    const tab = tabs.get(tabId)
    if (!tab || tab.closed || tab.ended) return
    // Pre-spawn skeletons have no live turn to interrupt — skip emission. The
    // hydrate path already emits its own synthetic `interrupted` for unfinished tails.
    if (!tab.proc) return
    if (tab.proc && !tab.proc.ended) {
      tab.proc.interruptIssued = true
      noteStopping(tab.proc)
    }
    routeHostEvent(tab, { kind: 'interrupted', reason: 'stop-request' })
  }

  /**
   * Cancel the trailing `user-message` if no assistant progress arrived since.
   * Emits a synthetic `user-message-popped` event into the buffer so the renderer
   * (and any future replay) removes the user-text item from the timeline. Returns
   * the popped text so the caller can restore it to the chat input field —
   * Claude CLI parity for "pressing Esc on a turn that produced nothing".
   *
   * Authoritative: caller relies on this verdict over the renderer's local view
   * to handle late-arriving events between renderer's check and this call.
   * "Progress" includes live fragments, which are never in the saved history.
   */
  async function popLastUserMessage(
    tabId: string
  ): Promise<{ popped: boolean; text: string | null }> {
    const tab = tabs.get(tabId)
    if (!tab || tab.closed || tab.ended) return { popped: false, text: null }
    const popped = popTrailingUserMessage(tab, await peekTrailingUserMessage(tab))
    return popped ? { popped: true, text: popped.text } : { popped: false, text: null }
  }

  async function peekTrailingUserMessage(tab: ChatTab): Promise<PoppedMessage | null> {
    if (tab.turnProgress) return null
    // Live output usually decides this without a history read.
    const decisive = ({ event }: BufferedEvent) =>
      event.kind === 'user-message' ||
      event.kind === 'user-message-popped' ||
      isProgressEventKind(event.kind)
    const events = tab.log.events.some(decisive) ? tab.log.events : await tab.log.readRecent()
    if (tab.turnProgress || tab.closed) return null
    let found: PoppedMessage | null = null
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i].event
      if (e.kind === 'user-message') {
        // An imported message of the conversation's past is never taken back.
        if (e.history) return null
        found = {
          text: e.text,
          ...(e.id ? { id: e.id } : {}),
          // A row from before `content` existed: its text is the whole message.
          content: e.content ?? [{ type: 'text', text: e.text }]
        }
        break
      }
      if (e.kind === 'user-message-popped') return null
      if (isProgressEventKind(e.kind)) return null
      // Skip non-progress, non-user events (turn-init, error, unknown, compact-boundary, delivery).
    }
    if (found === null) return null
    // Only the message whose turn this is comes back: a follow-up sent while an
    // earlier one still runs is withdrawn by Stop instead (`stopTurn`).
    if (found.id) {
      const oldest = tab.outbox.oldestInFlight()
      if (oldest !== null && oldest !== found.id) return null
    }
    return found
  }

  function popTrailingUserMessage(tab: ChatTab, found: PoppedMessage | null): PoppedMessage | null {
    if (!found || tab.closed || tabs.get(tab.tabId) !== tab) return null
    routeHostEvent(tab, {
      kind: 'user-message-popped',
      text: found.text,
      ...(found.id ? { id: found.id } : {})
    })
    if (found.id) tab.outbox.cancel(found.id)
    return found
  }

  /**
   * Claude Code already had this message — it received it before a restart, and
   * drops a uuid it has seen (chat-a check R2b) — so no turn runs for it. Close the
   * turn the write opened, and say so.
   */
  function onAlreadyInConversation(tab: ChatTab, id: string): void {
    if (tab.closed) return
    routeHostEvent(tab, { kind: 'interrupted', reason: 'already-in-conversation' })
    routeHostEvent(tab, {
      kind: 'notice',
      id: randomUUID(),
      level: 'warning',
      code: 'already-in-conversation',
      text: 'Claude Code already had this message from before it restarted, so it did not run it again. A reply it gave then is not shown here.',
      detail: { messageId: id }
    })
    if (tab.outbox.inFlight() === 0) transitionState(tab, 'idle')
  }

  /** How long Stop waits for the CLI to acknowledge an interrupt before replacing the process. */
  const STOP_INTERRUPT_TIMEOUT_MS = 3000
  /** How long one of Stop's follow-up requests (withdraw, rewind) may take. */
  const STOP_FOLLOW_UP_TIMEOUT_MS = 5000
  /** How long Pause waits for a stopped turn's agent to settle before refusing. */
  const PAUSE_SETTLE_TIMEOUT_MS = 15_000
  const PAUSE_SETTLE_POLL_MS = 100

  /** What Stop gives back: the popped message, or nothing. */
  function stopResult(popped: PoppedMessage | null, via: StopTurnResult['via']): StopTurnResult {
    return popped
      ? { popped: true, text: popped.text, id: popped.id ?? null, content: popped.content, via }
      : { popped: false, text: null, id: null, content: null, via }
  }

  /**
   * Stop the running turn (Stop button / Esc, `chat.interrupt`).
   *
   * With `liveInterrupt` (Claude Code) the process stays: the CLI gets an
   * `interrupt` control request, withdraws its own pending prompts, and ends the
   * turn with an aborted result. Messages it holds queued are withdrawn
   * (`cancel_async_message`) — before the interrupt, and any it still reports
   * after — so Stop also stops what was waiting. Only when the interrupt is
   * refused or not acknowledged is the process replaced (today's path).
   *
   * `restorePrompt`: a turn with no output yet gives its message back (`text`) and
   * the CLI forgets it (`rewind_conversation`), so the timeline, the composer and
   * the conversation agree. Whatever that turn still says is dropped.
   *
   * Without `liveInterrupt` (Codex), or with no live process: the old path —
   * take the message back or mark the turn interrupted, then replace the process.
   */
  type StopTurnOpts = {
    restorePrompt: boolean
    /** Spawn settings for the replacement, read only if one is needed. */
    respawnOpts: () => Promise<CreateChatOpts>
    interruptTimeoutMs?: number
  }

  async function stopTurn(tabId: string, opts: StopTurnOpts): Promise<StopTurnResult> {
    // Refuse "Send now" from here on: the stop reads history before it marks the
    // turn as stopping, and a steer accepted meanwhile would join a dying turn.
    const held = controlContinuation.getStore()?.proc ?? liveProcess(tabId)
    if (held) held.stopsPending++
    try {
      return await stopTurnNow(tabId, opts)
    } finally {
      if (held) held.stopsPending--
    }
  }

  async function stopTurnNow(tabId: string, opts: StopTurnOpts): Promise<StopTurnResult> {
    const continuation = controlContinuation.getStore()
    if (continuation?.group.removed) return stopResult(null, 'interrupt')
    const tab = tabs.get(tabId)
    if (!tab || tab.closed) {
      // Nothing hydrated: there is no turn to stop; start a process, as before.
      await respawn(tabId, await opts.respawnOpts())
      return stopResult(null, 'respawn')
    }
    const caps = chatCapabilitiesForMode(tab.mode)
    const proc = continuation?.proc ?? liveProcess(tabId)
    if (continuation && (continuation.tab !== tab || continuation.proc !== tab.proc))
      throw new Error('Chat control generation changed before stop')
    if (continuation?.group.decisionMade) return stopResult(null, 'interrupt')
    if (continuation) continuation.group.decisionMade = true
    const candidate = continuation?.group.cut.candidate
    let popped: PoppedMessage | null = null
    if (opts.restorePrompt) {
      const found = await (candidate ?? peekTrailingUserMessage(tab))
      if (tab.closed || tabs.get(tabId) !== tab || (proc && tab.proc !== proc))
        throw new ChatTransportError('Chat generation changed during stop')
      popped = popTrailingUserMessage(tab, found)
    }
    const reach = popped?.id ? tab.outbox.reach(popped.id) : null
    if (!popped) {
      const pending = tab.outbox.oldestInFlight()
      if (pending && tab.outbox.state(pending) === 'queued') tab.outbox.cancel(pending)
      recordInterrupted(tabId)
    }

    // All writes before this public control are still on this side of its
    // admission fence. Cancel them durably before releasing the workspace gate;
    // none may create a later provider turn after the captured ACK.
    if (continuation) for (const id of tab.outbox.pendingWrites()) tab.outbox.cancel(id)

    if (continuation && proc?.physicallyExited) {
      continuation.release()
      return stopResult(popped, 'interrupt')
    }

    if (!proc || !caps.liveInterrupt || !proc.driver.applyControl) {
      continuation?.release()
      const replacement = await respawn(tabId, await opts.respawnOpts())
      if (popped?.id && caps.rewind) await forgetPopped(tab, popped.id, replacement.spawnId)
      return stopResult(popped, 'respawn')
    }

    proc.interruptIssued = true
    noteStopping(proc)
    if (popped) {
      // Only a message this process received can still have a turn here: one
      // already settled, or sent to a process since replaced, has none to drop.
      const turnMayCome = popped.id ? reach?.sent === true && reach.gen === proc.gen : true
      if (turnMayCome) proc.discardTurn = true
      if (popped.id && reach?.sent && !reach.started) proc.lateTurnOf = popped.id
    } else {
      tab.turnInterrupted = true
      // A running turn ends with a result; nothing else would clear the flag.
      if (tab.terminalState === 'running' || tab.pendingPrompts.size > 0) proc.stoppedTurn = true
    }
    continuation?.release()
    // Messages the CLI holds queued would run right after the interrupt. A
    // steered one goes back to the queue; one the provider cannot withdraw
    // (Codex) dies with the turn it was added to — the queue sends it again.
    for (const [id, steer] of [...tab.steers]) {
      if (steer.gen !== proc.gen) continue
      if (!(await withdrawSteer(tabId, id))) settleSteer(tab, id, 'returned')
    }
    for (const id of tab.outbox.heldByCli(proc.gen)) await withdrawQueued(tab, proc, id)

    let ack: unknown
    try {
      ack = await applyProcessControl(
        proc,
        { subtype: 'interrupt' },
        opts.interruptTimeoutMs ?? STOP_INTERRUPT_TIMEOUT_MS
      )
    } catch (err) {
      diagnostic(
        tab,
        'warn',
        'chat.interrupt_fallback',
        'interrupt not acknowledged; replacing the process',
        {
          error: toErrorMessage(err)
        }
      )
      const replacement = await respawn(tabId, await opts.respawnOpts())
      if (popped?.id) await forgetPopped(tab, popped.id, replacement.spawnId)
      return stopResult(popped, 'respawn')
    }

    let reinterrupt = false
    for (const id of stillQueued(ack)) {
      if (!(await withdrawQueued(tab, proc, id))) reinterrupt = true
    }
    if (reinterrupt && !proc.ended) {
      // One raced past the withdrawal and started: stop it too (once).
      await proc.driver
        .applyControl({ subtype: 'interrupt' }, STOP_FOLLOW_UP_TIMEOUT_MS)
        .catch(() => undefined)
    }
    if (popped?.id) await forgetPopped(tab, popped.id, proc.spawnId)
    return stopResult(popped, 'interrupt')
  }

  /** The ids an `interrupt` ack says the CLI still holds queued (`{still_queued}`). */
  function stillQueued(ack: unknown): string[] {
    const queued = controlPayload(ack)?.still_queued
    return Array.isArray(queued) ? queued.filter((id): id is string => typeof id === 'string') : []
  }

  /** A control response's payload (`applyControl` resolves `{response: payload}`). */
  function controlPayload(data: unknown): Record<string, unknown> | null {
    const response = (data as { response?: unknown } | null)?.response
    return response && typeof response === 'object' ? (response as Record<string, unknown>) : null
  }

  /** Withdraw one message the CLI holds queued. True when it was withdrawn. */
  async function withdrawQueued(tab: ChatTab, proc: ChatProcess, id: string): Promise<boolean> {
    try {
      const res = await proc.driver.applyControl?.(
        { subtype: 'cancel_async_message', message_uuid: id },
        STOP_FOLLOW_UP_TIMEOUT_MS
      )
      if (controlPayload(res)?.cancelled !== true) return false
      tab.outbox.cancel(id)
      return true
    } catch (err) {
      diagnostic(tab, 'warn', 'chat.withdraw_failed', 'cancel_async_message failed', {
        error: toErrorMessage(err)
      })
      return false
    }
  }

  /**
   * The CLI forgets a message Stop gave back (it may have stored it). Its
   * `target_not_found` means it never had it — fine either way; anything else is
   * shown, since Claude may still remember a message the timeline no longer has.
   */
  async function forgetPopped(tab: ChatTab, id: string, expectedSpawnId?: string): Promise<void> {
    const proc = liveProcess(tab.tabId)
    let problem: string | null = null
    if (expectedSpawnId && proc?.spawnId !== expectedSpawnId) {
      problem = 'Chat control generation changed before stopped-message rewind'
    } else if (!proc?.driver.applyControl) {
      problem = `${tab.backend.displayName} is not running`
    } else {
      try {
        const res = controlPayload(
          await proc.driver.applyControl(
            { subtype: 'rewind_conversation', target_message_uuid: id },
            STOP_FOLLOW_UP_TIMEOUT_MS
          )
        )
        if (res?.rewound !== true && res?.reason !== 'target_not_found') {
          problem = typeof res?.error === 'string' ? res.error : 'the rewind was refused'
        }
      } catch (err) {
        problem = toErrorMessage(err)
      }
    }
    if (problem === null || tab.closed) return
    routeHostEvent(tab, {
      kind: 'notice',
      id: randomUUID(),
      level: 'warning',
      code: 'stop-rewind-failed',
      text: `The stopped message is back in the message box, but ${tab.backend.displayName} may still remember it.`,
      detail: { messageId: id, error: problem }
    })
  }

  // ---- switching conversations (plan 3.6 Sessions picker, 3.10 hand-off) ----

  /**
   * An event of the conversation's past (imported from the CLI's session file):
   * saved and shown like any other, but it is history — it drives no state, no
   * watchdog, no outbox, and claims no conversation id.
   */
  function commitHistory(tab: ChatTab, raw: AgentEvent): Promise<void> {
    return enqueueEvent(tab, () => commitHistoryNow(tab, raw))
  }

  async function commitHistoryNow(tab: ChatTab, raw: AgentEvent): Promise<void> {
    const entry = await tab.log.append(raw)
    // As saved (binary payloads out-of-line), the same as `commitEvent`.
    const { seq, at, event } = entry
    void tab.projection.then((p) => p?.apply(entry))
    deps.broadcastEvent(tab.tabId, event, seq, undefined, at)
    try {
      deps.persistEvent(tab.tabId, seq, event)
    } catch (err) {
      console.error('[chat-transport] persistEvent failed:', err)
    }
  }

  /**
   * Switch a tab to another conversation — the one write path for the Sessions
   * picker, the hand-off from the terminal and going back to a fork's original.
   * A live process is stopped first and its exit awaited (two processes never run
   * one conversation); then the `switched` marker, the imported history and any
   * notices go into the tab's log (it still owns every seq), and the tab runs
   * `conversationId` from now on. With `respawnOpts` the next process starts at
   * once (`--resume`); without, the first message starts it.
   */
  async function switchTabConversation(
    tabId: string,
    opts: {
      conversationId: string
      branch: AgentEvent
      history: AgentEvent[]
      notices: AgentEvent[]
      respawnOpts?: CreateChatOpts
      /** The history comes from the agent's CLI on its next start (Codex), not `history`. */
      historyFromAgent?: boolean
    }
  ): Promise<void> {
    const tab = requireTab(tabId)
    const record = async (): Promise<void> => {
      await routeHostEvent(tab, opts.branch)
      for (const event of opts.history) await commitHistory(tab, event)
      for (const notice of opts.notices) await routeHostEvent(tab, notice)
      tab.pendingHistoryImport = opts.historyFromAgent === true
      tab.pendingFork = null
      tab.sessionId = opts.conversationId
      tab.sessionConfirmed = true
      tab.respawnOpts = { ...tab.respawnOpts, conversationId: opts.conversationId }
    }
    const live = tab.proc && !tab.proc.ended
    if (live || opts.respawnOpts) {
      const started = await respawnTab(
        tab,
        { ...(opts.respawnOpts ?? tab.respawnOpts), conversationId: opts.conversationId },
        {
          between: record
        }
      )
      if (!opts.respawnOpts) await startedInfo(tab, started)
      return
    }
    await record()
  }

  /** This side of the never-two-processes guard (`live-conversations.ts`). */
  registerConversationHolder('chat', {
    isLive: (taskId, conversationId) => {
      for (const tab of tabs.values()) {
        if (
          !tab.closed &&
          tab.taskId === taskId &&
          tab.sessionId === conversationId &&
          tab.proc &&
          !tab.proc.ended
        ) {
          return true
        }
      }
      return false
    },
    release: (taskId, conversationId) => releaseChatConversation(taskId, conversationId)
  })

  /**
   * The conversation a tab runs, once the CLI has it (a pending fork or a fresh
   * id nobody used yet has none to hand over).
   */
  function confirmedConversation(tabId: string): string | null {
    const tab = tabs.get(tabId)
    if (!tab || tab.closed || !tab.sessionConfirmed || tab.pendingFork) return null
    return tab.sessionId
  }

  /** How long a release waits for a stopped chat process to exit. */
  const RELEASE_EXIT_TIMEOUT_MS = 5000

  /**
   * The conversation moves to the terminal: every chat tab of this task running
   * it stops, and its exit is awaited — two processes never run one conversation
   * (plan 3.10). The tab goes (its history stays saved; it reloads on reopen).
   */
  async function releaseChatConversation(taskId: string, conversationId: string): Promise<void> {
    const waits: Array<Promise<unknown>> = []
    for (const [tabId, tab] of [...tabs]) {
      if (tab.taskId !== taskId || tab.sessionId !== conversationId) continue
      const proc = tab.proc
      const flushed = removeSession(tabId)
      if (proc && !proc.ended) {
        waits.push(
          Promise.race([
            proc.exited,
            new Promise((r) => setTimeout(r, RELEASE_EXIT_TIMEOUT_MS).unref?.())
          ]).then(() => {
            if (!proc.ended)
              throw new ChatTransportError(
                'Chat process exit is unconfirmed; cannot release this conversation'
              )
          })
        )
      }
      waits.push(flushed)
    }
    await Promise.all(waits)
  }

  // ---- edit & resend, rewind, code rewind (plan 3.3) ----

  /** How long a rewind request may take (it may restore many files). */
  const REWIND_TIMEOUT_MS = 30_000

  /**
   * Which messages the conversation still holds, oldest first: the tab's user
   * messages with an id, minus what Stop took back, what a rewind dropped, what a
   * fork left behind, and everything before a switch. A failed message never
   * reached it.
   */
  function activeUserMessages(
    tab: ChatTab,
    events: readonly BufferedEvent[]
  ): Array<{ id: string; text: string }> {
    const active: Array<{ id: string; text: string }> = []
    // What the conversation held before the last fork (a refused fork restores it).
    let beforeFork: Array<{ id: string; text: string }> | null = null
    for (const { event: e } of events) {
      if (e.kind === 'user-message' && e.id) {
        if (tab.outbox.state(e.id) !== 'failed') active.push({ id: e.id, text: e.text })
      } else if (e.kind === 'user-message-popped' && e.id) {
        const at = active.findIndex((m) => m.id === e.id)
        if (at >= 0) active.splice(at, 1)
      } else if (e.kind === 'conversation-branch') {
        const at = e.messageId ? active.findIndex((m) => m.id === e.messageId) : -1
        if (e.reason === 'switched') active.length = 0
        else if (e.reason === 'rewound' && at >= 0) active.length = at
        else if (e.reason === 'forked' && at >= 0) {
          beforeFork = active.slice()
          active.length = at + 1
        } else if (e.reason === 'fork-failed' && beforeFork) {
          active.splice(0, active.length, ...beforeFork)
          beforeFork = null
        }
      }
    }
    return active
  }

  /**
   * The user message a rewind acts on: `before` — the message itself (it and what
   * follows go); `after` — the next one (this message and its answer stay).
   */
  async function rewindTarget(
    tab: ChatTab,
    messageId: string,
    scope: RewindScope
  ): Promise<string> {
    const active = activeUserMessages(tab, await tab.log.readRecent())
    const at = active.findIndex((m) => m.id === messageId)
    if (at < 0) {
      throw new ChatTransportError('That message is not in the conversation any more.')
    }
    if (scope === 'before') return messageId
    const next = active[at + 1]
    if (!next) throw new ChatTransportError('There is nothing after that message to rewind.')
    return next.id
  }

  /**
   * Where a fork from `messageId` ends: the last main-chain assistant record of
   * that message's turn (`--resume-session-at`). Null: the turn has no answer.
   */
  /** Validate a side discussion's branch point without interrupting its parent. */
  async function threadForkSource(
    tabId: string,
    messageId: string
  ): Promise<{ fromSessionId: string; atMessageUuid: string }> {
    const tab = requireTab(tabId)
    const conversationId = tab.sessionId
    // Including history outside the cache, read a page at a time: kept are only the
    // events that decide which messages the conversation holds, and the answer.
    const decisive: BufferedEvent[] = []
    const answerScan = new ForkPointScan(messageId, tab.backend.forkAt === 'message')
    for await (const page of tab.log.pages(-1)) {
      for (const entry of page) {
        const kind = entry.event.kind
        if (
          kind === 'user-message' ||
          kind === 'user-message-popped' ||
          kind === 'conversation-branch'
        )
          decisive.push(entry)
        answerScan.add(entry.event)
      }
    }
    if (requireTab(tabId) !== tab || tab.sessionId !== conversationId)
      throw new ChatTransportError('The source conversation changed. Select the answer again.')
    if (!tab.sessionConfirmed || tab.pendingFork)
      throw new ChatTransportError('The source conversation is not ready to fork.')
    if (!activeUserMessages(tab, decisive).some((message) => message.id === messageId))
      throw new ChatTransportError('That message is not in the current conversation.')
    const answer = answerScan.at
    if (!answer) throw new ChatTransportError('Wait for the answer before starting a thread.')
    return {
      fromSessionId: tab.sessionId,
      atMessageUuid: tab.backend.forkAt === 'message' ? messageId : answer
    }
  }

  /**
   * Fork the conversation from a past message, in this tab (plan 3.3) — the TUI's
   * branch. The new conversation holds everything up to the end of that
   * message's turn: the CLI copies it (`--resume S --resume-session-at A
   * --fork-session --session-id N`) and never writes the original, which stays in
   * Sessions. A running turn is stopped first. What came after the message stays
   * in the timeline, folded behind the saved `forked` marker. The fork is the
   * tab's conversation at once; the task records it (`slay-spawned-fork`) when the
   * CLI reports it. A refused fork brings the tab back (`onForkFailure`).
   */
  async function forkTab(
    tabId: string,
    opts: { messageId: string; respawnOpts: () => Promise<CreateChatOpts> }
  ): Promise<{ conversationId: string; fromConversationId: string }> {
    const tab = requireTab(tabId)
    await flushEvents(tab)
    if (!activeUserMessages(tab, await tab.log.readRecent()).some((m) => m.id === opts.messageId)) {
      throw new ChatTransportError('That message is not in the conversation any more.')
    }
    if (turnInFlight(tab)) {
      await stopTurn(tabId, { restorePrompt: false, respawnOpts: opts.respawnOpts })
    }
    // A CLI forking at a user message (Codex: through its turn) needs only an answer.
    const forkAtMessage = tab.backend.forkAt === 'message'
    const scan = new ForkPointScan(opts.messageId, forkAtMessage)
    for (const { event } of await tab.log.readRecent()) scan.add(event)
    const at = scan.at && (forkAtMessage ? opts.messageId : scan.at)
    if (!at)
      throw new ChatTransportError(
        `${tab.backend.displayName} has not answered that message: there is nothing to fork yet.`
      )
    if (tab.pendingFork || !tab.sessionConfirmed) {
      throw new ChatTransportError('Send a message in this conversation before forking it again.')
    }
    const from = tab.sessionId
    const id = randomUUID()
    const next = await opts.respawnOpts()
    await respawnTab(
      tab,
      { ...next, conversationId: null },
      {
        between: () => {
          tab.pendingFork = { fromSessionId: from, atMessageUuid: at }
          tab.sessionId = id
          tab.sessionConfirmed = false
          routeHostEvent(tab, {
            kind: 'conversation-branch',
            reason: 'forked',
            messageId: opts.messageId,
            conversationId: id,
            fromConversationId: from,
            atMessageUuid: at
          })
        }
      }
    )
    return { conversationId: id, fromConversationId: from }
  }

  /** A turn is running or parked on a prompt. */
  function turnInFlight(tab: ChatTab): boolean {
    return tab.terminalState === 'running' || tab.pendingPrompts.size > 0
  }

  function requireTab(tabId: string): ChatTab {
    const tab = tabs.get(tabId)
    if (!tab || tab.closed) throw new ChatTransportError(`No chat session for tab ${tabId}`)
    return tab
  }

  /** The live process with a control channel, starting one if needed. */
  async function controllableProcess(tab: ChatTab): Promise<ChatProcess> {
    await ensureSpawned(tab.tabId)
    const proc = liveProcess(tab.tabId)
    if (!proc?.driver.applyControl)
      throw new ChatTransportError(`${tab.backend.displayName} is not running.`)
    return proc
  }

  function toPreview(payload: Record<string, unknown> | null): RewindFilesPreview {
    const files = Array.isArray(payload?.filesChanged)
      ? payload.filesChanged.filter((f): f is string => typeof f === 'string')
      : []
    return {
      canRewind: payload?.canRewind === true,
      filesChanged: files,
      insertions: typeof payload?.insertions === 'number' ? payload.insertions : 0,
      deletions: typeof payload?.deletions === 'number' ? payload.deletions : 0,
      ...(typeof payload?.error === 'string' ? { error: payload.error } : {})
    }
  }

  /**
   * What restoring the files would change (`rewind_files` dry run) for a message:
   * `before` = to just before it, `after` = to just after its turn.
   */
  async function previewRewind(
    tabId: string,
    opts: { messageId: string; scope: RewindScope }
  ): Promise<RewindFilesPreview> {
    const tab = requireTab(tabId)
    const target = await rewindTarget(tab, opts.messageId, opts.scope)
    const proc = await controllableProcess(tab)
    return toPreview(
      controlPayload(
        await proc.driver.applyControl!(
          { subtype: 'rewind_files', user_message_id: target, dry_run: true },
          REWIND_TIMEOUT_MS
        )
      )
    )
  }

  /**
   * Rewind the conversation and/or the files to a message (plan 3.3), live — the
   * process stays. `before` (edit & resend): the message and everything after it
   * go, its text comes back to edit. `after` (rewind to here): the message and its
   * answer stay, everything after goes. Files are restored first (the checkpoint
   * is keyed by the message the conversation is about to forget), then the
   * conversation. A running turn is stopped first. The timeline keeps everything,
   * folded behind the saved `conversation-branch` marker.
   */
  async function rewindTab(
    tabId: string,
    opts: {
      messageId: string
      scope: RewindScope
      conversation: boolean
      files: boolean
      respawnOpts: () => Promise<CreateChatOpts>
    }
  ): Promise<RewindResult> {
    const tab = requireTab(tabId)
    await flushEvents(tab)
    const target = await rewindTarget(tab, opts.messageId, opts.scope)
    if (turnInFlight(tab)) {
      await stopTurn(tabId, { restorePrompt: false, respawnOpts: opts.respawnOpts })
    }
    let proc = await controllableProcess(tab)

    let files: RewindResult['files'] = null
    if (opts.files) {
      const preview = toPreview(
        controlPayload(
          await proc.driver.applyControl!(
            { subtype: 'rewind_files', user_message_id: target, dry_run: true },
            REWIND_TIMEOUT_MS
          )
        )
      )
      if (!preview.canRewind) {
        files = { restored: false, filesChanged: [], error: preview.error ?? 'No file checkpoint.' }
      } else {
        const done = controlPayload(
          await proc.driver.applyControl!(
            { subtype: 'rewind_files', user_message_id: target },
            REWIND_TIMEOUT_MS
          )
        )
        files =
          done?.canRewind === true
            ? { restored: true, filesChanged: preview.filesChanged }
            : {
                restored: false,
                filesChanged: [],
                error: typeof done?.error === 'string' ? done.error : 'The files were not restored.'
              }
      }
    }

    let prefillText: string | null = null
    if (opts.conversation) {
      proc = await controllableProcess(tab)
      const done = controlPayload(
        await proc.driver.applyControl!(
          { subtype: 'rewind_conversation', target_message_uuid: target },
          REWIND_TIMEOUT_MS
        )
      )
      if (done?.rewound !== true) {
        throw new ChatTransportError(
          `${tab.backend.displayName} could not rewind the conversation: ${typeof done?.error === 'string' ? done.error : 'refused'}`
        )
      }
      if (opts.scope === 'before' && typeof done.prefillText === 'string')
        prefillText = done.prefillText
      await routeHostEvent(tab, {
        kind: 'conversation-branch',
        reason: 'rewound',
        messageId: target
      })
    }
    if (files?.restored) {
      const n = files.filesChanged.length
      await routeHostEvent(tab, {
        kind: 'notice',
        id: randomUUID(),
        level: 'info',
        code: 'files-rewound',
        text: `Restored ${n} ${n === 1 ? 'file' : 'files'} from Claude Code's checkpoints. Changes made by shell commands are not restored.`,
        detail: { files: files.filesChanged }
      })
    }
    return { prefillText, files }
  }

  /**
   * Scan a seeded buffer's tail to detect an unfinished turn — the last
   * stateful event is a turn-starter (user-message/tool-call) with
   * no subsequent terminal marker (result/process-exit/interrupted/
   * user-message-popped). Used by hydrateSession to keep the renderer's
   * userMessagesSent/resultCount balance honest after a restore: without a
   * synthetic interrupted, inFlight would stay true forever even though the
   * fresh subprocess (post --resume) sits idle waiting for input.
   *
   * `turn-init` is deliberately NOT a turn-starter here: Codex emits a synthetic
   * one at handshake, so a buffer whose tail is `turn-init` (session spawned,
   * no message ever sent) is idle, not mid-turn. A real unfinished turn still
   * tails with `user-message`/`tool-call`, which always precede `turn-init`.
   */
  /** The CLI's end of a turn the user interrupted (Stop, or the TUI's plain "No"). */
  function isAbortedResult(event: ResultEvent): boolean {
    return typeof event.terminalReason === 'string' && event.terminalReason.startsWith('aborted')
  }

  function isProgressEventKind(kind: AgentEvent['kind']): boolean {
    switch (kind) {
      case 'assistant-text':
      case 'assistant-thinking':
      case 'tool-call':
      case 'tool-result':
      case 'result':
      case 'sub-agent':
      case 'command-task':
      case 'interrupted':
      case 'stderr':
      case 'api-retry':
      case 'rate-limit':
      case 'stream-message-start':
      case 'stream-block-start':
      case 'stream-block-delta':
      case 'stream-block-stop':
      case 'stream-message-stop':
      case 'agent-plan':
        return true
      default:
        return false
    }
  }

  function kill(tabId: string): void {
    assertCapturedControlGeneration()
    const tab = tabs.get(tabId)
    if (!tab) return
    if (tab.ended) return
    const proc = tab.proc
    // Hibernated (no process, conversation kept): shutting it down ends the session
    // the way a stopped process ends it — `stopped`, "Session ended", no resume on
    // open. Without this the tab kept reading 💤 and resumed on the next open.
    if (tab.hibernated && (!proc || proc.ended)) {
      tab.hibernated = false
      tab.ended = true
      clearWatchdog(tab)
      try {
        agentStateRecorder?.(tab.tabId, 'stopped')
      } catch (err) {
        console.error('[chat-transport] agent state (stopped) write failed:', err)
      }
      void routeHostEvent(tab, { kind: 'process-exit', code: null, signal: 'SIGTERM' })
      deps.broadcastExit(tab.tabId, tab.sessionId, null, 'SIGTERM')
      deps.userInputTracker.clear(stateKey(tab))
      transitionState(tab, 'dead')
      publishState(tab)
      return
    }
    // Pre-spawn skeleton (no process): mark ended so subsequent operations short-
    // circuit, but no process to signal — nothing ran, the state stays as it is.
    if (!proc || proc.ended) {
      tab.ended = true
      return
    }
    processEnded(tab)
    proc.kill('SIGTERM')
    const t = setTimeout(() => {
      if (!proc.ended) proc.kill('SIGKILL')
    }, 2000)
    t.unref?.()
    // The stop is certain (SIGKILL follows), so the tab reads `dead` now — not
    // after the CLI's own shutdown (~0.8 s for Claude Code). transitionState
    // keeps it there until the exit (see its stopping-process guard).
    transitionState(tab, 'dead')
  }

  /**
   * Remove the session entirely (tab close, reset). Its process stops (nothing it
   * still says counts); the returned promise resolves once the tab's last events
   * are written, and a later hydrate of the same tab waits for that.
   */
  // ---- Folder moves (the task's worktree linked or unlinked) ----

  /**
   * The chat can leave its folder now: no live process, the folder is gone (it
   * cannot work there anyway), or nothing runs that a new process would kill —
   * the same quiet idle-close waits for (`idleForHibernation`): no turn, prompt,
   * pending write, background sub-agent or background command.
   */
  function readyToMove(tab: ChatTab): boolean {
    if (tab.closing || tab.closed) return false
    const proc = tab.proc
    if (!proc || proc.ended || tab.hibernated) return true
    if (!isChatFolder(tab.cwd)) return true
    return idleForHibernation(tab)
  }

  /** What replacing the process now would end. */
  function stoppedByMove(tab: ChatTab): SessionMoveStopped | undefined {
    if (!tab.proc || tab.proc.ended) return undefined
    const { subAgents, jobs, schedules } = tab.work.counts()
    const stopped: SessionMoveStopped = {
      ...(turnOpen(tab) ? { turn: true as const } : {}),
      ...(subAgents > 0 ? { subAgents } : {}),
      ...(jobs > 0 ? { jobs } : {}),
      ...(schedules > 0 ? { schedules } : {})
    }
    return Object.keys(stopped).length > 0 ? stopped : undefined
  }

  function deferMove(tab: ChatTab, opts: CreateChatOpts): void {
    const before = tab.pendingMove?.cwd
    tab.pendingMove = opts
    if (before === opts.cwd) return
    void routeHostEvent(tab, {
      kind: 'session-move',
      phase: 'pending',
      from: tab.cwd,
      to: opts.cwd
    })
    diagnostic(tab, 'info', 'chat.move_deferred', 'folder move waits for running work', {
      ...tab.work.counts(),
      turnOpen: turnOpen(tab)
    })
  }

  function cancelPendingMove(tab: ChatTab): void {
    const to = tab.pendingMove?.cwd
    tab.pendingMove = null
    if (to === undefined) return
    void routeHostEvent(tab, { kind: 'session-move', phase: 'cancelled', from: tab.cwd, to })
  }

  /**
   * Replace the tab's process by one in `opts.cwd`, resuming the conversation:
   * the tab is closed and opened again there (its history carries over). A live
   * agent is started again at once, as it ran before the move.
   */
  async function moveTab(
    tab: ChatTab,
    opts: CreateChatOpts,
    stopped: SessionMoveStopped | undefined
  ): Promise<ChatSessionInfo> {
    const wasLive = !!tab.proc && !tab.proc.ended && !tab.hibernated
    tab.pendingMove = null
    if (stopped)
      diagnostic(tab, 'warn', 'chat.move_stopped_work', 'folder move stopped running work', {
        ...stopped
      })
    // Recorded by the instance that moves (its removal flushes it): the next one
    // opens on a history whose move is done, not waiting.
    void routeHostEvent(tab, {
      kind: 'session-move',
      phase: 'moved',
      from: tab.cwd,
      to: opts.cwd,
      ...(stopped ? { stopped } : {})
    })
    await removeSession(tab.tabId)
    const info = await hydrateSession(opts)
    return wasLive ? ensureSpawned(opts.tabId) : info
  }

  /** Tabs whose waiting move is already being checked (one check at a time). */
  const moveChecks = new WeakSet<ChatTab>()

  /**
   * A move waits: check, once the current publication settled, whether the tab
   * went quiet, and move it then. Called on every state publication, which every
   * end of a turn, prompt, sub-agent or command goes through.
   */
  function schedulePendingMove(tab: ChatTab): void {
    if (moveChecks.has(tab)) return
    moveChecks.add(tab)
    setImmediate(() => {
      moveChecks.delete(tab)
      const opts = tab.pendingMove
      if (!opts || tabs.get(tab.tabId) !== tab || !readyToMove(tab)) return
      moveTab(tab, opts, stoppedByMove(tab)).catch((error: unknown) =>
        console.error('[chat-transport] folder move failed:', error)
      )
    })
  }

  /** "Move now": leave the folder at once, ending what still runs there. */
  async function moveSessionNow(tabId: string): Promise<ChatSessionInfo> {
    assertCapturedControlGeneration()
    const tab = tabs.get(tabId)
    const opts = tab?.pendingMove
    if (!tab || !opts) throw new ChatTransportError('No folder move is waiting')
    return moveTab(tab, opts, stoppedByMove(tab))
  }

  function removeSession(tabId: string): Promise<void> {
    assertCapturedControlGeneration()
    const tab = tabs.get(tabId)
    if (!tab) {
      const pending = closing.get(tabId)
      if (!pending) return Promise.resolve()
      return pending.failed ? finishRemoval(pending.tab, true) : pending.work
    }
    tab.shadow?.close()
    tab.work.clear()
    tab.hibernated = false
    transitionState(tab, 'dead')
    deps.userInputTracker.clear(stateKey(tab))
    tabs.delete(tabId)
    tab.closing = true
    clearWatchdog(tab)
    tab.outbox.dispose()
    const proc = tab.proc
    if (proc) proc.retiring = true
    return finishRemoval(tab, false)
  }

  function finishRemoval(tab: ChatTab, retryClose: boolean): Promise<void> {
    const tabId = tab.tabId,
      proc = tab.proc
    const ending = { tab, work: Promise.resolve(), failed: false }
    const flushed = (async () => {
      if (proc && !proc.ended) {
        const outcome = await proc.stop(2000, 2000)
        await proc.settleExit(retryClose)
        if (outcome === 'abandoned')
          throw new ChatTransportError(
            'Process exit is unconfirmed; chat history cannot close safely.'
          )
      }
      // Startup failure may already be terminal while its anonymous file is
      // still closing. Erasure/replacement must retain that physical lifetime.
      await proc?.settleExit(retryClose)
      tab.closed = true
      await flushEvents(tab)
    })().finally(() => tab.projection.then((p) => p?.close()).catch(() => undefined))
    ending.work = flushed
    closing.set(tabId, ending)
    void flushed.then(
      () => {
        if (closing.get(tabId) === ending) closing.delete(tabId)
      },
      () => {
        // Retain ownership and the rejected barrier. An explicit remove/erase
        // retries this same generation; hydrate cannot step past a live FD.
        ending.failed = true
      }
    )
    void flushed.catch(() => undefined)
    return flushed
  }
  /** Provider identity changes wait for the old process (including an admitted
   * spawn) to exit, retaining final output before the log is flushed/closed. */
  async function quiesceSession(tabId: string): Promise<void> {
    const tab = tabs.get(tabId)
    if (!tab) return removeSession(tabId)
    tab.outbox.dispose()
    const stop = async () => {
      const result = await shutdownSession(tab, {
        termGraceMs: DEFAULT_SHUTDOWN_TERM_GRACE_MS,
        hardTimeoutMs: DEFAULT_SHUTDOWN_HARD_TIMEOUT_MS
      })
      if (!result.exited)
        throw new ChatTransportError(
          'Previous provider has not confirmed exit; retry the provider change.'
        )
    }
    await stop()
    await inFlightSpawns.get(tabId)?.catch(() => undefined)
    if (tab.proc && !tab.proc.ended) await stop()
    await removeSession(tabId)
  }

  /**
   * A tab's projection being opened by its hydrate: from its checkpoint when one
   * fits, else to rebuild (null: none, or it failed — clients open from the events).
   */
  function projectionFailed(tabId: string, err: unknown): null {
    console.error(`[chat-transport] timeline projection of ${tabId} failed to open:`, err)
    return null
  }
  async function beginProjection(
    tabId: string,
    mode: string,
    lastSeq: number
  ): Promise<Awaited<ReturnType<BeginTimelineProjection>> | null> {
    const store = deps.timelineStore?.(tabId)
    if (!store) return null
    return (deps.beginTimelineProjection ?? TimelineProjection.begin)({
      store,
      lastSeq,
      agentStartedTurns: chatCapabilitiesForMode(mode).agentStartedTurns
    }).then(
      (begun) => begun,
      (err: unknown) => projectionFailed(tabId, err)
    )
  }

  function feedProjection(
    tabId: string,
    projection: TimelineProjectionHandle,
    page: readonly BufferedEvent[]
  ): Promise<TimelineProjectionHandle | null> {
    return projection.feed(page).then(
      () => projection,
      async (err: unknown) => {
        await projection.close().catch(() => undefined)
        return projectionFailed(tabId, err)
      }
    )
  }
  function finishProjection(
    tabId: string,
    projection: TimelineProjectionHandle
  ): Promise<TimelineProjectionHandle | null> {
    return projection.finish().then(
      () => projection,
      async (err: unknown) => {
        await projection.close().catch(() => undefined)
        return projectionFailed(tabId, err)
      }
    )
  }

  async function openTimeline(
    tabId: string,
    clientVersion: string
  ): Promise<ChatTimelineOpenResult> {
    const started = performance.now()
    const tab = tabs.get(tabId)
    if (!tab) return { kind: 'full', replayRequired: true }
    const full = (reason: string, replayRequired = true): ChatTimelineFullOpen => {
      diagnostic(tab, 'info', 'chat.open_timeline', 'chat open timeline timing', {
        paged: false,
        fullBecause: reason,
        ms: Math.round(performance.now() - started)
      })
      return replayRequired ? { kind: 'full', replayRequired: true } : { kind: 'full' }
    }
    const display = parseToolPreviewVersion(TIMELINE_PROJECTION_VERSION, clientVersion)
    const compact = display !== null
    if (!compact && clientVersion !== TIMELINE_PROJECTION_VERSION) {
      // Another projection version requires replay. Unknown flags on a compatible
      // version can still be retried with simpler previews.
      return full(
        'full-client-version',
        !clientVersion.startsWith(`${TIMELINE_PROJECTION_VERSION}+`)
      )
    }
    await flushEvents(tab)
    const projection = await tab.projection
    if (!projection?.usable) return full('full-no-projection')
    // The snapshot waits for every projection step queued before it; the events
    // saved meanwhile follow it — within ONE history page (a busy chat can save MBs
    // while it waits). More than a page: a fresh snapshot covers them (it waits for
    // their steps). A tail that keeps outrunning it: the client opens from the
    // events instead (`full`, paged replay).
    for (let attempt = 0; attempt < OPEN_TIMELINE_ATTEMPTS; attempt++) {
      let snapshot: TimelineOpen
      try {
        snapshot = await projection.openSnapshot(
          compact ? tab.statusEpoch : undefined,
          display ?? undefined
        )
      } catch {
        return full('full-projection-failed')
      }
      // Drain the accepted tail outside the history turn that reads its page.
      await flushEvents(tab)
      const tail = await tab.log.readPage(snapshot.seq)
      if (tail.hasMore) continue
      diagnostic(tab, 'info', 'chat.open_timeline', 'chat open timeline timing', {
        paged: true,
        ms: Math.round(performance.now() - started),
        attempts: attempt + 1,
        stateChars: snapshot.state.length,
        summaries: snapshot.summaries.length,
        tailEvents: tail.events.length
      })
      // Taken in the same turn the saved events end (only microtasks between), so
      // the live part follows exactly the newest of them.
      return {
        kind: 'paged',
        snapshot: display?.packedOpen ? packTimelineOpen(snapshot) : snapshot,
        events: tail.events,
        live: { afterSeq: tab.log.lastSeq, liveSeq: tab.liveSeq, events: tab.splitter.snapshot() }
      }
    }
    return full('full-tail-outran')
  }

  /**
   * Rows of sealed pages as of a client's newest event (`expired`: open again).
   * `startRow`: answered by row slices from that row (`next`: ask from there).
   */
  async function timelinePages(
    tabId: string,
    pages: number[],
    asOfSeq: number,
    epoch: number,
    startRow?: number,
    toolPreviews?: boolean | ChatHistoryDisplay
  ): Promise<TimelinePagesResult> {
    const started = performance.now()
    const tab = tabs.get(tabId)
    const projection = await tab?.projection
    if (!tab || !projection) return { expired: true }
    const res = await projection.pagesAsOf(
      pages,
      asOfSeq,
      epoch,
      startRow,
      toolPreviews ? tab.statusEpoch : undefined,
      typeof toolPreviews === 'object' ? toolPreviews : undefined
    )
    diagnostic(tab, 'info', 'chat.open_pages', 'chat history pages timing', {
      ms: Math.round(performance.now() - started),
      asked: pages.length,
      expired: res.expired,
      ...(res.expired
        ? {}
        : {
            answered: res.pages.length,
            rows: res.pages.reduce((n, p) => n + p.rows.length, 0),
            omitted: res.omitted?.length ?? 0
          })
    })
    return res
  }

  async function toolDetail(
    tabId: string,
    ref: ChatRowDetailRef,
    offset: number,
    revision?: string
  ): Promise<ChatToolDetailChunk> {
    const tab = tabs.get(tabId)
    if (!tab || tab.statusEpoch !== ref.instance) return null
    await flushEvents(tab)
    const projection = await tab.projection
    if (!projection || tabs.get(tabId) !== tab) return null
    const chunk = await projection.toolDetail(ref, offset, revision)
    return tabs.get(tabId) === tab ? chunk : null
  }

  /** Sealed pages that may hold `query` (the client checks the rows it loads). */
  async function searchTimeline(
    tabId: string,
    query: string,
    caseSensitive?: boolean
  ): Promise<number[] | ChatToolSearchResult> {
    const projection = await tabs.get(tabId)?.projection
    if (caseSensitive === undefined) return projection ? projection.searchPages(query) : []
    return projection
      ? projection.searchToolMatches(query, caseSensitive)
      : { pages: [], toolUseIds: [] }
  }

  /** The CACHED saved events after `afterSeq` (the newest ones; in-process checks). */
  function getEventBufferSince(tabId: string, afterSeq: number): BufferedEvent[] {
    const tab = tabs.get(tabId)
    if (!tab) return []
    return tab.log.since(afterSeq)
  }

  function readRecentEvents(tabId: string): Promise<readonly BufferedEvent[]> {
    return tabs.get(tabId)?.log.readRecent() ?? Promise.resolve([])
  }

  /**
   * EVERY saved event after `afterSeq` (read back page by page). Whole-history
   * callers only (older hubs / clients): new reads take {@link readEventPage}.
   */
  async function readEventsSince(tabId: string, afterSeq: number): Promise<BufferedEvent[]> {
    const tab = tabs.get(tabId)
    if (!tab) return []
    await flushEvents(tab)
    return tab.log.readSince(afterSeq)
  }

  /** ONE page of the saved events after `afterSeq` (`hasMore`: read on after its last). */
  async function readEventPage(
    tabId: string,
    afterSeq: number,
    budget?: ChatHistoryPageBudget
  ): Promise<ChatEventPage> {
    const tab = tabs.get(tabId)
    if (!tab) return { events: [], hasMore: false }
    await flushEvents(tab)
    return tab.log.readPage(afterSeq, budget)
  }

  /**
   * ONE page of a replay: saved events after `afterSeq`; the last page (no more)
   * also carries what streams right now, taken in the same tick its saved events
   * end — a client reading every page gets exactly what {@link getReplay} answers.
   */
  async function getReplayPage(
    tabId: string,
    afterSeq: number,
    budget?: ChatHistoryPageBudget
  ): Promise<ChatReplayPage> {
    const tab = tabs.get(tabId)
    if (!tab) return { events: [], hasMore: false, live: { afterSeq: -1, liveSeq: 0, events: [] } }
    await flushEvents(tab)
    const page = await tab.log.readPage(afterSeq, budget)
    if (page.hasMore) return { events: page.events, hasMore: true }
    return {
      events: page.events,
      hasMore: false,
      live: { afterSeq: tab.log.lastSeq, liveSeq: tab.liveSeq, events: tab.splitter.snapshot() }
    }
  }

  /**
   * One consistent snapshot: EVERY saved event after `afterSeq` (the history
   * older than the in-memory cache is read back from the store), and the blocks
   * still streaming (live-only, so not in the history) — a reload mid-reply keeps
   * the partial text. The live part is taken in the same tick the saved events
   * end, so it follows exactly the newest of them.
   */
  async function getReplay(tabId: string, afterSeq: number): Promise<ChatReplay> {
    const tab = tabs.get(tabId)
    if (!tab) return { events: [], live: { afterSeq: -1, liveSeq: 0, events: [] } }
    await flushEvents(tab)
    const events = await tab.log.readSince(afterSeq)
    return {
      events,
      live: { afterSeq: tab.log.lastSeq, liveSeq: tab.liveSeq, events: tab.splitter.snapshot() }
    }
  }

  function getSessionInfo(tabId: string): ChatSessionInfo | null {
    const captured = controlContinuation.getStore()
    const tab =
      tabs.get(tabId) ??
      (captured?.group.removed && captured.tab.tabId === tabId ? captured.tab : undefined)
    return tab
      ? captured?.group.removed
        ? { ...toInfo(tab), ended: true, pid: null }
        : toInfo(tab)
      : null
  }

  function toInfo(tab: ChatTab): ChatSessionInfo {
    return {
      ...(tab.proc && !tab.proc.ended ? { spawnId: tab.proc.spawnId } : {}),
      sessionId: tab.sessionId,
      tabId: tab.tabId,
      taskId: tab.taskId,
      mode: tab.mode,
      cwd: tab.cwd,
      pid: tab.proc && !tab.proc.ended ? tab.proc.pid : null,
      startedAt: tab.startedAt,
      ended: tab.ended,
      ...(tab.storageFailed ? { storageUnavailable: true } : {}),
      ...(tab.hibernated ? { hibernated: true as const } : {}),
      ...(tab.pendingMove ? { pendingCwd: tab.pendingMove.cwd } : {}),
      chatMode: tab.chatMode,
      chatModel: tab.chatModel,
      chatEffort: tab.chatEffort,
      chatCollaboration: tab.chatCollaboration,
      chatFastMode: tab.chatFastMode
    }
  }

  /** Kill all sessions (app shutdown). */
  function killAll(): void {
    for (const tabId of tabs.keys()) kill(tabId)
  }

  function toErrorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err)
  }

  function forceFinalizeForShutdown(tab: ChatTab): void {
    processEnded(tab)
    clearWatchdog(tab)
    tab.ended = true
    const proc = tab.proc
    if (proc && !proc.ended) {
      proc.replaced = true
      proc.reap(null, 'SIGKILL')
    }
    transitionState(tab, 'dead')
    deps.userInputTracker.clear(stateKey(tab))
  }

  function shutdownSession(
    tab: ChatTab,
    opts: Required<ShutdownOptions>
  ): Promise<{
    id: string
    exited: boolean
    killed: boolean
    timedOut: boolean
    errors: TransportShutdownResult['errors']
  }> {
    return new Promise((resolve) => {
      const errors: TransportShutdownResult['errors'] = []
      const proc = tab.proc
      const id = tab.tabId
      if (!proc || proc.ended) {
        forceFinalizeForShutdown(tab)
        resolve({ id, exited: true, killed: false, timedOut: false, errors })
        return
      }

      let settled = false
      let killed = false
      let termTimer: ReturnType<typeof setTimeout> | null = null
      let hardTimer: ReturnType<typeof setTimeout> | null = null

      const cleanup = (): void => {
        if (termTimer) clearTimeout(termTimer)
        if (hardTimer) clearTimeout(hardTimer)
      }
      const settle = (timedOut: boolean): void => {
        if (settled) return
        settled = true
        cleanup()
        if (timedOut) forceFinalizeForShutdown(tab)
        resolve({ id, exited: !timedOut, killed, timedOut, errors })
      }
      const recordError = (phase: string, err: unknown): void => {
        errors.push({ id, phase, message: toErrorMessage(err) })
      }
      void proc.physicalExit.then(() => settle(false))
      clearWatchdog(tab)
      try {
        proc.handle.kill('SIGTERM')
      } catch (err) {
        recordError('sigterm', err)
      }
      termTimer = setTimeout(() => {
        killed = true
        try {
          proc.handle.kill('SIGKILL')
        } catch (err) {
          recordError('sigkill', err)
        }
      }, opts.termGraceMs)
      termTimer.unref?.()
      hardTimer = setTimeout(() => settle(true), opts.hardTimeoutMs)
      hardTimer.unref?.()
    })
  }

  async function shutdownAll(options: ShutdownOptions = {}): Promise<TransportShutdownResult> {
    setShuttingDown(true)
    const opts: Required<ShutdownOptions> = {
      termGraceMs: options.termGraceMs ?? DEFAULT_SHUTDOWN_TERM_GRACE_MS,
      hardTimeoutMs: options.hardTimeoutMs ?? DEFAULT_SHUTDOWN_HARD_TIMEOUT_MS
    }
    const targets = Array.from(tabs.values()).filter((tab) => !tab.ended)
    const results = await Promise.all(targets.map((tab) => shutdownSession(tab, opts)))
    // Captures and derived pages can still be writing after the child exits.
    await Promise.all(
      Array.from(tabs.values()).map((tab) =>
        tab.workspaceTracker?.finish(tab.gen, 'Computer shut down before the turn completed.')
      )
    )
    // Drain accepted commits/publications before closing their derived projections.
    await Promise.all([
      ...Array.from(tabs.values()).map((tab) =>
        (async () => {
          await tab.proc?.exited
          await flushEvents(tab)
        })().finally(() => tab.projection.then((p) => p?.close()))
      ),
      ...[...closing.keys()].map(removeSession)
    ])
    return {
      total: results.length,
      exited: results.filter((r) => r.exited).length,
      killed: results.filter((r) => r.killed).length,
      timedOut: results.filter((r) => r.timedOut).length,
      errors: results.flatMap((r) => r.errors)
    }
  }

  /** Kill every live chat session bound to a given taskId. Mirrors
   *  `killPtysByTaskId` for chat transports — invoked when a task reaches a
   *  terminal status (e.g. `done`) so the agent panel can't keep showing it. */
  function killByTaskId(taskId: string): void {
    for (const [tabId, tab] of tabs) {
      if (tab.taskId === taskId && !tab.ended) kill(tabId)
    }
  }

  // ChatSessionStateEntry is exported from `../shared/types` so renderer + api types can reference it.

  /**
   * Snapshot of all live (non-ended) chat sessions, keyed by the broadcast-format
   * sessionId. Used by the session registry so renderer reload can rehydrate
   * chat-tab state — pty-manager's listPtys is blind to chat sessions.
   */
  function listChatSessions(): ChatSessionStateEntry[] {
    const result: ChatSessionStateEntry[] = []
    for (const tab of tabs.values()) {
      if (tab.ended) continue
      // Skip lazy hydrate-only skeletons — they advertise no live process.
      const state = tab.reportedState
      if (state === 'not-spawned') continue
      result.push({
        sessionId: stateKey(tab),
        taskId: tab.taskId,
        mode: tab.mode,
        lastOutputTime: tab.lastOutputTime,
        state,
        ...(tab.reportedJobs > 0 ? { backgroundJobs: tab.reportedJobs } : {}),
        ...(tab.reportedSubagents > 0 ? { backgroundSubagents: tab.reportedSubagents } : {}),
        ...(tab.reportedWaiting.waitingOn
          ? { waitingOn: structuredClone(tab.reportedWaiting.waitingOn) }
          : {}),
        ...(tab.reportedWaiting.awaitingUser ? { awaitingUser: true } : {})
      })
    }
    return result
  }

  /** Idle-close: an idle process whose conversation a process confirmed. */
  function canHibernate(tab: ChatTab): boolean {
    return tab.sessionConfirmed && !tab.pendingFork && idleForHibernation(tab)
  }

  /**
   * Pause: a conversation that ran a turn resumes on wake; one that never did has
   * nothing to lose and wakes on a fresh one.
   */
  function pauseKeepsConversation(tab: ChatTab): boolean {
    return !tab.pendingFork && (!tab.sessionUsed || sessionResumable(tab))
  }

  /**
   * No background command or sub-agent runs, and no schedule the agent set
   * waits: stopping the process would end none of them.
   */
  function nothingInBackground(tab: ChatTab): boolean {
    const { jobs, subAgents, schedules } = tab.work.counts()
    return jobs === 0 && subAgents === 0 && schedules === 0
  }

  /** The process sits idle: nothing running, waiting, or about to be written. */
  function idleForHibernation(tab: ChatTab): boolean {
    return (
      !isShuttingDown &&
      !tab.closing &&
      !tab.hibernated &&
      tab.proc?.ready === true &&
      !tab.proc.stopRequested &&
      !tab.proc.ended &&
      runtimeReadyForMessage(tab) &&
      !turnOpen(tab) &&
      nothingInBackground(tab) &&
      !pendingProcessControls.has(tab) &&
      !dispatching.get(tab)?.size &&
      !inFlightSpawns.has(tab.tabId) &&
      queueGateOpen(tab)
    )
  }

  /**
   * Stop `proc` the way idle-close stops it: the conversation stays, the tab reads
   * `hibernated` (recorded `auto_stopped`) and the next open or message resumes it.
   * The caller checked `canHibernate` after its last await. Resolves `false` when
   * the process changed meanwhile or its stop could not be confirmed.
   */
  async function hibernateProcess(tab: ChatTab, proc: ChatProcess): Promise<boolean> {
    // Set the process fence before yielding so a concurrent send waits
    // for the exit and starts a new generation with the same session id.
    proc.retiring = true
    const work = (async () => {
      const outcome = await proc.stop()
      await proc.exited
      await flushEvents(tab)
      if (tab.closed || tab.proc !== proc) return false
      if (outcome === 'abandoned') {
        proc.replaced = false
        handleProcessExit(tab, proc, null, 'SIGKILL', true)
        return false
      }
      tab.proc = null
      tab.rawChild = null
      tab.hibernated = true
      try {
        agentStateRecorder?.(tab.tabId, 'auto_stopped')
      } catch (error) {
        console.error('[chat-transport] agent state (auto_stopped) write failed:', error)
      }
      publishState(tab)
      kickQueueDrainer(tab)
      return true
    })()
    const settled = work.then(
      () => undefined,
      () => undefined
    )
    tab.respawning = settled
    try {
      return await work
    } finally {
      if (tab.respawning === settled) tab.respawning = null
    }
  }

  /**
   * Pause: the user's own idle-close, now. A running turn is stopped first (as the
   * Stop button stops it); then, once the agent settles, its process stops the way
   * idle-close stops it (`hibernateProcess`). Refuses, visibly, what could not
   * resume or would lose work: no saved conversation yet, background commands or
   * sub-agents still running.
   */
  async function hibernateNow(tabId: string): Promise<void> {
    assertCapturedControlGeneration()
    const tab = tabs.get(tabId)
    if (!tab || tab.closed || tab.closing || tab.ended)
      throw new ChatTransportError('No running agent to pause')
    if (tab.hibernated) return
    if (!tab.proc || tab.proc.ended) throw new ChatTransportError('No running agent to pause')
    if (!pauseKeepsConversation(tab))
      throw new ChatTransportError(
        'This conversation is not saved yet, so it could not resume: not paused'
      )
    if (turnOpen(tab) && liveProcess(tabId)) {
      await stopTurn(tabId, {
        restorePrompt: false,
        respawnOpts: () => Promise.resolve(tab.respawnOpts)
      })
    }
    const deadline = Date.now() + PAUSE_SETTLE_TIMEOUT_MS
    for (;;) {
      if (tabs.get(tabId) !== tab || tab.closed || tab.ended)
        throw new ChatTransportError('The agent stopped before it could pause')
      if (tab.hibernated) return
      const { jobs, subAgents, schedules } = tab.work.counts()
      if (jobs > 0 || subAgents > 0)
        throw new ChatTransportError(
          'Background commands or sub-agents are still running: stop them first, then pause'
        )
      if (schedules > 0)
        throw new ChatTransportError(
          `The agent has ${schedules === 1 ? 'a schedule' : `${schedules} schedules`} set, which pausing would delete: ask it to cancel ${schedules === 1 ? 'it' : 'them'} first, then pause`
        )
      const proc: ChatProcess | null = tab.proc
      const ready = (): boolean => pauseKeepsConversation(tab) && idleForHibernation(tab)
      if (proc && ready()) {
        await flushEvents(tab)
        if (tab.proc === proc && ready()) {
          if (await hibernateProcess(tab, proc)) return
          throw new ChatTransportError('The agent could not be paused')
        }
      }
      if (Date.now() > deadline)
        throw new ChatTransportError('The agent is still busy: try pausing again in a moment')
      await new Promise((r) => setTimeout(r, PAUSE_SETTLE_POLL_MS))
    }
  }

  function hibernationInventory() {
    let hibernated = 0
    const candidates: Array<{
      tabId: string
      taskId: string
      idleSince: number
      hibernate(allowed: () => Promise<boolean>): Promise<boolean>
    }> = []
    for (const tab of tabs.values()) {
      if (tab.hibernated) hibernated++
      if (!canHibernate(tab)) continue
      const proc = tab.proc!
      const idleSince = tab.lastOutputTime
      candidates.push({
        tabId: tab.tabId,
        taskId: tab.taskId,
        idleSince,
        async hibernate(allowed: () => Promise<boolean>) {
          if (!(await allowed())) return false
          await flushEvents(tab)
          if (tab.proc !== proc || tab.lastOutputTime !== idleSince || !canHibernate(tab))
            return false
          return hibernateProcess(tab, proc)
        }
      })
    }
    return { hibernated, candidates }
  }

  /** Look up live state by broadcast-format sessionId (`${taskId}:${tabId}`). */
  function getChatSessionState(sessionId: string): ChatTerminalState | null {
    for (const tab of tabs.values()) {
      if (tab.ended) continue
      if (tab.reportedState === 'not-spawned') continue
      if (stateKey(tab) === sessionId) return tab.reportedState
    }
    return null
  }

  /** For tests: inspect + clear state. */
  function __resetForTests(): void {
    for (const tab of tabs.values()) {
      clearWatchdog(tab)
      tab.outbox.dispose()
      tab.shadow?.close()
      tab.closed = true
    }
    tabs.clear()
    closing.clear()
    inFlightSpawns.clear()
    inFlightHydrates.clear()
    isShuttingDown = false
  }

  /**
   * Test-only: the OS subprocess for a tab. A real `child_process` emits `spawn`
   * once the kernel reports the pid; tests drive a fake child and need this
   * handle to fire `spawn` themselves (which is what triggers `driver.start`).
   */
  function __getSessionChildForTests(tabId: string): ChildProcess | null {
    return tabs.get(tabId)?.rawChild ?? null
  }

  /** Test-only: where a message is in the tab's outbox (null: unknown id / no tab). */
  function __getOutboxStateForTests(tabId: string, id: string): OutboxState | null {
    return tabs.get(tabId)?.outbox.state(id) ?? null
  }

  /** Test-only: the tab's current process generation (0 = never spawned). */
  function __getGenerationForTests(tabId: string): number {
    return tabs.get(tabId)?.gen ?? 0
  }
  /** Test seam: the lifecycle reducer of sessions hydrated from now on (null: the real one). */
  let lifecycleReducerForTests: typeof reduceChatLifecycle | null = null
  function __setLifecycleReducerForTests(reduce: typeof reduceChatLifecycle | null): void {
    lifecycleReducerForTests = reduce
  }
  function __getLifecycleShadowForTests(tabId: string) {
    return tabs.get(tabId)?.shadow?.read() ?? null
  }
  /** Test seam: the tab's accepted process output and publications have all settled. */
  async function __flushEventsForTests(tabId: string): Promise<void> {
    const tab = tabs.get(tabId)
    if (tab) await flushEvents(tab)
  }
  return {
    chatEvents,
    recordConversationInUse: (tabId: string) => {
      const tab = tabs.get(tabId)
      if (!tab) throw new ChatTransportError('Chat tab is not hydrated')
      if (tab.proc && !tab.proc.ended) throw new ChatTransportError('Cannot refuse a live chat')
      failStart(tab, chatSpawnError('conversation-in-use', conversationInUseMessage('terminal')))
    },
    hasSessionUserInput: (sessionId: string) => deps.userInputTracker.has(sessionId),
    setTransportDepsForTests,
    setAgentStateTabRecorder,
    getAgentStateTabRecorder,
    setShuttingDown,
    configureTransport,
    resetTransportDeps,
    getWorkspaceChanges,
    getWorkspaceFileDiff,
    registerChatQueueDrainer,
    registerSteerListener,
    canSteer,
    steerUserMessage,
    withdrawSteer,
    getSessionTerminalState,
    isSessionAwaitingUserInput,
    isTurnOpen,
    getTurnStatus,
    __getLifecycleShadowForTests,
    __setLifecycleReducerForTests,
    __flushEventsForTests,
    isReadyForQueuedMessage,
    hydrateSession,
    ensureSpawned,
    quiesceSession,
    respawn,
    dispatchUserMessage,
    recordCodexPlanDecision,
    sendUserMessage,
    sendToolResult,
    sendControlRequest,
    controlSession,
    prepareDurableControl,
    askSideQuestion,
    cancelSideQuestion,
    changeCodexPermissionsAndResume,
    getCommandTaskOutput,
    stopCommandTask,
    backgroundCommandTask,
    stopSubAgent,
    updateSessionChatMode,
    updateSessionChatModel,
    updateSessionChatEffort,
    updateSessionChatCollaboration,
    updateSessionChatFastMode,
    respondToPermissionRequest,
    recordInterrupted,
    popLastUserMessage,
    stopTurn,
    switchTabConversation,
    confirmedConversation,
    releaseChatConversation,
    threadForkSource,
    forkTab,
    previewRewind,
    rewindTab,
    kill,
    removeSession,
    openTimeline,
    timelinePages,
    toolDetail,
    searchTimeline,
    getEventBufferSince,
    readRecentEvents,
    readEventsSince,
    readEventPage,
    getReplay,
    getReplayPage,
    getSessionInfo,
    killAll,
    shutdownAll,
    killByTaskId,
    listChatSessions,
    hibernationInventory,
    hibernateNow,
    moveSessionNow,
    getChatSessionState,
    __resetForTests,
    __getSessionChildForTests,
    __getOutboxStateForTests,
    __getGenerationForTests
  }
}

export type ChatTransport = ReturnType<typeof createChatTransport>
export const defaultChatTransport = createChatTransport({}, defaultConversationRegistry)
export const {
  chatEvents,
  setTransportDepsForTests,
  setAgentStateTabRecorder,
  getAgentStateTabRecorder,
  setShuttingDown,
  configureTransport,
  resetTransportDeps,
  getWorkspaceChanges,
  getWorkspaceFileDiff,
  registerChatQueueDrainer,
  registerSteerListener,
  canSteer,
  steerUserMessage,
  withdrawSteer,
  getSessionTerminalState,
  isSessionAwaitingUserInput,
  isTurnOpen,
  getTurnStatus,
  isReadyForQueuedMessage,
  hydrateSession,
  ensureSpawned,
  respawn,
  dispatchUserMessage,
  recordCodexPlanDecision,
  sendUserMessage,
  sendToolResult,
  sendControlRequest,
  askSideQuestion,
  cancelSideQuestion,
  changeCodexPermissionsAndResume,
  getCommandTaskOutput,
  stopCommandTask,
  backgroundCommandTask,
  stopSubAgent,
  updateSessionChatMode,
  updateSessionChatModel,
  updateSessionChatEffort,
  updateSessionChatCollaboration,
  updateSessionChatFastMode,
  respondToPermissionRequest,
  recordInterrupted,
  popLastUserMessage,
  stopTurn,
  switchTabConversation,
  confirmedConversation,
  releaseChatConversation,
  threadForkSource,
  forkTab,
  previewRewind,
  rewindTab,
  kill,
  hibernateNow,
  moveSessionNow,
  removeSession,
  openTimeline,
  timelinePages,
  toolDetail,
  searchTimeline,
  getEventBufferSince,
  readRecentEvents,
  readEventsSince,
  readEventPage,
  getReplay,
  getReplayPage,
  getSessionInfo,
  killAll,
  shutdownAll,
  killByTaskId,
  listChatSessions,
  getChatSessionState,
  __resetForTests,
  __getSessionChildForTests,
  __getOutboxStateForTests,
  __getGenerationForTests,
  __getLifecycleShadowForTests,
  __setLifecycleReducerForTests,
  __flushEventsForTests
} = defaultChatTransport

// This process runs chat agents: the pty side and the terminal lifecycle reach
// them through the seam (the hub, which loads none of this, sees no runtime).
registerLocalChatRuntime({
  killByTaskId,
  setShuttingDown,
  listChatSessions,
  getChatSessionState,
  shutdownAll,
  resetForTests: () => {
    __resetForTests()
    configureTransport({ watchdogTimings: undefined })
  }
})
