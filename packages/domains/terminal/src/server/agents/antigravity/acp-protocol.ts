/**
 * ACP wire types and pure normalization helpers for Antigravity (`agy acp`).
 *
 * Verified against `agy 1.6.4`. Keeps protocol translation pure and directly
 * unit-testable without spawning a subprocess.
 *
 * @module agents/antigravity/acp-protocol
 */
import {
  CODEX_EFFORT_ORDER,
  type AgentPlanStep,
  type ChatModelEffort,
  type ChatModelInfo
} from '@slayzone/terminal-contracts'
import { AcpRpcError } from './acp-client'

// ---- Wire types ----

export interface AcpInitializeResult {
  protocolVersion?: number
  agentInfo?: { name?: string; version?: string }
  agentCapabilities?: Record<string, unknown>
  authMethods?: Array<{ id: string; name: string; description?: string }>
}

export interface AcpAvailableModel {
  modelId: string
  name?: string
  description?: string
}

export interface AcpModelsState {
  availableModels?: AcpAvailableModel[]
  currentModelId?: string
}

export interface AcpConfigSelectOption {
  value: string
  name?: string
  description?: string
}

export interface AcpConfigOption {
  id: string
  name?: string
  category?: string
  type?: string
  currentValue?: string
  options?: AcpConfigSelectOption[]
}

export interface AcpModeOption {
  id: string
  name?: string
  description?: string
}

export interface AcpModesState {
  currentModeId?: string
  availableModes?: AcpModeOption[]
}

export interface AcpSessionResult {
  sessionId: string
  models?: AcpModelsState
  modes?: AcpModesState
  configOptions?: AcpConfigOption[]
  _meta?: Record<string, unknown>
}

export interface AcpUsage {
  inputTokens?: number
  outputTokens?: number
  cachedReadTokens?: number
  cachedWriteTokens?: number
  thoughtTokens?: number
  totalTokens?: number
}

export interface AcpToolContentDiff {
  type: 'diff'
  path?: string
  oldText?: string
  newText?: string
}

export interface AcpToolContentText {
  type: 'content'
  content?: { type?: string; text?: string }
}

export type AcpToolContentBlock = AcpToolContentDiff | AcpToolContentText | Record<string, unknown>

export interface AcpToolCallUpdate {
  sessionUpdate?: 'tool_call' | 'tool_call_update'
  toolCallId: string
  name?: string
  args?: Record<string, unknown>
  rawInput?: Record<string, unknown>
  rawOutput?: unknown
  status?: 'pending' | 'in_progress' | 'completed' | 'failed' | string
  kind?: string
  title?: string
  locations?: Array<{ path?: string; line?: number }>
  content?: AcpToolContentBlock[]
  _meta?: Record<string, unknown>
}

export interface AcpAvailableCommand {
  name: string
  description?: string
  input?: { hint?: string }
}

export interface AcpPlanEntry {
  content: string
  priority?: string
  status?: 'pending' | 'in_progress' | 'completed' | string
}

export interface AcpSessionUpdate {
  sessionUpdate: string
  content?: { type?: string; text?: string }
  messageId?: string
  availableCommands?: AcpAvailableCommand[]
  configOptions?: AcpConfigOption[]
  currentModeId?: string
  entries?: AcpPlanEntry[]
  used?: number
  size?: number
  title?: string
  toolCallId?: string
  name?: string
  args?: Record<string, unknown>
  rawInput?: Record<string, unknown>
  rawOutput?: unknown
  status?: string
  kind?: string
  locations?: Array<{ path?: string; line?: number }>
  _meta?: {
    antigravity?: {
      turnUsage?: AcpUsage
      autoReview?: {
        decision?: string
        mode?: string
        trigger?: { type?: string; detail?: string }
      }
    }
  }
}

export interface AcpPermissionOption {
  optionId: string
  name: string
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' | string
}

export interface AcpRequestPermissionParams {
  sessionId?: string
  toolCall?: AcpToolCallUpdate
  options?: AcpPermissionOption[]
  _meta?: {
    antigravity?: {
      autoReview?: {
        decision?: string
        mode?: string
        trigger?: { type?: string; detail?: string }
      }
    }
  }
}

export interface AcpPromptResult {
  stopReason?: string
  usage?: AcpUsage
}

export type AcpPromptContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'resource'; resource: { uri: string; mimeType?: string; text: string } }

// ---- Helpers ----

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined
}

function effortLabel(id: string): string {
  if (id === 'xhigh') return 'Extra'
  return id ? id[0].toUpperCase() + id.slice(1) : id
}

function effortRank(id: string): number {
  const i = CODEX_EFFORT_ORDER.indexOf(id)
  return i === -1 ? CODEX_EFFORT_ORDER.length : i
}

/**
 * Derive picker models + per-model efforts from ACP `models` + `configOptions`.
 *
 * `configOptions` lists base model ids (e.g. `gemini-4-neon`) and the current
 * `thought_level`, while `models.availableModels` enumerates concrete variants
 * (`gemini-4-neon-low`, `gemini-4-neon-high`, ...). Matching `${baseId}-` lets
 * each model advertise its exact supported efforts.
 */
export function parseAcpModels(
  modelsState?: AcpModelsState,
  configOptions?: AcpConfigOption[]
): {
  models: ChatModelInfo[]
  currentModel: string | null
  currentEffort: string | null
  currentMode: string | null
} {
  const modelOpt = configOptions?.find((c) => c.id === 'model')
  const effortOpt = configOptions?.find((c) => c.id === 'thought_level')
  const modeOpt = configOptions?.find((c) => c.id === 'mode')

  const available = modelsState?.availableModels ?? []
  const currentEffort = str(effortOpt?.currentValue) ?? null
  const currentMode = str(modeOpt?.currentValue) ?? null
  const rawCurrentModelId = str(modelsState?.currentModelId) ?? null

  if (modelOpt?.options && modelOpt.options.length > 0) {
    const currentModel =
      str(modelOpt.currentValue) ??
      (rawCurrentModelId
        ? (modelOpt.options.find(
            (o) => rawCurrentModelId === o.value || rawCurrentModelId.startsWith(`${o.value}-`)
          )?.value ?? rawCurrentModelId)
        : null)

    const effortNameMap = new Map<string, string>()
    for (const opt of effortOpt?.options ?? []) {
      if (opt.value && opt.name) effortNameMap.set(opt.value, opt.name)
    }

    const parsed: ChatModelInfo[] = modelOpt.options.map((opt) => {
      const prefix = `${opt.value}-`
      const matchedEfforts: string[] = []
      for (const variant of available) {
        if (!variant.modelId.startsWith(prefix)) continue
        const suffix = variant.modelId.slice(prefix.length)
        if (!suffix) continue
        if (!matchedEfforts.includes(suffix)) matchedEfforts.push(suffix)
      }
      const defaultEffort = matchedEfforts[0]
      const sortedEfforts = [...matchedEfforts].sort((a, b) => effortRank(a) - effortRank(b))
      const efforts: ChatModelEffort[] = sortedEfforts.map((id) => ({
        id,
        label: effortNameMap.get(id) ?? effortLabel(id)
      }))
      return {
        id: opt.value,
        label: opt.name || opt.value,
        ...(opt.description ? { description: opt.description } : {}),
        supportsEffort: efforts.length > 0,
        ...(opt.value === currentModel ? { isDefault: true } : {}),
        ...(defaultEffort ? { defaultEffort } : {}),
        efforts
      }
    })

    return { models: parsed, currentModel, currentEffort, currentMode }
  }

  // Fallback: no configOptions model entry — map availableModels directly.
  const fallback: ChatModelInfo[] = available.map((m) => ({
    id: m.modelId,
    label: m.name || m.modelId,
    ...(m.description ? { description: m.description } : {}),
    supportsEffort: false,
    ...(m.modelId === rawCurrentModelId ? { isDefault: true } : {}),
    efforts: []
  }))

  return { models: fallback, currentModel: rawCurrentModelId, currentEffort, currentMode }
}

// ---- Structured patch diff ----

export interface StructuredPatchHunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: string[]
}

function splitLines(text: string): string[] {
  if (!text) return []
  const normalized = text.endsWith('\n') ? text.slice(0, -1) : text
  return normalized.split('\n')
}

/**
 * Compute Claude-compatible `structuredPatch` hunks between `oldText` and
 * `newText` with up to 3 lines of context. Zero-dependency LCS diff over the
 * trimmed changed region (fast for typical edit hunks and safe on large files).
 */
export function computeStructuredPatch(
  oldText: string,
  newText: string,
  context = 3
): StructuredPatchHunk[] {
  const a = splitLines(oldText)
  const b = splitLines(newText)
  if (a.length === 0 && b.length === 0) return []

  // Trim shared prefix and suffix to keep the DP table small.
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++
  }

  const aMid = a.slice(prefix, a.length - suffix)
  const bMid = b.slice(prefix, b.length - suffix)
  if (aMid.length === 0 && bMid.length === 0) return []

  const ops: Array<{ type: ' ' | '-' | '+'; line: string; oldIdx: number; newIdx: number }> = []
  const maxCells = 250_000
  if (aMid.length * bMid.length <= maxCells) {
    const m = aMid.length
    const n = bMid.length
    const dp = new Int32Array((m + 1) * (n + 1))
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (aMid[i] === bMid[j]) dp[i * (n + 1) + j] = dp[(i + 1) * (n + 1) + (j + 1)] + 1
        else {
          const down = dp[(i + 1) * (n + 1) + j]
          const right = dp[i * (n + 1) + (j + 1)]
          dp[i * (n + 1) + j] = down >= right ? down : right
        }
      }
    }
    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        ops.push({ type: ' ', line: aMid[i], oldIdx: prefix + i, newIdx: prefix + j })
        i++
        j++
      } else if (dp[(i + 1) * (n + 1) + j] >= dp[i * (n + 1) + (j + 1)]) {
        ops.push({ type: '-', line: aMid[i], oldIdx: prefix + i, newIdx: prefix + j })
        i++
      } else {
        ops.push({ type: '+', line: bMid[j], oldIdx: prefix + i, newIdx: prefix + j })
        j++
      }
    }
    while (i < m) {
      ops.push({ type: '-', line: aMid[i], oldIdx: prefix + i, newIdx: prefix + j })
      i++
    }
    while (j < n) {
      ops.push({ type: '+', line: bMid[j], oldIdx: prefix + i, newIdx: prefix + j })
      j++
    }
  } else {
    // Very large hunk: emit single delete+insert block to stay bounded.
    for (let i = 0; i < aMid.length; i++) {
      ops.push({ type: '-', line: aMid[i], oldIdx: prefix + i, newIdx: prefix })
    }
    for (let j = 0; j < bMid.length; j++) {
      ops.push({ type: '+', line: bMid[j], oldIdx: prefix + aMid.length, newIdx: prefix + j })
    }
  }

  // Group changed ops into hunks with surrounding context.
  const fullOps: typeof ops = []
  for (let i = 0; i < prefix; i++) fullOps.push({ type: ' ', line: a[i], oldIdx: i, newIdx: i })
  fullOps.push(...ops)
  for (let i = 0; i < suffix; i++) {
    const oldIdx = a.length - suffix + i
    const newIdx = b.length - suffix + i
    fullOps.push({ type: ' ', line: a[oldIdx], oldIdx, newIdx })
  }

  const changedIndices: number[] = []
  for (let i = 0; i < fullOps.length; i++) {
    if (fullOps[i].type !== ' ') changedIndices.push(i)
  }
  if (changedIndices.length === 0) return []

  const hunks: StructuredPatchHunk[] = []
  let start = Math.max(0, changedIndices[0] - context)
  let end = Math.min(fullOps.length - 1, changedIndices[0] + context)

  const flushHunk = (from: number, to: number): void => {
    const slice = fullOps.slice(from, to + 1)
    let oldLines = 0
    let newLines = 0
    const lines: string[] = []
    for (const op of slice) {
      lines.push(`${op.type}${op.line}`)
      if (op.type !== '+') oldLines++
      if (op.type !== '-') newLines++
    }
    const first = slice[0]
    hunks.push({
      oldStart: oldLines === 0 ? first.oldIdx : first.oldIdx + 1,
      oldLines,
      newStart: newLines === 0 ? first.newIdx : first.newIdx + 1,
      newLines,
      lines
    })
  }

  for (let k = 1; k < changedIndices.length; k++) {
    const idx = changedIndices[k]
    const nextStart = Math.max(0, idx - context)
    if (nextStart <= end + 1) {
      end = Math.min(fullOps.length - 1, idx + context)
    } else {
      flushHunk(start, end)
      start = nextStart
      end = Math.min(fullOps.length - 1, idx + context)
    }
  }
  flushHunk(start, end)
  return hunks
}

// ---- Tool normalization ----

export interface NormalizedToolCall {
  name: string
  input: Record<string, unknown>
}

function toolArgs(update: AcpToolCallUpdate): Record<string, unknown> {
  if (isRecord(update.rawInput)) return update.rawInput
  if (isRecord(update.args)) return update.args
  return {}
}

function firstDiff(update: AcpToolCallUpdate): AcpToolContentDiff | null {
  if (!Array.isArray(update.content)) return null
  for (const block of update.content) {
    if (isRecord(block) && block.type === 'diff') return block as unknown as AcpToolContentDiff
  }
  return null
}

function firstLocationPath(update: AcpToolCallUpdate): string | undefined {
  return str(update.locations?.[0]?.path)
}

export function extractAcpToolOutputText(update: AcpToolCallUpdate): string {
  if (Array.isArray(update.content)) {
    const texts: string[] = []
    for (const block of update.content) {
      if (
        isRecord(block) &&
        block.type === 'content' &&
        isRecord(block.content) &&
        typeof block.content.text === 'string'
      ) {
        texts.push(block.content.text)
      }
    }
    if (texts.length > 0) return texts.join('\n')
  }
  if (typeof update.rawOutput === 'string') return update.rawOutput
  if (isRecord(update.rawOutput) && typeof update.rawOutput.output === 'string') {
    return update.rawOutput.output
  }
  if (update.rawOutput !== undefined && update.rawOutput !== null) {
    try {
      return JSON.stringify(update.rawOutput)
    } catch {
      return String(update.rawOutput)
    }
  }
  return ''
}

/** Map an Antigravity ACP tool call onto SlayZone's built-in tool card vocabulary. */
export function normalizeAcpToolCall(update: AcpToolCallUpdate): NormalizedToolCall {
  const args = toolArgs(update)
  const rawName = str(update.name) ?? str(update.kind) ?? 'tool'
  const diff = firstDiff(update)

  switch (rawName) {
    case 'read_file':
    case 'view_file': {
      const filePath =
        str(args.Path) ??
        str(args.AbsolutePath) ??
        str(args.path) ??
        firstLocationPath(update) ??
        ''
      return { name: 'Read', input: { ...args, file_path: filePath } }
    }
    case 'edit_file':
    case 'replace_file_content':
    case 'multi_replace_file_content': {
      const filePath =
        str(args.Path) ??
        str(args.TargetFile) ??
        str(args.path) ??
        str(diff?.path) ??
        firstLocationPath(update) ??
        ''
      const oldString =
        typeof args.Target === 'string'
          ? args.Target
          : typeof args.TargetContent === 'string'
            ? args.TargetContent
            : typeof diff?.oldText === 'string'
              ? diff.oldText
              : ''
      const newString =
        typeof args.Replacement === 'string'
          ? args.Replacement
          : typeof args.ReplacementContent === 'string'
            ? args.ReplacementContent
            : typeof diff?.newText === 'string'
              ? diff.newText
              : ''
      return {
        name: 'Edit',
        input: { ...args, file_path: filePath, old_string: oldString, new_string: newString }
      }
    }
    case 'write_file':
    case 'write_to_file': {
      const filePath =
        str(args.Path) ??
        str(args.TargetFile) ??
        str(args.path) ??
        str(diff?.path) ??
        firstLocationPath(update) ??
        ''
      const content =
        typeof args.Content === 'string'
          ? args.Content
          : typeof args.CodeContent === 'string'
            ? args.CodeContent
            : typeof diff?.newText === 'string'
              ? diff.newText
              : ''
      return { name: 'Write', input: { ...args, file_path: filePath, content } }
    }
    case 'run_command': {
      const command = str(args.CommandLine) ?? str(args.command) ?? str(update.title) ?? ''
      const description = str(args.toolSummary) ?? str(args.description)
      return {
        name: 'Bash',
        input: { ...args, command, ...(description ? { description } : {}) }
      }
    }
    case 'grep_search': {
      const pattern = str(args.Query) ?? str(args.pattern) ?? ''
      const path = str(args.SearchPath) ?? str(args.path)
      return { name: 'Grep', input: { ...args, pattern, ...(path ? { path } : {}) } }
    }
    case 'find_by_name':
    case 'list_dir': {
      const pattern = str(args.Pattern) ?? str(args.pattern) ?? '*'
      const path = str(args.SearchDirectory) ?? str(args.DirectoryPath) ?? str(args.path)
      return { name: 'Glob', input: { ...args, pattern, ...(path ? { path } : {}) } }
    }
    case 'search_web': {
      const query = str(args.query) ?? str(args.Query) ?? ''
      return { name: 'WebSearch', input: { ...args, query } }
    }
    case 'read_url_content': {
      const url = str(args.Url) ?? str(args.url) ?? ''
      return { name: 'WebFetch', input: { ...args, url } }
    }
    case 'invoke_subagent': {
      const description = str(args.Role) ?? str(args.TypeName) ?? 'Subagent'
      const subagentType = str(args.TypeName)
      return {
        name: 'Task',
        input: {
          ...args,
          description,
          ...(subagentType ? { subagent_type: subagentType } : {})
        }
      }
    }
    default:
      return { name: rawName, input: args }
  }
}

export interface NormalizedToolResult {
  toolUseId: string
  isError: boolean
  rawContent: string
  structured: Record<string, unknown>
}

/** Map a completed/failed ACP tool update onto `ToolResultEvent` fields. */
export function normalizeAcpToolResult(update: AcpToolCallUpdate): NormalizedToolResult {
  const args = toolArgs(update)
  const rawName = str(update.name) ?? str(update.kind) ?? 'tool'
  const diff = firstDiff(update)
  const isError = update.status === 'failed'
  const rawContent = extractAcpToolOutputText(update)

  if (
    rawName === 'edit_file' ||
    rawName === 'replace_file_content' ||
    rawName === 'multi_replace_file_content'
  ) {
    const filePath =
      str(diff?.path) ??
      str(args.Path) ??
      str(args.TargetFile) ??
      str(args.path) ??
      firstLocationPath(update) ??
      ''
    const oldText =
      typeof diff?.oldText === 'string'
        ? diff.oldText
        : typeof args.Target === 'string'
          ? args.Target
          : typeof args.TargetContent === 'string'
            ? args.TargetContent
            : ''
    const newText =
      typeof diff?.newText === 'string'
        ? diff.newText
        : typeof args.Replacement === 'string'
          ? args.Replacement
          : typeof args.ReplacementContent === 'string'
            ? args.ReplacementContent
            : ''
    const structuredPatch = isError ? [] : computeStructuredPatch(oldText, newText)
    return {
      toolUseId: update.toolCallId,
      isError,
      rawContent,
      structured: { filePath, structuredPatch }
    }
  }

  if (rawName === 'write_file' || rawName === 'write_to_file') {
    const filePath =
      str(diff?.path) ??
      str(args.Path) ??
      str(args.TargetFile) ??
      str(args.path) ??
      firstLocationPath(update) ??
      ''
    const newText =
      typeof diff?.newText === 'string'
        ? diff.newText
        : typeof args.Content === 'string'
          ? args.Content
          : typeof args.CodeContent === 'string'
            ? args.CodeContent
            : ''
    if (diff && typeof diff.oldText === 'string' && diff.oldText.length > 0) {
      return {
        toolUseId: update.toolCallId,
        isError,
        rawContent,
        structured: {
          filePath,
          structuredPatch: isError ? [] : computeStructuredPatch(diff.oldText, newText)
        }
      }
    }
    return {
      toolUseId: update.toolCallId,
      isError,
      rawContent,
      structured: { type: 'create', filePath, content: newText }
    }
  }

  const structured: Record<string, unknown> = isRecord(update.rawOutput)
    ? { ...update.rawOutput }
    : { output: rawContent }
  if (rawName === 'run_command' && rawContent && typeof structured.stdout !== 'string') {
    structured.stdout = rawContent
  }
  return { toolUseId: update.toolCallId, isError, rawContent, structured }
}

/** Readable reason from `_meta.antigravity.autoReview`, when present. */
export function acpAutoReviewReason(meta: unknown): string | undefined {
  if (!isRecord(meta)) return undefined
  const ag = isRecord(meta.antigravity) ? meta.antigravity : null
  const review = ag && isRecord(ag.autoReview) ? ag.autoReview : null
  if (!review) return undefined
  const trigger = isRecord(review.trigger) ? review.trigger : null
  const detail = str(trigger?.detail)
  const mode = str(review.mode)
  const decision = str(review.decision)
  if (detail && mode) return `Escalated in ${mode} mode (${detail})`
  if (detail) return detail
  if (decision && mode) return `Review ${decision} in ${mode} mode`
  return undefined
}

/** Map ACP plan entries onto SlayZone's `AgentPlanStep[]`. */
export function normalizeAcpPlanSteps(entries: AcpPlanEntry[] | undefined): AgentPlanStep[] {
  if (!Array.isArray(entries)) return []
  return entries
    .filter((e) => e && typeof e.content === 'string')
    .map((e) => ({
      step: e.content,
      status:
        e.status === 'completed'
          ? 'completed'
          : e.status === 'in_progress'
            ? 'inProgress'
            : 'pending'
    }))
}

/** True when a session resume/load error means the saved conversation no longer exists. */
export function isAcpSessionNotFound(err: unknown): boolean {
  if (!(err instanceof AcpRpcError)) return false
  return /not found|no such session|unknown session|does not exist|no conversation/i.test(
    err.message
  )
}

/** True when the server does not implement the requested JSON-RPC method. */
export function isAcpMethodNotFound(err: unknown): boolean {
  return err instanceof AcpRpcError && err.code === -32601
}

const AUTH_ERROR_RE =
  /unauthenticated|not (?:logged in|signed in|authenticated)|login required|401/i

/** Actionable user-facing message for ACP errors, translating auth failures. */
export function formatAcpError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  if (AUTH_ERROR_RE.test(message)) {
    return 'Antigravity is not signed in. Run `agy login` in a terminal, then press Retry.'
  }
  return message
}
