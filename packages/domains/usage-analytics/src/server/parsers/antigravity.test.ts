import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseAntigravityFiles } from './antigravity'

const tempDirs: string[] = []

function makeTempBase(): string {
  const dir = mkdtempSync(join(tmpdir(), 'slz-agy-usage-'))
  tempDirs.push(dir)
  return dir
}

function writeTranscript(baseDir: string, sessionId: string, content: string): string {
  const logDir = join(baseDir, sessionId, '.system_generated', 'logs')
  mkdirSync(logDir, { recursive: true })
  const filePath = join(logDir, 'transcript.jsonl')
  writeFileSync(filePath, content, 'utf8')
  return filePath
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('parseAntigravityFiles', () => {
  it('returns empty array when baseDir does not exist', async () => {
    const results = await parseAntigravityFiles(() => undefined, join(makeTempBase(), 'missing'))
    expect(results).toEqual([])
  })

  it('parses PLANNER_RESPONSE lines and skips malformed/non-usage entries', async () => {
    const base = makeTempBase()
    const filePath = writeTranscript(
      base,
      'sess-abc',
      [
        '{not json',
        JSON.stringify({ type: 'USER_INPUT', text: 'hi' }),
        JSON.stringify({
          type: 'PLANNER_RESPONSE',
          model: 'gemini-4-neon',
          step_index: 1,
          created_at: '2026-12-26T10:00:00.000Z',
          input_tokens: 120,
          cache_read_tokens: 40,
          output_tokens: 30
        }),
        JSON.stringify({
          type: 'PLANNER_RESPONSE',
          model: 'gemini-4-neon',
          step_index: 2,
          created_at: '2026-12-26T10:01:00.000Z'
        })
      ].join('\n') + '\n'
    )

    const results = await parseAntigravityFiles(() => undefined, base)
    expect(results).toHaveLength(1)
    expect(results[0].sourceFile).toBe(filePath)
    expect(results[0].records).toHaveLength(1)
    expect(results[0].records[0]).toMatchObject({
      provider: 'antigravity',
      model: 'gemini-4-neon',
      sessionId: 'sess-abc',
      timestamp: '2026-12-26T10:00:00.000Z',
      inputTokens: 120,
      cacheReadTokens: 40,
      cacheWriteTokens: 0,
      outputTokens: 30,
      reasoningTokens: 0,
      cwd: null,
      taskId: null
    })
    expect(results[0].records[0].id).toMatch(/^[0-9a-f]{32}$/)
  })

  it('resumes incrementally from stored offset and ignores unchanged mtime', async () => {
    const base = makeTempBase()
    const line1 =
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        model: 'gemini-4-neon',
        step_index: 1,
        created_at: '2026-12-26T10:00:00.000Z',
        input_tokens: 10,
        output_tokens: 5
      }) + '\n'
    const filePath = writeTranscript(base, 'sess-inc', line1)

    const first = await parseAntigravityFiles(() => undefined, base)
    expect(first).toHaveLength(1)
    const cursor = { offset: first[0].endOffset, modifiedMs: first[0].fileMtimeMs }

    const unchanged = await parseAntigravityFiles(
      (p) => (p === filePath ? cursor : undefined),
      base
    )
    expect(unchanged).toEqual([])

    const line2 =
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        model: 'gemini-helium',
        step_index: 2,
        created_at: '2026-12-26T10:02:00.000Z',
        input_tokens: 50,
        output_tokens: 20
      }) + '\n'
    writeTranscript(base, 'sess-inc', line1 + line2)

    const second = await parseAntigravityFiles(
      (p) =>
        p === filePath ? { offset: cursor.offset, modifiedMs: cursor.modifiedMs - 1 } : undefined,
      base
    )
    expect(second).toHaveLength(1)
    expect(second[0].records).toHaveLength(1)
    expect(second[0].records[0]).toMatchObject({
      model: 'gemini-helium',
      inputTokens: 50,
      outputTokens: 20
    })
  })
})
