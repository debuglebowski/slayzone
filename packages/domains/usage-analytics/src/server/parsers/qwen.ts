/**
 * Qwen Code usage. Qwen (a Gemini CLI descendant) writes one JSONL chat log per
 * conversation at `<config>/projects/<project>/chats/<chat>.jsonl`; assistant
 * entries carry Gemini-style `usageMetadata` token counts.
 */
import { createReadStream } from 'fs'
import { readdir, stat } from 'fs/promises'
import { createHash } from 'crypto'
import { join, resolve } from 'path'
import { homedir } from 'os'
import type { UsageRecord } from '../../shared/types'
import type { ParseResult } from './claude'

type Cursor = { offset: number; modifiedMs: number }

interface QwenUsageMetadata {
  promptTokenCount?: number
  candidatesTokenCount?: number
  cachedContentTokenCount?: number
  thoughtsTokenCount?: number
}

interface QwenLogEntry {
  type?: string
  uuid?: string
  sessionId?: string
  timestamp?: string
  model?: string
  cwd?: string
  usageMetadata?: QwenUsageMetadata
}

const NEWLINE = 0x0a

function qwenConfigDir(): string {
  // Annotated: Expo's ambient types (the mobile app's typecheck) make env values `any`.
  const fromEnv: string | undefined = process.env.QWEN_CONFIG_DIR
  return fromEnv ? fromEnv : join(homedir(), '.qwen')
}

async function listDir(dir: string): Promise<string[]> {
  return readdir(dir).catch(() => [] as string[])
}

/** Every `chats/*.jsonl` under the config dir's projects, as absolute paths. */
async function findChatLogs(): Promise<string[]> {
  const projectsRoot = resolve(qwenConfigDir(), 'projects')
  const logs: string[] = []
  for (const project of await listDir(projectsRoot)) {
    const chatsDir = join(projectsRoot, project, 'chats')
    for (const name of await listDir(chatsDir)) {
      if (name.endsWith('.jsonl')) logs.push(join(chatsDir, name))
    }
  }
  return logs
}

const md5 = (text: string) => createHash('md5').update(text).digest('hex')

/**
 * The record id the hub dedupes on. It may only depend on the entry (and, for
 * entries with no identity of their own, the file + exact line) — never on the
 * offset the read started from.
 */
function recordId(entry: QwenLogEntry, filePath: string, line: string): string {
  const parts = [entry.uuid, entry.sessionId, entry.timestamp]
  if (parts.every((part) => part == null)) return md5(`qwen:fallback:${filePath}:${line}`)
  return md5(`qwen:${parts.map((part) => part ?? '').join(':')}`)
}

function toRecord(line: string, filePath: string): UsageRecord | null {
  let entry: QwenLogEntry
  try {
    entry = JSON.parse(line)
  } catch {
    return null
  }
  if (entry?.type !== 'assistant' || !entry.usageMetadata) return null
  const tokens = entry.usageMetadata
  return {
    id: recordId(entry, filePath, line),
    provider: 'qwen-code',
    model: entry.model ?? 'unknown',
    sessionId: entry.sessionId ?? null,
    timestamp: entry.timestamp ?? new Date().toISOString(),
    inputTokens: tokens.promptTokenCount ?? 0,
    outputTokens: tokens.candidatesTokenCount ?? 0,
    cacheReadTokens: tokens.cachedContentTokenCount ?? 0,
    cacheWriteTokens: 0,
    reasoningTokens: tokens.thoughtsTokenCount ?? 0,
    cwd: entry.cwd ?? null,
    taskId: null
  }
}

/**
 * Read `filePath` from byte `start` to its end, handing each line (without its
 * line break) to `onLine`. Lines are cut on raw bytes so a multi-byte character
 * is never split across chunks. Resolves with the number of bytes read.
 */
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

async function parseLog(filePath: string, cursor: Cursor | undefined): Promise<ParseResult | null> {
  const info = await stat(filePath).catch(() => null)
  if (!info) return null
  if (cursor && info.mtimeMs <= cursor.modifiedMs) return null

  const startOffset = cursor?.offset ?? 0
  const records: UsageRecord[] = []
  const consumed = await readLinesFrom(filePath, startOffset, (line) => {
    if (line.length === 0) return
    const record = toRecord(line, filePath)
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

export async function parseQwenFiles(
  getLastOffset: (filePath: string) => { offset: number; modifiedMs: number } | undefined
): Promise<ParseResult[]> {
  const results: ParseResult[] = []
  // One file at a time: a large Qwen history can hold thousands of chat logs.
  for (const filePath of await findChatLogs()) {
    const result = await parseLog(filePath, getLastOffset(filePath))
    if (result) results.push(result)
  }
  return results
}
