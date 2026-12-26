/**
 * Antigravity CLI (`agy`) usage parser.
 *
 * Scans `<baseDir>/<sessionId>/.system_generated/logs/transcript.jsonl`
 * (default `~/.gemini/antigravity-cli/brain`) and parses `PLANNER_RESPONSE`
 * lines carrying token usage into normalized `UsageRecord`s.
 *
 * Electron-free and DB-free: uses `fs` + `crypto` only.
 */
import { createHash } from 'crypto'
import { createReadStream } from 'fs'
import { readdir, stat } from 'fs/promises'
import { homedir } from 'os'
import { join } from 'path'
import type { UsageRecord } from '../../shared/types'
import type { ParseResult } from './claude'

type Cursor = { offset: number; modifiedMs: number }

interface AntigravityTranscriptLine {
  type?: string
  model?: string
  step_index?: number | string
  created_at?: string
  input_tokens?: number
  cache_read_tokens?: number
  output_tokens?: number
}

const NEWLINE = 0x0a

function defaultBaseDir(): string {
  return join(homedir(), '.gemini', 'antigravity-cli', 'brain')
}

async function listDir(dir: string): Promise<string[]> {
  return readdir(dir).catch(() => [] as string[])
}

function recordId(sessionId: string, entry: AntigravityTranscriptLine): string {
  const step = entry.step_index ?? ''
  const createdAt = entry.created_at ?? ''
  return createHash('sha256')
    .update(`antigravity:${sessionId}:${step}:${createdAt}`)
    .digest('hex')
    .slice(0, 32)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function toRecord(line: string, sessionId: string): UsageRecord | null {
  let entry: AntigravityTranscriptLine
  try {
    entry = JSON.parse(line) as AntigravityTranscriptLine
  } catch {
    return null
  }
  if (!entry || typeof entry !== 'object') return null
  const isPlanner = entry.type === 'PLANNER_RESPONSE'
  const hasUsage = isFiniteNumber(entry.input_tokens) || isFiniteNumber(entry.output_tokens)
  if (!isPlanner && !hasUsage) return null
  if (!hasUsage) return null
  if (typeof entry.model !== 'string' || !entry.model) return null

  return {
    id: recordId(sessionId, entry),
    provider: 'antigravity',
    model: entry.model,
    sessionId,
    timestamp:
      typeof entry.created_at === 'string' && entry.created_at
        ? entry.created_at
        : new Date().toISOString(),
    inputTokens: isFiniteNumber(entry.input_tokens) ? entry.input_tokens : 0,
    outputTokens: isFiniteNumber(entry.output_tokens) ? entry.output_tokens : 0,
    cacheReadTokens: isFiniteNumber(entry.cache_read_tokens) ? entry.cache_read_tokens : 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    cwd: null,
    taskId: null
  }
}

async function readLinesFrom(
  filePath: string,
  start: number,
  onLine: (line: string) => void
): Promise<number> {
  let consumed = 0
  let pending: Buffer = Buffer.alloc(0)
  const emit = (bytes: Buffer) => {
    const text = bytes.toString('utf8')
    onLine(text.endsWith('\r') ? text.slice(0, -1) : text)
  }
  for await (const chunk of createReadStream(filePath, { start })) {
    const bytes = chunk as Buffer
    consumed += bytes.length
    let buffered = pending.length > 0 ? Buffer.concat([pending, bytes]) : bytes
    let cut = buffered.indexOf(NEWLINE)
    while (cut !== -1) {
      emit(buffered.subarray(0, cut))
      buffered = buffered.subarray(cut + 1)
      cut = buffered.indexOf(NEWLINE)
    }
    pending = buffered
  }
  if (pending.length > 0) emit(pending)
  return consumed
}

async function parseTranscript(
  filePath: string,
  sessionId: string,
  cursor: Cursor | undefined
): Promise<ParseResult | null> {
  const info = await stat(filePath).catch(() => null)
  if (!info) return null
  if (cursor && info.mtimeMs <= cursor.modifiedMs) return null

  const startOffset = cursor && info.size >= cursor.offset ? cursor.offset : 0
  const records: UsageRecord[] = []
  const consumed = await readLinesFrom(filePath, startOffset, (line) => {
    if (!line.trim()) return
    const record = toRecord(line, sessionId)
    if (record) records.push(record)
  }).catch(() => null)
  if (consumed === null) return null

  return {
    records,
    sourceFile: filePath,
    fileMtimeMs: info.mtimeMs,
    endOffset: startOffset + consumed
  }
}

export async function parseAntigravityFiles(
  getLastOffset: (filePath: string) => Cursor | undefined,
  baseDir: string = defaultBaseDir()
): Promise<ParseResult[]> {
  const results: ParseResult[] = []
  for (const sessionId of await listDir(baseDir)) {
    const filePath = join(baseDir, sessionId, '.system_generated', 'logs', 'transcript.jsonl')
    const result = await parseTranscript(filePath, sessionId, getLastOffset(filePath))
    if (result) results.push(result)
  }
  return results
}
