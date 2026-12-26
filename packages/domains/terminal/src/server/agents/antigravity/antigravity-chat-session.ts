/**
 * AntigravityChatSession — `ChatSessionDriver` for the `antigravity-chat` mode.
 *
 * Drives `agy acp` (Agent Client Protocol JSON-RPC 2.0 over stdio) and maps its
 * notifications/requests onto SlayZone's normalized `AgentEvent` stream so the
 * shared chat timeline, tool cards, prompt dock, and session switcher work
 * unchanged. One instance per OS subprocess (`antigravityChatBackend.createDriver()`).
 *
 * Protocol notes (verified against `agy 1.6.4`):
 *  - `start()` runs `initialize` → `session/new | session/resume | session/load`.
 *  - `sendUserTurn()` runs `session/prompt`; text/thoughts stream via `stream-*`
 *    events (`ChatEventSplitter` consolidates on stop — never emit duplicate
 *    `assistant-text`/`assistant-thinking` during live streaming).
 *  - `session/load` replays history via `session/update`; buffered and emitted
 *    directly via `ctx.addHistory()` before `turn-init`.
 *  - `session/request_permission` uses string JSON-RPC `id`s (e.g. `"1"`);
 *    preserve the exact `id` when responding.
 *  - `bypass` mode is spawn-flag-only (`--dangerously-skip-permissions`), so
 *    entering/leaving `bypass` rejects `set_permission_mode` so `chat-handlers`
 *    respawns cleanly; `plan`/`default`/`accept-edits`/`auto` flip live.
 *  - Side questions (`/btw`) fork via `session/fork` in `plan` mode; all
 *    updates keyed by `forkSessionId` stay isolated from the main timeline.
 *
 * @module agents/antigravity/antigravity-chat-session
 */
import { randomUUID } from 'node:crypto'
import {
  userMessageText,
  type AgentEvent,
  type CliCommandDetailsEvent,
  type CommandTaskOutput,
  type CommandTaskStatus,
  type OutgoingUserMessage,
  type PermissionDecision,
  type SideAnswer,
  type SideQuestionRequest,
  type TokenUsage
} from '@slayzone/terminal-contracts'
import { getChatAttachmentReader } from '../chat-attachment-reader'
import type { AgentBackend, ChatDriverContext, ChatSessionDriver, PreparedUserTurn } from '../types'
import { AcpClient, type JsonRpcId } from './acp-client'
import { buildAcpPrompt } from './acp-content'
import {
  acpAutoReviewReason,
  extractAcpToolOutputText,
  formatAcpError,
  isAcpMethodNotFound,
  isAcpSessionNotFound,
  normalizeAcpPlanSteps,
  normalizeAcpToolCall,
  normalizeAcpToolResult,
  parseAcpModels,
  type AcpAvailableCommand,
  type AcpConfigOption,
  type AcpInitializeResult,
  type AcpPermissionOption,
  type AcpPromptContentBlock,
  type AcpPromptResult,
  type AcpRequestPermissionParams,
  type AcpSessionResult,
  type AcpSessionUpdate,
  type AcpToolCallUpdate,
  type AcpUsage
} from './acp-protocol'

const CLIENT_INFO = { name: 'slayzone', version: '1.0' } as const
const HANDSHAKE_TIMEOUT_MS = 30_000
const PROMPT_TIMEOUT_MS = 0
const MAX_COMMAND_OUTPUT_BYTES = 8192

const SIDE_QUESTION_INSTRUCTIONS =
  'This turn is a side question about the conversation so far, asked while the main work may still be running. ' +
  'Answer it directly and concisely from what the conversation already contains. ' +
  'Do not run commands, use tools, or change files. Your answer is shown aside and is not part of the main conversation.'

interface PendingPermission {
  id: JsonRpcId
  options: AcpPermissionOption[]
  sessionId: string
  toolName: string
  toolUseId: string
}

interface QueuedTurn {
  text: string
  prompt: AcpPromptContentBlock[]
  messageId?: string
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (err: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface SideRun {
  requestId: string
  forkId: string | null
  streamed: string
  ended: boolean
  done: Deferred<SideAnswer>
}

interface HistoryAccumulator {
  events: AgentEvent[]
  openKind: 'text' | 'thinking' | null
  openId: string | null
  openText: string
  userText: string
  toolEmitted: Set<string>
  toolDone: Set<string>
  toolKinds: Map<string, string>
}

interface TrackedCommand {
  output: string
  totalBytes: number
  ended: boolean
  startedAt: number
  description?: string
}

function tailUtf8(text: string): { output: string; totalBytes: number; truncated: boolean } {
  const totalBytes = Buffer.byteLength(text, 'utf8')
  if (totalBytes <= MAX_COMMAND_OUTPUT_BYTES) {
    return { output: text, totalBytes, truncated: false }
  }
  const buf = Buffer.from(text, 'utf8').subarray(-MAX_COMMAND_OUTPUT_BYTES)
  return { output: buf.toString('utf8'), totalBytes, truncated: true }
}

function summaryFromResult(rawContent: string): string | undefined {
  const trimmed = rawContent.trim()
  if (!trimmed) return undefined
  return trimmed.length > 240 ? `${trimmed.slice(0, 237)}...` : trimmed
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function usageFromAcp(u?: AcpUsage): TokenUsage | null {
  if (!u) return null
  return {
    inputTokens: u.inputTokens ?? 0,
    outputTokens: u.outputTokens ?? 0,
    cacheReadInputTokens: u.cachedReadTokens ?? 0,
    cacheCreationInputTokens: u.cachedWriteTokens ?? 0
  }
}

function pickPermissionOptionId(
  options: AcpPermissionOption[],
  decision: PermissionDecision,
  requestedOptionId?: string
): string | null {
  if (requestedOptionId && options.some((o) => o.optionId === requestedOptionId)) {
    return requestedOptionId
  }
  if (decision.behavior === 'allow') {
    const preferred =
      decision.scope === 'session' ? ['allow_always', 'allow_once'] : ['allow_once', 'allow_always']
    for (const kind of preferred) {
      const match = options.find((o) => o.kind === kind)
      if (match) return match.optionId
    }
    return options[0]?.optionId ?? null
  }
  for (const kind of ['reject_once', 'reject_always']) {
    const match = options.find((o) => o.kind === kind)
    if (match) return match.optionId
  }
  return null
}

function buildSidePrompt(request: SideQuestionRequest): string {
  const parts: string[] = [SIDE_QUESTION_INSTRUCTIONS]
  if (request.history.length > 0) {
    parts.push('Previous side-question exchanges:')
    for (const ex of request.history) {
      parts.push(`User: ${ex.question}\nAssistant: ${ex.answer}`)
    }
  }
  parts.push(`Question: ${request.question}`)
  return parts.join('\n\n')
}

export class AntigravityChatSession implements ChatSessionDriver {
  private ctx: ChatDriverContext | null = null
  private client: AcpClient | null = null
  private sessionId: string | null = null
  private cliVersion: string | null = null
  private model: string | null = null
  private effort: string | null = null
  private mode: string | null = null
  private slashCommands: string[] = []
  private handshakeDone = false
  private handshaking: Promise<void> | null = null
  private disposed = false

  // Streaming state (main session only).
  private streamMessageId: string | null = null
  private streamBlockType: 'text' | 'thinking' | null = null

  // Tool lifecycle deduplication (main session only).
  private readonly emittedTools = new Set<string>()
  private readonly finishedTools = new Set<string>()
  private readonly toolNames = new Map<string, string>()
  private readonly commands = new Map<string, TrackedCommand>()

  // Pending inbound permission requests keyed by requestId (= String(id)).
  private readonly pendingPermissions = new Map<string, PendingPermission>()

  // Turns queued before handshake completes.
  private readonly queued: QueuedTurn[] = []
  private turnInFlight = false
  private lastContext: { used: number; size: number | null } | null = null
  private lastUsage: TokenUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0
  }

  // History replay buffer during `session/load`.
  private historyAcc: HistoryAccumulator | null = null

  // Active `/btw` side questions, isolated by fork sessionId.
  private readonly sideRuns = new Map<string, SideRun>()
  private readonly sideBySession = new Map<string, SideRun>()

  start(ctx: ChatDriverContext): void | Promise<void> {
    this.ctx = ctx
    this.model = ctx.chatModel
    this.effort = ctx.chatEffort
    this.mode = ctx.chatMode
    this.client = new AcpClient({
      write: (line) => ctx.write(line),
      onNotification: (method, params) => this.onNotification(method, params),
      onServerRequest: (method, params, id) => this.onServerRequest(method, params, id),
      onParseError: (line, err) => {
        console.warn('[antigravity-chat] malformed ACP line:', err, line.slice(0, 200))
      }
    })
    this.handshaking = this.handshake(ctx, this.client).catch((err) => {
      if (!this.disposed) this.emitFatalStartError(ctx, err)
    })
    return this.handshaking
  }

  private async handshake(ctx: ChatDriverContext, client: AcpClient): Promise<void> {
    let init: AcpInitializeResult
    try {
      init = await client.request<AcpInitializeResult>(
        'initialize',
        {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: CLIENT_INFO
        },
        HANDSHAKE_TIMEOUT_MS
      )
    } catch (err) {
      this.emitFatalStartError(ctx, err)
      return
    }
    if (this.disposed) return
    if (typeof init?.agentInfo?.version === 'string' && init.agentInfo.version) {
      this.cliVersion = init.agentInfo.version
    }

    let session: AcpSessionResult
    const importing = Boolean(ctx.resume && ctx.importHistory && ctx.addHistory)

    if (importing) {
      this.historyAcc = {
        events: [],
        openKind: null,
        openId: null,
        openText: '',
        userText: '',
        toolEmitted: new Set(),
        toolDone: new Set(),
        toolKinds: new Map()
      }
      try {
        session = await client.request<AcpSessionResult>(
          'session/load',
          { sessionId: ctx.sessionId, cwd: ctx.cwd, mcpServers: [] },
          HANDSHAKE_TIMEOUT_MS
        )
      } catch (err) {
        this.historyAcc = null
        if (isAcpSessionNotFound(err)) {
          this.emit(ctx, {
            kind: 'stderr',
            text: `No conversation found for Antigravity session ${ctx.sessionId}: ${err instanceof Error ? err.message : String(err)}`
          })
          return
        }
        const reason = err instanceof Error ? err.message : String(err)
        ctx.addHistory?.([
          {
            kind: 'notice',
            id: randomUUID(),
            level: 'warning',
            code: 'history-unavailable',
            text: `The earlier messages of this conversation could not be read from Antigravity (${reason}); Antigravity still remembers them.`
          }
        ])
        this.emit(ctx, {
          kind: 'error',
          message: `Antigravity could not reopen the conversation: ${reason}`,
          detail: { phase: 'resume', fatal: true, reason }
        })
        return
      }
    } else if (ctx.resume) {
      try {
        session = await client.request<AcpSessionResult>(
          'session/resume',
          { sessionId: ctx.sessionId, cwd: ctx.cwd, mcpServers: [] },
          HANDSHAKE_TIMEOUT_MS
        )
      } catch (err) {
        if (isAcpMethodNotFound(err)) {
          try {
            session = await client.request<AcpSessionResult>(
              'session/load',
              { sessionId: ctx.sessionId, cwd: ctx.cwd, mcpServers: [] },
              HANDSHAKE_TIMEOUT_MS
            )
          } catch (loadErr) {
            this.handleResumeError(ctx, loadErr)
            return
          }
        } else {
          this.handleResumeError(ctx, err)
          return
        }
      }
    } else {
      try {
        session = await client.request<AcpSessionResult>(
          'session/new',
          { cwd: ctx.cwd, mcpServers: [] },
          HANDSHAKE_TIMEOUT_MS
        )
      } catch (err) {
        this.emitFatalStartError(ctx, err)
        return
      }
    }

    if (this.disposed) return
    this.sessionId = session.sessionId

    if (this.historyAcc && ctx.addHistory) {
      const events = this.flushHistoryAccumulator()
      this.historyAcc = null
      ctx.addHistory(events)
    }

    const parsed = parseAcpModels(session.models, session.configOptions)
    if (parsed.models.length > 0) {
      this.emit(ctx, { kind: 'cli-models', models: parsed.models })
    }

    // Apply requested settings if they differ from server defaults.
    let activeModel = parsed.currentModel
    let activeEffort = parsed.currentEffort
    const activeMode = parsed.currentMode

    if (this.model && this.model !== activeModel) {
      const next = await this.setConfigOption(client, session.sessionId, 'model', this.model)
      if (next) {
        const updated = parseAcpModels(session.models, next)
        activeModel = updated.currentModel ?? this.model
        activeEffort = updated.currentEffort ?? activeEffort
      }
    } else {
      this.model = activeModel
    }

    if (this.effort && this.effort !== activeEffort) {
      const next = await this.setConfigOption(
        client,
        session.sessionId,
        'thought_level',
        this.effort
      )
      if (next) {
        activeEffort = parseAcpModels(session.models, next).currentEffort ?? this.effort
      }
    } else if (activeEffort) {
      this.effort = activeEffort
    }

    if (this.mode && this.mode !== 'bypass' && this.mode !== activeMode) {
      await this.setConfigOption(client, session.sessionId, 'mode', this.mode)
    } else if (!this.mode && activeMode) {
      this.mode = activeMode
    }

    this.handshakeDone = true
    this.emit(ctx, {
      kind: 'turn-init',
      sessionId: session.sessionId,
      model: this.model ?? activeModel ?? '',
      cwd: ctx.cwd,
      tools: [],
      permissionMode: this.mode ?? undefined,
      ...(this.cliVersion ? { cliVersion: this.cliVersion } : {}),
      ...(this.slashCommands.length > 0 ? { slashCommands: this.slashCommands } : {})
    })
    if (activeEffort) {
      this.emit(ctx, { kind: 'cli-effort', effort: activeEffort })
    }

    const pending = this.queued.splice(0)
    for (const turn of pending) this.runPrompt(turn.text, turn.prompt, turn.messageId)
  }

  private handleResumeError(ctx: ChatDriverContext, err: unknown): void {
    const raw = err instanceof Error ? err.message : String(err)
    if (isAcpSessionNotFound(err)) {
      this.emit(ctx, {
        kind: 'stderr',
        text: `No conversation found for Antigravity session ${ctx.sessionId}: ${raw}`
      })
      return
    }
    const formatted = formatAcpError(err)
    this.emit(ctx, {
      kind: 'error',
      message:
        formatted === raw ? `Antigravity could not reopen the conversation: ${raw}` : formatted,
      detail: { phase: 'resume', fatal: true, reason: raw }
    })
  }

  private async setConfigOption(
    client: AcpClient,
    sessionId: string,
    configId: 'model' | 'thought_level' | 'mode',
    value: string,
    timeoutMs = HANDSHAKE_TIMEOUT_MS
  ): Promise<AcpConfigOption[] | null> {
    try {
      const res = await client.request<{ configOptions?: AcpConfigOption[] }>(
        'session/set_config_option',
        { sessionId, configId, value },
        timeoutMs
      )
      return res?.configOptions ?? null
    } catch (err) {
      console.warn(`[antigravity-chat] set_config_option(${configId}=${value}) failed:`, err)
      return null
    }
  }

  private emitFatalStartError(ctx: ChatDriverContext, err: unknown): void {
    const raw = err instanceof Error ? err.message : String(err)
    const formatted = formatAcpError(err)
    this.emit(ctx, {
      kind: 'error',
      message: formatted === raw ? `Antigravity failed to start a session: ${raw}` : formatted,
      detail: { phase: 'driver-start', fatal: true }
    })
  }

  handleLine(line: string): void {
    this.client?.handleLine(line)
  }

  handleControlLine(line: string): boolean {
    return this.client?.handleControlLine(line) ?? false
  }

  async probeLiveness(timeoutMs: number): Promise<boolean> {
    if (!this.client || !this.ctx || !this.handshakeDone || this.disposed) return false
    try {
      await this.client.request('session/list', { cwd: this.ctx.cwd }, timeoutMs)
      return true
    } catch {
      return false
    }
  }

  sendUserMessage(text: string): void {
    const prompt: AcpPromptContentBlock[] = [{ type: 'text', text }]
    if (!this.handshakeDone) {
      this.queued.push({ text, prompt })
      return
    }
    this.runPrompt(text, prompt)
  }

  async prepareUserTurn(message: OutgoingUserMessage): Promise<PreparedUserTurn> {
    const prompt = await buildAcpPrompt(
      message.content,
      this.ctx?.attachmentReader ?? getChatAttachmentReader()
    )
    return { id: message.id, line: JSON.stringify(prompt) }
  }

  private turnPrompt(
    message: OutgoingUserMessage,
    prepared?: PreparedUserTurn
  ): AcpPromptContentBlock[] | null {
    if (prepared?.id === message.id) return JSON.parse(prepared.line) as AcpPromptContentBlock[]
    if (!message.content.every((b) => b.type === 'text')) return null
    return message.content.map((b) => ({
      type: 'text',
      text: b.type === 'text' ? b.text : ''
    }))
  }

  sendUserTurn(message: OutgoingUserMessage, prepared?: PreparedUserTurn): Promise<void> {
    const prompt = this.turnPrompt(message, prepared)
    if (!prompt) {
      return Promise.reject(new Error('attachments were not prepared for this message'))
    }
    const text = userMessageText(message.content)
    if (!this.handshakeDone) this.queued.push({ text, prompt, messageId: message.id })
    else this.runPrompt(text, prompt, message.id)
    return Promise.resolve()
  }

  private runPrompt(text: string, prompt: AcpPromptContentBlock[], _messageId?: string): void {
    const client = this.client
    const ctx = this.ctx
    const sessionId = this.sessionId
    if (!client || !ctx || !sessionId || this.disposed) return

    const isCompact = text.trim() === '/compact' && prompt.length === 1 && prompt[0].type === 'text'
    if (isCompact) {
      this.emit(ctx, { kind: 'compact-status', phase: 'started' })
    }

    this.turnInFlight = true
    const startedAt = Date.now()
    client
      .request<AcpPromptResult>('session/prompt', { sessionId, prompt }, PROMPT_TIMEOUT_MS)
      .then((res) => {
        if (this.disposed) return
        this.turnInFlight = false
        this.closeStream(ctx)
        this.cancelTurnPermissions(ctx)
        const usage = usageFromAcp(res?.usage) ?? this.lastUsage
        if (res?.usage) this.lastUsage = usage
        const durationMs = Date.now() - startedAt
        const cancelled = res?.stopReason === 'cancelled'
        this.finishRunningCommands(ctx, cancelled ? 'killed' : 'completed')
        if (isCompact) {
          if (cancelled) {
            this.emit(ctx, { kind: 'compact-status', phase: 'failed', error: 'Cancelled' })
          } else {
            this.emit(ctx, { kind: 'compact-boundary', trigger: 'manual' })
            this.emit(ctx, { kind: 'compact-status', phase: 'succeeded' })
          }
        }
        this.emit(ctx, {
          kind: 'result',
          subtype: cancelled ? 'interrupted' : 'success',
          isError: false,
          durationMs,
          durationApiMs: durationMs,
          numTurns: 1,
          totalCostUsd: 0,
          stopReason: res?.stopReason ?? null,
          terminalReason: cancelled ? 'aborted_user' : null,
          text: null,
          modelUsage: {},
          usage,
          permissionDenials: []
        })
      })
      .catch((err) => {
        if (this.disposed) return
        this.turnInFlight = false
        this.closeStream(ctx)
        this.cancelTurnPermissions(ctx)
        this.finishRunningCommands(ctx, 'failed')
        const raw = err instanceof Error ? err.message : String(err)
        const formatted = formatAcpError(err)
        const message = formatted === raw ? `Antigravity turn failed: ${raw}` : formatted
        if (isCompact) {
          this.emit(ctx, { kind: 'compact-status', phase: 'failed', error: formatted })
        }
        this.emit(ctx, { kind: 'error', message })
        const durationMs = Date.now() - startedAt
        this.emit(ctx, {
          kind: 'result',
          subtype: 'error',
          isError: true,
          durationMs,
          durationApiMs: durationMs,
          numTurns: 1,
          totalCostUsd: 0,
          stopReason: null,
          terminalReason: null,
          text: null,
          modelUsage: {},
          usage: this.lastUsage,
          permissionDenials: []
        })
      })
  }

  async applyControl(request: Record<string, unknown>, timeoutMs = 30_000): Promise<unknown> {
    const subtype = typeof request.subtype === 'string' ? request.subtype : ''
    const client = this.client
    const sessionId = this.sessionId

    if (subtype === 'interrupt') {
      if (client && sessionId && this.turnInFlight) {
        client.notify('session/cancel', { sessionId })
        if (this.ctx) this.finishRunningCommands(this.ctx, 'killed')
      }
      return { ok: true }
    }

    if (!client || !sessionId || !this.handshakeDone) {
      throw new Error('Antigravity session is not ready')
    }

    if (subtype === 'set_model' && typeof request.model === 'string') {
      const res = await client.request<{ configOptions?: AcpConfigOption[] }>(
        'session/set_config_option',
        { sessionId, configId: 'model', value: request.model },
        timeoutMs
      )
      this.model = request.model
      if (res?.configOptions) {
        const effort = parseAcpModels(undefined, res.configOptions).currentEffort
        if (effort) {
          this.effort = effort
          if (this.ctx) this.emit(this.ctx, { kind: 'cli-effort', effort })
        }
      }
      return { ok: true }
    }

    if (subtype === 'set_effort' && typeof request.effort === 'string') {
      await client.request<{ configOptions?: AcpConfigOption[] }>(
        'session/set_config_option',
        { sessionId, configId: 'thought_level', value: request.effort },
        timeoutMs
      )
      this.effort = request.effort
      return { ok: true }
    }

    if (subtype === 'apply_flag_settings') {
      const level = (request.settings as { effortLevel?: unknown } | undefined)?.effortLevel
      if (typeof level === 'string') {
        await client.request<{ configOptions?: AcpConfigOption[] }>(
          'session/set_config_option',
          { sessionId, configId: 'thought_level', value: level },
          timeoutMs
        )
        this.effort = level
        return { ok: true }
      }
    }

    if (subtype === 'set_permission_mode' && typeof request.mode === 'string') {
      // `--dangerously-skip-permissions` is a process-level flag in `agy acp`:
      // reject crossings of the bypass boundary so `chat-handlers` respawns.
      if (request.mode === 'bypass' || this.mode === 'bypass') {
        throw new Error('Switching to or from bypass mode requires restarting Antigravity')
      }
      await client.request<{ configOptions?: AcpConfigOption[] }>(
        'session/set_config_option',
        { sessionId, configId: 'mode', value: request.mode },
        timeoutMs
      )
      this.mode = request.mode
      if (this.ctx) this.emit(this.ctx, { kind: 'permission-mode-changed', mode: request.mode })
      return { ok: true }
    }

    throw new Error(`Unsupported control request: ${subtype}`)
  }

  respondPermission(args: {
    requestId: string
    decision: PermissionDecision
    optionId?: string
  }): boolean {
    const client = this.client
    if (!client) return false
    const req = this.pendingPermissions.get(args.requestId)
    if (!req) return false
    this.pendingPermissions.delete(args.requestId)

    const optionId = pickPermissionOptionId(req.options, args.decision, args.optionId)
    if (optionId) {
      client.respond(req.id, { outcome: { outcome: 'selected', optionId } })
    } else {
      client.respond(req.id, { outcome: { outcome: 'cancelled' } })
    }

    if (this.ctx) {
      this.emit(this.ctx, {
        kind: 'permission-resolved',
        requestId: args.requestId,
        decision: args.decision,
        ...(args.optionId ? { optionId: args.optionId } : optionId ? { optionId } : {})
      })
    }

    if (args.decision.behavior === 'deny' && args.decision.interrupt && this.sessionId) {
      client.notify('session/cancel', { sessionId: this.sessionId })
    }
    return true
  }

  // ---- Side questions (/btw) ----

  async askSideQuestion(request: SideQuestionRequest, timeoutMs: number): Promise<SideAnswer> {
    if (!this.handshakeDone) await this.handshaking?.catch(() => undefined)
    const client = this.client
    const ctx = this.ctx
    const sessionId = this.sessionId
    if (!client || !ctx || !sessionId || this.disposed || !this.handshakeDone) {
      throw new Error('Antigravity is not ready yet')
    }
    if (this.sideRuns.has(request.requestId)) {
      throw new Error(`side question ${request.requestId} is already running`)
    }
    const run: SideRun = {
      requestId: request.requestId,
      forkId: null,
      streamed: '',
      ended: false,
      done: deferred<SideAnswer>()
    }
    this.sideRuns.set(run.requestId, run)
    const timer = setTimeout(() => {
      if (run.forkId) client.notify('session/cancel', { sessionId: run.forkId })
      this.endSide(run, new Error(`Side question timed out after ${Math.round(timeoutMs / 1000)}s`))
    }, timeoutMs)
    timer.unref?.()

    this.runSideQuestion(client, ctx, sessionId, run, request).catch((err: unknown) => {
      this.endSide(run, err instanceof Error ? err : new Error(String(err)))
    })

    try {
      return await run.done.promise
    } finally {
      clearTimeout(timer)
    }
  }

  cancelSideQuestion(requestId: string): void {
    const run = this.sideRuns.get(requestId)
    if (!run) return
    if (run.forkId && this.client) {
      this.client.notify('session/cancel', { sessionId: run.forkId })
    }
    this.endSide(run, new Error('Side question cancelled'))
  }

  private async runSideQuestion(
    client: AcpClient,
    ctx: ChatDriverContext,
    sessionId: string,
    run: SideRun,
    request: SideQuestionRequest
  ): Promise<void> {
    const forked = await client.request<AcpSessionResult>(
      'session/fork',
      { sessionId, cwd: ctx.cwd, mcpServers: [] },
      HANDSHAKE_TIMEOUT_MS
    )
    if (run.ended) {
      client.request('session/close', { sessionId: forked.sessionId }, 5_000).catch(() => undefined)
      return
    }
    run.forkId = forked.sessionId
    this.sideBySession.set(forked.sessionId, run)
    try {
      await client
        .request(
          'session/set_config_option',
          { sessionId: forked.sessionId, configId: 'mode', value: 'plan' },
          HANDSHAKE_TIMEOUT_MS
        )
        .catch(() => undefined)
      if (run.ended) return
      await client.request<AcpPromptResult>(
        'session/prompt',
        {
          sessionId: forked.sessionId,
          prompt: [{ type: 'text', text: buildSidePrompt(request) }]
        },
        PROMPT_TIMEOUT_MS
      )
      if (!run.ended) {
        const text = run.streamed.trim()
        this.endSide(run, { text: text || null })
      }
    } finally {
      this.sideBySession.delete(forked.sessionId)
      if (!this.disposed) {
        client
          .request('session/close', { sessionId: forked.sessionId }, 5_000)
          .catch(() => undefined)
      }
    }
  }

  private endSide(run: SideRun, outcome: SideAnswer | Error): void {
    if (run.ended) return
    run.ended = true
    this.sideRuns.delete(run.requestId)
    if (run.forkId) this.sideBySession.delete(run.forkId)
    if (outcome instanceof Error) run.done.reject(outcome)
    else run.done.resolve(outcome)
  }

  // ---- Inbound notification & server-request routing ----

  private onNotification(method: string, params: unknown): void {
    const ctx = this.ctx
    if (!ctx || this.disposed) return
    if (method !== 'session/update' || !isRecord(params)) return

    const targetSessionId = typeof params.sessionId === 'string' ? params.sessionId : null
    const update = isRecord(params.update) ? (params.update as unknown as AcpSessionUpdate) : null
    if (!update || typeof update.sessionUpdate !== 'string') return

    // Side-question isolation: never leak fork updates into the main timeline.
    if (targetSessionId && this.sideBySession.has(targetSessionId)) {
      const run = this.sideBySession.get(targetSessionId)!
      if (
        update.sessionUpdate === 'agent_message_chunk' &&
        update.content?.type === 'text' &&
        typeof update.content.text === 'string'
      ) {
        run.streamed += update.content.text
      }
      return
    }

    // Ignore notifications belonging to another unrelated session id.
    if (
      this.sessionId &&
      targetSessionId &&
      targetSessionId !== this.sessionId &&
      !this.historyAcc
    ) {
      return
    }

    if (this.historyAcc) {
      this.recordHistoryUpdate(this.historyAcc, update)
      return
    }

    switch (update.sessionUpdate) {
      case 'available_commands_update':
        this.onAvailableCommands(ctx, update.availableCommands)
        return
      case 'config_option_update':
        if (Array.isArray(update.configOptions)) {
          const effort = parseAcpModels(undefined, update.configOptions).currentEffort
          if (effort && effort !== this.effort) {
            this.effort = effort
            this.emit(ctx, { kind: 'cli-effort', effort })
          }
        }
        return
      case 'current_mode_update':
        if (typeof update.currentModeId === 'string' && update.currentModeId) {
          this.mode = update.currentModeId
          this.emit(ctx, { kind: 'permission-mode-changed', mode: update.currentModeId })
        }
        return
      case 'agent_thought_chunk':
        if (update.content?.type === 'text' && typeof update.content.text === 'string') {
          this.onChunk(ctx, update.messageId ?? 'thinking', 'thinking', update.content.text)
        }
        return
      case 'agent_message_chunk':
        if (update.content?.type === 'text' && typeof update.content.text === 'string') {
          this.onChunk(ctx, update.messageId ?? 'message', 'text', update.content.text)
        }
        return
      case 'tool_call':
      case 'tool_call_update':
        this.onToolUpdate(ctx, update as unknown as AcpToolCallUpdate)
        return
      case 'plan': {
        const steps = normalizeAcpPlanSteps(update.entries)
        if (steps.length > 0) this.emit(ctx, { kind: 'agent-plan', steps })
        return
      }
      case 'usage_update': {
        const used = typeof update.used === 'number' ? update.used : null
        const size = typeof update.size === 'number' ? update.size : null
        if (
          used !== null &&
          (!this.lastContext || this.lastContext.used !== used || this.lastContext.size !== size)
        ) {
          this.lastContext = { used, size }
          this.emit(ctx, { kind: 'context-usage', contextTokens: used, contextWindow: size })
        }
        const turnUsage = usageFromAcp(update._meta?.antigravity?.turnUsage)
        if (turnUsage) this.lastUsage = turnUsage
        return
      }
      case 'session_info_update':
        return
      default:
        return
    }
  }

  private onAvailableCommands(
    ctx: ChatDriverContext,
    commands: AcpAvailableCommand[] | undefined
  ): void {
    if (!Array.isArray(commands)) return
    const list: CliCommandDetailsEvent['commands'] = []
    const names: string[] = []
    for (const c of commands) {
      if (!c || typeof c.name !== 'string' || !c.name) continue
      names.push(c.name)
      list.push({
        name: c.name,
        description: typeof c.description === 'string' ? c.description : '',
        argumentHint: typeof c.input?.hint === 'string' ? c.input.hint : ''
      })
    }
    this.slashCommands = names
    this.emit(ctx, { kind: 'cli-command-details', commands: list })
  }

  private onToolUpdate(ctx: ChatDriverContext, update: AcpToolCallUpdate): void {
    if (!update.toolCallId) return
    const id = update.toolCallId
    let normalizedName = this.toolNames.get(id)
    if (!this.emittedTools.has(id)) {
      // Close any open text/thinking stream so ordering stays clean.
      this.closeStream(ctx)
      this.emittedTools.add(id)
      const normalized = normalizeAcpToolCall(update)
      normalizedName = normalized.name
      this.toolNames.set(id, normalized.name)
      this.emit(ctx, {
        kind: 'tool-call',
        id,
        name: normalized.name,
        input: normalized.input
      })
      if (normalized.name === 'Task') {
        this.emit(ctx, {
          kind: 'sub-agent',
          phase: 'in-flight',
          toolUseId: id,
          description:
            typeof normalized.input.description === 'string'
              ? normalized.input.description
              : undefined,
          raw: update
        })
      } else if (normalized.name === 'Bash') {
        const startedAt = Date.now()
        const description =
          typeof normalized.input.description === 'string'
            ? normalized.input.description
            : typeof normalized.input.command === 'string'
              ? normalized.input.command
              : undefined
        const initialText = extractAcpToolOutputText(update)
        const tail = tailUtf8(initialText)
        this.commands.set(id, {
          output: tail.output,
          totalBytes: tail.totalBytes,
          ended: false,
          startedAt,
          ...(description ? { description } : {})
        })
        this.emit(ctx, {
          kind: 'command-task',
          taskId: id,
          toolUseId: id,
          status: 'running',
          backgrounded: false,
          ...(description ? { description } : {}),
          startedAt
        })
      }
    } else if (normalizedName === 'Bash') {
      const cmd = this.commands.get(id)
      const text = extractAcpToolOutputText(update)
      if (cmd && text) {
        const tail = tailUtf8(text)
        cmd.output = tail.output
        cmd.totalBytes = tail.totalBytes
      }
    }

    if (
      (update.status === 'completed' || update.status === 'failed') &&
      !this.finishedTools.has(id)
    ) {
      this.finishedTools.add(id)
      const result = normalizeAcpToolResult(update)
      this.emit(ctx, {
        kind: 'tool-result',
        toolUseId: result.toolUseId,
        isError: result.isError,
        rawContent: result.rawContent,
        structured: result.structured
      })
      if (normalizedName === 'Task') {
        const summary = summaryFromResult(result.rawContent)
        this.emit(ctx, {
          kind: 'sub-agent',
          phase: result.isError ? 'failed' : 'completed',
          toolUseId: id,
          status: result.isError ? 'failed' : 'completed',
          ...(summary ? { summary } : {}),
          raw: update
        })
      } else if (normalizedName === 'Bash') {
        const cmd = this.commands.get(id)
        if (cmd) {
          if (result.rawContent) {
            const tail = tailUtf8(result.rawContent)
            cmd.output = tail.output
            cmd.totalBytes = tail.totalBytes
          }
          cmd.ended = true
          this.emit(ctx, {
            kind: 'command-task',
            taskId: id,
            toolUseId: id,
            status: result.isError ? 'failed' : 'completed',
            backgrounded: false,
            ...(cmd.description ? { description: cmd.description } : {}),
            startedAt: cmd.startedAt,
            endedAt: Date.now()
          })
        }
      }
    }
  }

  private finishRunningCommands(ctx: ChatDriverContext, status: CommandTaskStatus): void {
    const endedAt = Date.now()
    for (const [taskId, cmd] of this.commands) {
      if (cmd.ended) continue
      cmd.ended = true
      this.emit(ctx, {
        kind: 'command-task',
        taskId,
        toolUseId: taskId,
        status,
        backgrounded: false,
        ...(cmd.description ? { description: cmd.description } : {}),
        startedAt: cmd.startedAt,
        endedAt
      })
    }
  }

  commandTaskOutput(taskId: string): Promise<CommandTaskOutput> {
    const cmd = this.commands.get(taskId)
    if (!cmd) return Promise.resolve({ state: 'gone' })
    return Promise.resolve({
      state: cmd.ended ? 'ended' : 'running',
      output: cmd.output,
      totalBytes: cmd.totalBytes,
      truncated: cmd.totalBytes > MAX_COMMAND_OUTPUT_BYTES
    })
  }

  private onServerRequest(method: string, params: unknown, id: JsonRpcId): void {
    const ctx = this.ctx
    if (!ctx || this.disposed) return

    if (method !== 'session/request_permission') {
      this.client?.respondError(id, -32601, `Unhandled ACP server request: ${method}`)
      return
    }

    const p = (params ?? {}) as AcpRequestPermissionParams
    if (typeof p.sessionId === 'string' && this.sideBySession.has(p.sessionId)) {
      this.client?.respond(id, { outcome: { outcome: 'cancelled' } })
      return
    }

    const options = Array.isArray(p.options) ? p.options : []
    const toolCall = p.toolCall
    const normalized = toolCall ? normalizeAcpToolCall(toolCall) : { name: 'tool', input: {} }
    const requestId = String(id)
    const toolUseId = toolCall?.toolCallId ?? requestId
    const reason = acpAutoReviewReason(p._meta) ?? acpAutoReviewReason(toolCall?._meta)
    const description =
      normalized.name === 'Bash' && typeof normalized.input.command === 'string'
        ? normalized.input.command
        : typeof toolCall?.title === 'string'
          ? toolCall.title
          : undefined

    this.pendingPermissions.set(requestId, {
      id,
      options,
      sessionId: p.sessionId ?? this.sessionId ?? '',
      toolName: normalized.name,
      toolUseId
    })

    this.emit(ctx, {
      kind: 'permission-request',
      requestId,
      toolName: normalized.name,
      toolUseId,
      input: normalized.input,
      permissionSuggestions: { acpOptions: options },
      ...(description ? { description } : {}),
      ...(reason ? { decisionReason: reason } : {})
    })
  }

  private cancelTurnPermissions(ctx: ChatDriverContext): void {
    for (const requestId of [...this.pendingPermissions.keys()]) {
      this.pendingPermissions.delete(requestId)
      this.emit(ctx, { kind: 'permission-cancelled', requestId })
    }
  }

  // ---- Streaming bridge ----

  private onChunk(
    ctx: ChatDriverContext,
    messageId: string,
    blockType: 'text' | 'thinking',
    text: string
  ): void {
    if (!text) return
    if (this.streamMessageId !== messageId || this.streamBlockType !== blockType) {
      this.closeStream(ctx)
      this.streamMessageId = messageId
      this.streamBlockType = blockType
      this.emit(ctx, { kind: 'stream-message-start', messageId })
      this.emit(ctx, { kind: 'stream-block-start', blockIndex: 0, blockType })
    }
    this.emit(ctx, {
      kind: 'stream-block-delta',
      blockIndex: 0,
      deltaType: blockType,
      text
    })
  }

  private closeStream(ctx: ChatDriverContext): void {
    if (!this.streamMessageId) return
    this.emit(ctx, { kind: 'stream-block-stop', blockIndex: 0 })
    this.emit(ctx, { kind: 'stream-message-stop' })
    this.streamMessageId = null
    this.streamBlockType = null
  }

  // ---- History replay accumulator (`session/load`) ----

  private flushHistoryUser(acc: HistoryAccumulator): void {
    if (!acc.userText) return
    acc.events.push({
      kind: 'user-message',
      text: acc.userText,
      id: randomUUID(),
      content: [{ type: 'text', text: acc.userText }],
      history: true
    })
    acc.userText = ''
  }

  private flushHistoryOpen(acc: HistoryAccumulator): void {
    if (!acc.openKind || !acc.openText) {
      acc.openKind = null
      acc.openId = null
      acc.openText = ''
      return
    }
    const id = acc.openId ?? randomUUID()
    if (acc.openKind === 'thinking') {
      acc.events.push({
        kind: 'assistant-thinking',
        messageId: id,
        text: acc.openText,
        hasSignature: false
      })
    } else {
      acc.events.push({ kind: 'assistant-text', messageId: id, text: acc.openText })
    }
    acc.openKind = null
    acc.openId = null
    acc.openText = ''
  }

  private recordHistoryUpdate(acc: HistoryAccumulator, update: AcpSessionUpdate): void {
    switch (update.sessionUpdate) {
      case 'user_message_chunk':
        this.flushHistoryOpen(acc)
        if (update.content?.type === 'text' && typeof update.content.text === 'string') {
          acc.userText += update.content.text
        }
        return
      case 'agent_thought_chunk':
      case 'agent_message_chunk': {
        this.flushHistoryUser(acc)
        if (update.content?.type !== 'text' || typeof update.content.text !== 'string') return
        const kind = update.sessionUpdate === 'agent_thought_chunk' ? 'thinking' : 'text'
        const id = update.messageId ?? `${kind}-${acc.events.length}`
        if (acc.openKind !== kind || acc.openId !== id) {
          this.flushHistoryOpen(acc)
          acc.openKind = kind
          acc.openId = id
          acc.openText = update.content.text
        } else {
          acc.openText += update.content.text
        }
        return
      }
      case 'tool_call':
      case 'tool_call_update': {
        this.flushHistoryUser(acc)
        this.flushHistoryOpen(acc)
        const tc = update as unknown as AcpToolCallUpdate
        if (!tc.toolCallId) return
        const id = tc.toolCallId
        let normalizedName = acc.toolKinds.get(id)
        if (!acc.toolEmitted.has(id)) {
          acc.toolEmitted.add(id)
          const normalized = normalizeAcpToolCall(tc)
          normalizedName = normalized.name
          acc.toolKinds.set(id, normalized.name)
          acc.events.push({
            kind: 'tool-call',
            id,
            name: normalized.name,
            input: normalized.input
          })
          if (normalized.name === 'Task') {
            acc.events.push({
              kind: 'sub-agent',
              phase: 'in-flight',
              toolUseId: id,
              description:
                typeof normalized.input.description === 'string'
                  ? normalized.input.description
                  : undefined,
              raw: tc
            })
          }
        }
        if ((tc.status === 'completed' || tc.status === 'failed') && !acc.toolDone.has(id)) {
          acc.toolDone.add(id)
          const result = normalizeAcpToolResult(tc)
          acc.events.push({
            kind: 'tool-result',
            toolUseId: result.toolUseId,
            isError: result.isError,
            rawContent: result.rawContent,
            structured: result.structured
          })
          if (normalizedName === 'Task') {
            const summary = summaryFromResult(result.rawContent)
            acc.events.push({
              kind: 'sub-agent',
              phase: result.isError ? 'failed' : 'completed',
              toolUseId: id,
              status: result.isError ? 'failed' : 'completed',
              ...(summary ? { summary } : {}),
              raw: tc
            })
          }
        }
        return
      }
      case 'available_commands_update':
        if (Array.isArray(update.availableCommands)) {
          this.slashCommands = update.availableCommands
            .map((c) => c?.name)
            .filter((n): n is string => typeof n === 'string' && n.length > 0)
        }
        return
      default:
        return
    }
  }

  private flushHistoryAccumulator(): AgentEvent[] {
    const acc = this.historyAcc
    if (!acc) return []
    this.flushHistoryUser(acc)
    this.flushHistoryOpen(acc)
    return acc.events
  }

  extractSessionId(event: AgentEvent): string | null {
    return event.kind === 'turn-init' ? event.sessionId : null
  }

  dispose(): void {
    this.disposed = true
    for (const run of [...this.sideRuns.values()]) {
      this.endSide(run, new Error('session ended before the side question was answered'))
    }
    this.sideBySession.clear()
    this.pendingPermissions.clear()
    this.toolNames.clear()
    this.commands.clear()
    this.queued.length = 0
    this.client?.dispose()
  }

  private emit(ctx: ChatDriverContext, event: AgentEvent): void {
    ctx.emit(event)
  }
}

/**
 * `AgentBackend` for the `antigravity-chat` mode. Spawns `agy acp` (plus
 * `--dangerously-skip-permissions` when `chatMode === 'bypass'`).
 */
export const antigravityChatBackend: AgentBackend = {
  binaryName: 'agy',
  displayName: 'Antigravity',
  updateCommand: 'agy update',
  minTestedCliVersion: '1.6.4',
  mintsConversationId: true,
  buildSpawnArgs: (opts) => ({ args: ['acp', ...opts.providerFlags] }),
  createDriver: () => new AntigravityChatSession()
}
