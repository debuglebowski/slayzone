import type { UserContentBlock } from './agent-events'

export type AgentId = string
// `hibernated` is a CLIENT-SYNTHESIZED status (PtyContext): the PTY is actually
// dead, but the idle-close feature killed it and the UI shows it as sleeping
// (💤) until the user reopens. Main never emits it via the state machine.
//
// `background` = the MAIN agent loop is not working (turn complete) but at least
// one of its background subagents still is. A claude session is a TREE (one main
// loop + N concurrent subagents sharing one PTY), so "working" and "needs me"
// are two different questions; collapsing the tree onto `running`/`idle` forced a
// lie in one direction or the other. See `server/agent-tree.ts`.
export type TerminalState =
  | 'starting'
  | 'running'
  | 'background'
  | 'idle'
  | 'error'
  | 'dead'
  | 'hibernated'

/**
 * True when state represents a session whose backing process is still around.
 * `dead` = process exited (kill, natural exit, crash). All other states still
 * have a live PTY/child. Use to derive "is this task active" affordances —
 * `pty.list()` returns rows during the ~100 ms post-exit cleanup window, so
 * consumers must filter by state, not just existence.
 */
export function isAliveTerminalState(state: TerminalState): boolean {
  return state !== 'dead' && state !== 'hibernated'
}

export const BuiltinAgentId = {
  ClaudeCode: 'claude-code',
  ClaudeChat: 'claude-chat',
  Codex: 'codex',
  CodexChat: 'codex-chat',
  Gemini: 'gemini',
  Antigravity: 'antigravity',
  AntigravityChat: 'antigravity-chat',
  CursorAgent: 'cursor-agent',
  OpenCode: 'opencode',
  QwenCode: 'qwen-code',
  Copilot: 'copilot'
} as const

/**
 * Single source of truth for chat-capable modes. The main-process registry
 * (`terminal/main/agents/registry.ts`) is typed against this list — adding a
 * mode here forces a corresponding adapter entry at compile time.
 */
export const CHAT_SUPPORTED_MODES = ['claude-chat', 'codex-chat', 'antigravity-chat'] as const
/** A chat provider SlayZone implements: what every chat mode runs as. */
export type BaseChatMode = (typeof CHAT_SUPPORTED_MODES)[number]
/** Every chat mode: a base one, or a CCS profile's Claude chat ({@link ccsChatAgentId}). */
export type ChatSupportedMode = BaseChatMode | `${typeof CCS_CHAT_AGENT_PREFIX}${string}`
export function isChatSupported(mode: string): mode is ChatSupportedMode {
  return chatBaseMode(mode) != null
}

/**
 * The base chat mode `mode` runs as: itself for a base mode, `claude-chat` for a
 * CCS profile's chat. Null = not a chat mode. Behaviour (adapter, capabilities,
 * flags, pills) follows the base mode; identity (rows, settings, sessions) stays
 * keyed on `mode` itself.
 */
export function chatBaseMode(mode: string): BaseChatMode | null {
  if ((CHAT_SUPPORTED_MODES as readonly string[]).includes(mode)) return mode as BaseChatMode
  return ccsProfileOfChatMode(mode) != null ? 'claude-chat' : null
}

/**
 * CCS ("Claude Code Switch") account profiles, each synced as two agents: a
 * terminal one (`ccs-<profile>`, a custom Claude Code agent) and a chat one
 * (`ccschat-<profile>`, Claude chat run through `ccs <profile>`). The chat prefix
 * is not `ccs-`, so no profile name makes the two ids collide.
 */
export const CCS_TERMINAL_AGENT_PREFIX = 'ccs-'
export const CCS_CHAT_AGENT_PREFIX = 'ccschat-'
/** CCS's own rule for an account profile name (`ACCOUNT_PROFILE_NAME_PATTERN`). */
export const CCS_PROFILE_NAME = /^[a-zA-Z][a-zA-Z0-9_-]*$/

export function ccsTerminalAgentId(profile: string): string {
  return `${CCS_TERMINAL_AGENT_PREFIX}${profile}`
}
export function ccsChatAgentId(profile: string): `${typeof CCS_CHAT_AGENT_PREFIX}${string}` {
  return `${CCS_CHAT_AGENT_PREFIX}${profile}`
}
/** The CCS profile a chat mode runs as, or null (not a CCS chat). */
export function ccsProfileOfChatMode(mode: string): string | null {
  if (!mode.startsWith(CCS_CHAT_AGENT_PREFIX)) return null
  const profile = mode.slice(CCS_CHAT_AGENT_PREFIX.length)
  return CCS_PROFILE_NAME.test(profile) ? profile : null
}
/** The CCS profile a terminal agent id names, or null. Shape only: callers that
 *  need the agent to exist check that themselves. */
export function ccsProfileOfTerminalAgent(agentId: string): string | null {
  if (!agentId.startsWith(CCS_TERMINAL_AGENT_PREFIX)) return null
  const profile = agentId.slice(CCS_TERMINAL_AGENT_PREFIX.length)
  return CCS_PROFILE_NAME.test(profile) ? profile : null
}

/**
 * SQL predicate: `column` holds a chat mode. The one place SQL learns which
 * modes are chat — keep it in step with {@link isChatSupported}.
 */
export function chatModeSqlPredicate(column: string): string {
  const base = CHAT_SUPPORTED_MODES.map((m) => `'${m}'`).join(',')
  const name = `substr(${column}, ${CCS_CHAT_AGENT_PREFIX.length + 1})`
  // `CCS_PROFILE_NAME` in GLOB: a letter, then only letters, digits, `_` and `-`.
  const ccs = `(${column} GLOB '${CCS_CHAT_AGENT_PREFIX}[a-zA-Z]*' AND ${name} NOT GLOB '*[^a-zA-Z0-9_-]*')`
  return `(${column} IN (${base}) OR ${ccs})`
}

/**
 * Agent modes whose session can follow its task to another folder on the SAME
 * computer (a move to another project): resumed by id from the new folder, the
 * conversation goes on there.
 *
 *   - Claude (terminal and chat): `claude --resume <id>` finds a session stored
 *     under another project's dir and continues it in the current folder
 *     (verified on 2.1.322: same session id, history kept, new records carry the
 *     new cwd and append to the original transcript).
 *   - Codex chat: `thread/resume` takes the folder explicitly.
 *
 * Every other mode starts fresh, for the reason given.
 */
export const SESSION_FOLLOWS_FOLDER_MODES = [
  'claude-code',
  'claude-chat',
  'codex-chat',
  'antigravity-chat'
] as const
const SESSION_STAYS_REASONS: Readonly<Record<string, string>> = {
  codex: 'Codex in a terminal asks which folder to use when it resumes elsewhere',
  gemini: 'Gemini resumes its latest session per folder',
  'qwen-code': 'Qwen Code resumes its sessions per folder',
  'cursor-agent': 'Cursor Agent keeps its sessions per folder'
}
export function sessionFollowsFolderChange(
  mode: string
): { ok: true } | { ok: false; reason: string } {
  if ((SESSION_FOLLOWS_FOLDER_MODES as readonly string[]).includes(chatBaseMode(mode) ?? mode))
    return { ok: true }
  const label = DEFAULT_AGENTS.find((a) => a.id === mode)?.label ?? mode
  return {
    ok: false,
    reason: SESSION_STAYS_REASONS[mode] ?? `${label} can't resume a session in another folder`
  }
}

/**
 * Terminal (PTY) agent modes whose user prompts CAN be captured cleanly — they
 * emit a `UserPromptSubmit` hook carrying the prompt text (see
 * `@slayzone/agent-turns/server` `capturePrompt`). Claude Code + Codex are
 * authoritative; Gemini + OpenCode are best-effort (captured only if their hook
 * payload carries the text). Antigravity (no per-turn UserPromptSubmit) and the
 * hook-less agents (cursor-agent, qwen-code, copilot) are intentionally absent —
 * the agent-terminal prompts sidebar hides its toggle for them. Chat modes are
 * excluded (they record user messages through a separate path).
 */
export const PROMPT_CAPTURE_MODES = ['claude-code', 'codex', 'gemini', 'opencode'] as const
export type PromptCaptureMode = (typeof PROMPT_CAPTURE_MODES)[number]
export function isPromptCaptureMode(mode: string): mode is PromptCaptureMode {
  return (PROMPT_CAPTURE_MODES as readonly string[]).includes(mode)
}

export interface AgentDefinition {
  id: string
  label: string
  type: string
  initialCommand?: string | null
  resumeCommand?: string | null
  /**
   * Non-interactive invocation template w/ `{prompt}` + `{flags}` slots.
   * Null = mode has no headless capability (e.g. plain `terminal`).
   * Powers automations' AI action — see @slayzone/automations/shared `buildAiHeadlessCommand`.
   */
  headlessCommand?: string | null
  defaultFlags?: string | null
  enabled: boolean
  isBuiltin: boolean
  order: number
  patternWorking?: string | null
  patternError?: string | null
  usageConfig?: UsageProviderConfig | null
  /**
   * Set on an agent a sync owns (one per CCS profile: `'ccs'`, `sourceRef` = the
   * profile name). Its label and command templates are the sync's; it cannot be
   * deleted (the next sync would re-add it), only disabled. Absent = a built-in
   * or user-defined agent.
   */
  source?: AgentSyncSource | null
  sourceRef?: string | null
  /** The sync disabled this agent because its profile is gone. */
  sourceMissing?: boolean
}

/** Who owns a synced agent row (`agents.source`). */
export type AgentSyncSource = 'ccs'

/**
 * One CCS profile sync (`pty.agentsSyncCcs`), run on a computer:
 *  - `synced`: `ccs` listed its account profiles; `added` new agents, `disabled`
 *    agents whose profile is gone;
 *  - `not-installed`: no `ccs` there — nothing changes (another computer may have it);
 *  - `failed`: `ccs` ran but its answer was unusable — nothing changes.
 */
export type CcsSyncResult =
  | { status: 'synced'; profiles: string[]; added: number; disabled: number }
  | { status: 'not-installed' }
  | { status: 'failed'; error: string }

/**
 * Whether a provider's `initialCommand` template lets slay pre-mint the
 * session id. True iff the template contains the literal `{id}` placeholder —
 * the same slot `resumeCommand` uses for `--resume {id}`. For these providers
 * slay generates a UUID at spawn time and passes it through, so the agent's
 * SessionStart hook reports back an id slay already knows → binary
 * match-or-foreign provenance.
 *
 * Derived from the template itself so an `initialCommand` edit can never
 * silently drop a provider's pre-mint support. No side-table to drift.
 */
export function supportsFreshPreMint(initialCommand: string | null | undefined): boolean {
  return typeof initialCommand === 'string' && initialCommand.includes('{id}')
}

export interface CreateAgentDefinitionInput {
  id: string
  label: string
  type: string
  initialCommand?: string | null
  resumeCommand?: string | null
  headlessCommand?: string | null
  defaultFlags?: string | null
  enabled?: boolean
  order?: number
  patternWorking?: string | null
  patternError?: string | null
  usageConfig?: UsageProviderConfig | null
}

export interface UpdateAgentDefinitionInput {
  label?: string
  type?: string
  initialCommand?: string | null
  resumeCommand?: string | null
  headlessCommand?: string | null
  defaultFlags?: string | null
  enabled?: boolean
  order?: number
  patternWorking?: string | null
  patternError?: string | null
  usageConfig?: UsageProviderConfig | null
}

export interface DetectionEngine {
  type: string
  label: string
}

export const DETECTION_ENGINES: DetectionEngine[] = [
  { type: 'terminal', label: 'Custom regex' },
  { type: 'claude-code', label: 'Claude Code' },
  { type: 'codex', label: 'Codex' },
  { type: 'gemini', label: 'Gemini' },
  { type: 'antigravity', label: 'Antigravity' },
  { type: 'cursor-agent', label: 'Cursor' },
  { type: 'opencode', label: 'OpenCode' },
  { type: 'qwen-code', label: 'Qwen Code' },
  { type: 'copilot', label: 'Copilot' }
]

export const DEFAULT_AGENTS: AgentDefinition[] = [
  {
    id: BuiltinAgentId.ClaudeCode,
    label: 'Claude',
    type: 'claude-code',
    initialCommand: 'claude --session-id {id} {flags}',
    resumeCommand: 'claude --resume {id} {flags}',
    headlessCommand: 'claude -p {prompt} {flags}',
    defaultFlags: '--allow-dangerously-skip-permissions',
    enabled: true,
    isBuiltin: true,
    order: 0
  },
  {
    id: BuiltinAgentId.ClaudeChat,
    label: 'Claude Chat',
    type: 'claude-code',
    initialCommand: null,
    resumeCommand: null,
    headlessCommand: 'claude -p {prompt} {flags}',
    defaultFlags: '--allow-dangerously-skip-permissions',
    enabled: true,
    isBuiltin: true,
    order: 0.5
  },
  {
    id: BuiltinAgentId.Codex,
    label: 'Codex',
    type: 'codex',
    initialCommand: 'codex {flags}',
    resumeCommand: 'codex {flags} resume {id}',
    headlessCommand: 'codex exec {flags} {prompt}',
    defaultFlags: '--sandbox workspace-write',
    enabled: true,
    isBuiltin: true,
    order: 1
  },
  {
    // Codex Chat — structured (non-PTY) chat backed by `codex app-server`'s
    // JSON-RPC protocol. Coexists with the PTY `codex` mode above.
    // `initialCommand`/`resumeCommand` are null: chat is spawned by the
    // chat-transport-manager, not the PTY manager.
    id: BuiltinAgentId.CodexChat,
    label: 'Codex Chat',
    type: 'codex',
    initialCommand: null,
    resumeCommand: null,
    headlessCommand: 'codex exec {flags} {prompt}',
    defaultFlags: '',
    enabled: true,
    isBuiltin: true,
    order: 1.5
  },
  {
    id: BuiltinAgentId.Gemini,
    label: 'Gemini',
    type: 'gemini',
    initialCommand: 'gemini {flags}',
    resumeCommand: 'gemini --resume latest {flags}',
    headlessCommand: 'gemini -p {prompt} {flags}',
    defaultFlags: '--yolo',
    enabled: true,
    isBuiltin: true,
    order: 2
  },
  {
    // Antigravity CLI — Google's successor to Gemini CLI (Gemini CLI stops
    // serving free/Pro/Ultra requests 2026-06-18). Binary is `agy`. Commands
    // confirmed against `agy --help` (v1.0.0):
    //   resume     `agy --conversation=<id>`              (short `-c` = most-recent)
    //   headless   `-p` / `--print`                      (single non-interactive prompt)
    //   auto-approve `--dangerously-skip-permissions`     (skip tool permission prompts)
    //
    // `resumeCommand` uses `{id}`: the SessionStart hook captures the CLI
    // session_id into provider_config.antigravity (see agent-hook.ts
    // `persistConversationId`), and `{id}` is only ever interpolated when a
    // captured id exists — pty-manager picks `resumeCommand` solely when
    // `resuming = !!existingConversationId`. No id → `initialCommand` (fresh
    // session).
    id: BuiltinAgentId.Antigravity,
    label: 'Antigravity',
    type: 'antigravity',
    initialCommand: 'agy {flags}',
    resumeCommand: 'agy --conversation={id} {flags}',
    headlessCommand: 'agy -p {prompt} {flags}',
    defaultFlags: '--dangerously-skip-permissions',
    enabled: true,
    isBuiltin: true,
    order: 2.5
  },
  {
    // Antigravity Chat — structured (non-PTY) chat backed by `agy acp`'s
    // Agent Client Protocol (JSON-RPC 2.0 over stdio). Coexists with the PTY
    // `antigravity` mode above.
    id: BuiltinAgentId.AntigravityChat,
    label: 'Antigravity Chat',
    type: 'antigravity',
    initialCommand: null,
    resumeCommand: null,
    headlessCommand: 'agy -p {prompt} {flags}',
    defaultFlags: '',
    enabled: true,
    isBuiltin: true,
    order: 2.75
  },
  {
    id: BuiltinAgentId.CursorAgent,
    label: 'Cursor',
    type: 'cursor-agent',
    initialCommand: 'cursor-agent {flags}',
    resumeCommand: 'cursor-agent --resume {id} {flags}',
    headlessCommand: 'cursor-agent -p {prompt} {flags}',
    defaultFlags: '--force',
    enabled: true,
    isBuiltin: true,
    order: 3
  },
  {
    id: BuiltinAgentId.OpenCode,
    label: 'OpenCode',
    type: 'opencode',
    initialCommand: 'opencode {flags}',
    resumeCommand: 'opencode --session {id} {flags}',
    headlessCommand: 'opencode run {flags} {prompt}',
    defaultFlags: '',
    enabled: true,
    isBuiltin: true,
    order: 4
  },
  {
    id: BuiltinAgentId.QwenCode,
    label: 'Qwen',
    type: 'qwen-code',
    initialCommand: 'qwen --session-id {id} {flags}',
    resumeCommand: 'qwen --resume {id} {flags}',
    headlessCommand: 'qwen -p {prompt} {flags}',
    defaultFlags: '--yolo',
    enabled: true,
    isBuiltin: true,
    order: 6
  },
  {
    id: BuiltinAgentId.Copilot,
    label: 'Copilot',
    type: 'copilot',
    initialCommand: 'copilot --resume={id} {flags}',
    resumeCommand: 'copilot --resume={id} {flags}',
    headlessCommand: 'copilot -p {prompt} {flags}',
    defaultFlags: '--allow-all-tools',
    enabled: true,
    isBuiltin: true,
    order: 7
  },
  {
    id: 'terminal',
    label: 'Terminal',
    type: 'terminal',
    initialCommand: null,
    resumeCommand: null,
    headlessCommand: null,
    defaultFlags: null,
    enabled: true,
    isBuiltin: true,
    order: 8
  }
]

/** Ids of the built-in agents. `syncAgents` keeps the DB's `is_builtin` rows
 *  equal to this list (it prunes the rest), so this needs no DB read. */
const BUILTIN_AGENT_IDS: ReadonlySet<string> = new Set(
  DEFAULT_AGENTS.filter((m) => m.isBuiltin).map((m) => m.id)
)

export function isBuiltinAgentId(agentId: string): boolean {
  return BUILTIN_AGENT_IDS.has(agentId)
}

/**
 * The AGENT a mode runs — the id that hook support, turn tracking and the hook
 * envelope's `agentId` are keyed by. Not the same thing as the mode id:
 *  - a built-in mode IS its agent. That includes the chat modes, whose `type`
 *    names their engine but whose spawn and session semantics are their own
 *    (they are not hook-wired), so `type` is never consulted for a built-in;
 *  - a user-defined provider has its own id and declares the agent it wraps in
 *    `agents.type`. Without a known type it falls back to its own id,
 *    which no agent set contains — i.e. the pre-resolution behavior.
 *
 * `declaredType` is the `agents` row's `type`; callers read it only for a mode that is
 * not built-in.
 */
export function modeAgentId(mode: string, declaredType: string | null | undefined): string {
  // A CCS profile's chat is a chat mode like the built-in ones: never hook-wired,
  // whatever its row's `type`.
  if (isBuiltinAgentId(mode) || isChatSupported(mode)) return mode
  return declaredType || mode
}

// Duplicated from @slayzone/projects-contracts — neither domain can depend on the
// other, so both define the same structural type. Keep in sync.
export type ExecutionContext =
  | { type: 'host' }
  | { type: 'docker'; container: string; workdir?: string; shell?: string }
  | { type: 'ssh'; target: string; workdir?: string; shell?: string }

// CLI activity states (more granular than TerminalState).
// `'idle'` is an EXPLICIT done-signal an adapter can emit to flip
// running→idle immediately (e.g. claude completion stamp), bypassing
// the silence-timer fallback.
export type ActivityState = 'working' | 'idle' | 'unknown'

// CLI error info
export interface ErrorInfo {
  code: string
  message: string
  recoverable: boolean
}

// Full CLI state
export interface CLIState {
  alive: boolean
  activity: ActivityState
  error: ErrorInfo | null
}

export interface PtyInfo {
  sessionId: string
  taskId: string
  tabId: string
  label: string | null
  lastOutputTime: number
  createdAt: number
  mode: AgentId
  state: TerminalState
  /** Claude background jobs (Bash run_in_background / Monitor) still running. */
  backgroundJobs: number
  /** The subset of those jobs listening on TCP ports; absent = none (or a peer
   *  that predates it). */
  backgroundServers?: BackgroundServer[]
  /** Of those jobs, the Monitors (listening on no port); absent = none (or a peer
   *  that predates it). The row's background marker (`BackgroundWork`). */
  backgroundMonitors?: number
  /** Background subagents still working; absent = none (or a peer that predates
   *  it). The row's background marker (`BackgroundWork`). */
  backgroundSubagents?: number
  /** What the claude agent is waiting on the user for; absent = nothing known. */
  waitingOn?: AgentWaitingOn
  /** The lifecycle hook says the agent is blocked on the user (a question,
   *  ExitPlanMode, a permission prompt — claude, codex, antigravity); absent =
   *  not. A blocker for the task's agent group (`agentGroup`). */
  awaitingUser?: boolean
}

/**
 * What a session is waiting on the user for: a hook-driven claude terminal, per
 * its hooks, or a chat (claude or codex), per its pending prompts (`chat-waiting.ts`).
 * None of it feeds the TerminalState, `needs_attention`, or the hibernate/pause
 * guards (those still read the agent tree's `awaitingUser`). Clients read a
 * pending `permission`, `elicitation` or waiting `subagents` as a blocker for the
 * task's agent group (`agentGroup` in `@slayzone/task-contracts`).
 * Every field is optional; an empty set of facts is sent as an absent
 * `waitingOn`, never `{}`. Times are hub epoch ms (when the hook arrived).
 */
export interface AgentWaitingOn {
  /** The main loop asked permission for a tool (`PermissionRequest`) and has not
   *  moved on. `toolName` null = the payload carried none. */
  permission?: { toolName: string | null; since: number }
  /** An MCP server asked the user for input in the main loop (`Elicitation`) and
   *  no `ElicitationResult` / resume has followed. `server` = `mcp_server_name`. */
  elicitation?: { server?: string; since: number }
  /** `agent_id`s of background subagents with a pending `PermissionRequest` /
   *  `Elicitation`, in the order they started waiting; never empty. */
  subagents?: string[]
  /** The latest `Notification` (main loop or subagent), until the next user
   *  prompt. `type` = claude's `notification_type` verbatim (`idle_prompt`,
   *  `permission_prompt`, …); null = the relay carried none (older computer). */
  lastNotification?: { type: string | null; at: number }
}

/** A claude background job whose process subtree listens on TCP (a dev server).
 *  Detected by the computer that owns the process tree; data only — it does not
 *  feed the TerminalState. */
export interface BackgroundServer {
  /** claude's task id of the job (`bg7siv1aw`). */
  jobId: string
  /** TCP ports in LISTEN state, sorted ascending, deduped, never empty. */
  ports: number[]
}

/**
 * Discriminated union of any session that broadcasts on `pty:state-change` —
 * PTY (`pty-manager`) or chat-transport (`chat-transport-manager`). Used by
 * the renderer to rehydrate tab state on reload regardless of transport.
 */
export interface SessionInfo {
  /** Broadcast key: `${taskId}` (PTY main), `${taskId}:${tabId}` (PTY pane / chat). */
  sessionId: string
  state: TerminalState
  kind: 'pty' | 'chat'
  /** Claude background jobs still running; absent = none. */
  backgroundJobs?: number
  /** Those jobs listening on TCP ports; absent = none. */
  backgroundServers?: BackgroundServer[]
  /** Of those jobs, the Monitors; absent = none. */
  backgroundMonitors?: number
  /** Background subagents still working; absent = none. */
  backgroundSubagents?: number
  /** What the agent is waiting on the user for (see {@link AgentWaitingOn});
   *  absent = nothing known. */
  waitingOn?: AgentWaitingOn
  /** Blocked on the user per the lifecycle hook (see {@link PtyInfo.awaitingUser});
   *  absent = not. */
  awaitingUser?: boolean
}

/** Snapshot of one live chat session (transport: streaming JSON to subprocess). */
export interface ChatSessionStateEntry {
  /** Broadcast format `${taskId}:${tabId}`. */
  sessionId: string
  taskId: string
  mode: AgentId
  /** Last event flow timestamp (ms). Same semantics as PtyInfo.lastOutputTime. */
  lastOutputTime: number
  state: TerminalState
  /** Background commands still running; absent = none. */
  backgroundJobs?: number
  /** Background sub-agents still running; absent = none. Older computers never
   *  send it. */
  backgroundSubagents?: number
  /** What the chat agent waits on the user for — its pending prompts (see
   *  {@link AgentWaitingOn}); absent = nothing. Older computers never send it. */
  waitingOn?: AgentWaitingOn
  /** The chat's main loop is parked on a prompt (permission, question, plan
   *  approval, MCP input); absent = not. */
  awaitingUser?: boolean
}

// Buffer chunk with sequence number for ordering
export interface BufferChunk {
  seq: number
  data: string
}

// Result from getBufferSince
export interface BufferSinceResult {
  chunks: BufferChunk[]
  currentSeq: number
  /**
   * State-resetting bytes to write BEFORE `chunks`. Non-empty only for a cold
   * attach (`afterSeq === -1`) into a buffer that has evicted content — see
   * `ring-buffer.ts`'s `getReplaySince`. Empty string on reattach, always safe
   * to write unconditionally (a no-op).
   */
  prelude: string
}

export interface PromptInfo {
  type: 'permission' | 'question' | 'input'
  text: string
  position: number
}

// Loop mode configuration (stored as JSON in tasks.loop_config)
export type CriteriaType = 'contains' | 'not-contains' | 'regex'

export interface LoopConfig {
  prompt: string
  criteriaType: CriteriaType
  criteriaPattern: string
  maxIterations: number
}

export interface ValidationResult {
  check: string
  ok: boolean
  detail: string
  fix?: string
}

// Provider usage / rate limiting
export interface UsageWindow {
  key: string // unique within provider, e.g. "fiveHour"
  label: string // display label, e.g. "5h", "7d", "Opus"
  utilization: number // 0-100
  resetsAt: string // ISO timestamp
  modelOnly?: boolean // limits one model (e.g. Opus), not the whole account
}

export interface ProviderUsage {
  provider: string
  label: string
  windows: UsageWindow[]
  error: string | null
  fetchedAt: number
}

// Custom usage provider configuration (stored as JSON in agents.usage_config)
export interface UsageWindowMapping {
  key?: string // dot-path to key field, or omit for auto-index
  label: string // dot-path or literal prefixed with "="
  labelMap?: Record<string, string> // rename map, e.g. { "TIME_LIMIT": "30d" }
  utilization: string // dot-path, e.g. "used_percent"
  resetsAt: string // dot-path, e.g. "reset_at"
  resetsAtFormat?: 'iso' | 'unix-s' | 'unix-ms'
}

export interface UsageProviderConfig {
  enabled: boolean
  url: string
  method?: 'GET' | 'POST'
  authType: 'none' | 'bearer-env' | 'file-json' | 'keychain'
  authEnvVar?: string
  authFilePath?: string
  authFileTokenPath?: string | string[] // single path or fallback chain
  authKeychainService?: string // macOS Keychain service name
  authKeychainTokenPath?: string // dot-path into parsed JSON value, e.g. "claudeAiOauth.accessToken"
  authHeaderName?: string
  authHeaderTemplate?: string
  extraHeaders?: Record<string, string>
  windowsPath?: string // dot-path to array in response
  windowMapping: UsageWindowMapping
  singleWindow?: boolean // map root object directly (no array)
}

/** Command to discover session ID for providers that don't support --session-id at creation. */
export const SESSION_ID_COMMANDS: Partial<Record<AgentId, string>> = {
  codex: '/status',
  gemini: '/stats'
}

/** Providers where session ID detection is not possible — no --session-id flag and no detection command. */
export const SESSION_ID_UNAVAILABLE: readonly AgentId[] = ['cursor-agent', 'opencode']

export type SkillSource = 'user' | 'project' | 'agents'

export interface SkillInfo {
  name: string
  description: string
  source: SkillSource
  path: string
}

export type CommandSource = 'user' | 'project'

export interface CommandInfo {
  name: string
  description: string
  source: CommandSource
  path: string
  /**
   * Name the Claude CLI runs the file under: its path below `commands/`
   * without `.md`, folders joined by `:` (`sub/z.md` → `sub:z`).
   */
  cliName?: string
  /** Frontmatter `argument-hint`, e.g. `<fruit> <count>`. */
  argumentHint?: string
  /** Raw markdown body (frontmatter stripped) — injected as user msg on accept. */
  body: string
}

export type AgentSource = 'user' | 'project'

export interface AgentInfo {
  name: string
  description: string
  source: AgentSource
  path: string
}

export interface FileMatch {
  /** Project-relative path. Directories end with `/`. */
  path: string
  isDirectory: boolean
}

/**
 * Backend-persisted "Up next" chat queue row. Source-of-truth for messages
 * the user has lined up while a turn is in flight. Survives reload + sync'd
 * across windows. Drained main-side on state→idle.
 *
 * `send` is the wire-ready text (post `transformSubmit`); `original` is the
 * raw composer input retained so usage bumps see the user's `/cmd` token.
 */
export interface QueuedChatMessage {
  /** Side-thread conclusions may only be delivered to their source conversation. */
  expectedConversationId?: string
  /** Also the message's outbox id once it is sent (the CLI's message `uuid`). */
  id: string
  tabId: string
  send: string
  original: string
  position: number
  createdAt: string
  /** Content blocks; absent on rows queued before they existed (content = `send`). */
  content?: UserContentBlock[]
  /**
   * Added to the running turn ("Send now") and not taken by the agent
   * yet. Runtime state of the hub's queue, never stored: after a restart the
   * row is an ordinary queued message again.
   */
  steering?: true
}
