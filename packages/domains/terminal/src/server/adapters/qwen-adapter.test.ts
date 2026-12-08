/**
 * QwenAdapter output classification.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/terminal/src/server/adapters/qwen-adapter.test.ts
 */
import { describe, expect, it } from 'vitest'
import { QwenAdapter } from './qwen-adapter'

const qwen = new QwenAdapter()

const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

describe('QwenAdapter activity', () => {
  it.each(SPINNER)('spinner frame %s at line start means working', (frame) => {
    expect(qwen.detectActivity(`${frame} Generating response… (esc to cancel)`, 'unknown')).toBe(
      'working'
    )
  })

  it('sees the spinner through colour codes', () => {
    expect(qwen.detectActivity('\x1b[38;5;75m⠼\x1b[39m Reading files', 'unknown')).toBe('working')
  })

  it('sees the spinner after a title escape terminated by ESC \\', () => {
    expect(qwen.detectActivity('\x1b]0;qwen — my-repo\x1b\\⠧ Thinking', 'unknown')).toBe('working')
  })

  it('gives no verdict for plain text', () => {
    expect(qwen.detectActivity('Here is the summary you asked for.', 'working')).toBeNull()
  })
})

describe('QwenAdapter errors', () => {
  const codeOf = (chunk: string) => qwen.detectError(chunk)?.code ?? null

  it('maps an unknown resume id to a fatal SESSION_NOT_FOUND', () => {
    expect(
      qwen.detectError(
        'No conversation found with session ID: 2f1d6c3a-1111-4222-8333-944455556666'
      )
    ).toEqual({ code: 'SESSION_NOT_FOUND', message: 'Session not found', recoverable: false })
  })

  it.each([
    'Authentication failed: token expired',
    'You are not authenticated.',
    'Please run qwen and log in first'
  ])('maps %j to a fatal NOT_AUTHENTICATED', (chunk) => {
    expect(qwen.detectError(chunk)).toMatchObject({ code: 'NOT_AUTHENTICATED', recoverable: false })
  })

  it.each([
    'HTTP 429 from dashscope',
    'Rate limit reached, retrying',
    'ratelimit hit',
    'Quota exceeded for this month'
  ])('maps %j to a recoverable RATE_LIMIT', (chunk) => {
    expect(qwen.detectError(chunk)).toMatchObject({ code: 'RATE_LIMIT', recoverable: true })
  })

  it('maps an Error: line to CLI_ERROR carrying the rest of the line', () => {
    expect(qwen.detectError('\r\nError:  ENOENT: no such file, open config.json  \r\n')).toEqual({
      code: 'CLI_ERROR',
      message: 'ENOENT: no such file, open config.json',
      recoverable: true
    })
  })

  it('ignores benign output', () => {
    expect(codeOf('Edited 2 files, 14 insertions.')).toBeNull()
  })
})

describe('QwenAdapter prompts', () => {
  const typeOf = (chunk: string) => qwen.detectPrompt(chunk)?.type ?? null

  it('classifies the four shapes', () => {
    expect(typeOf('Apply this edit? [Y/n]')).toBe('permission')
    expect(typeOf('Pick one\n❯ 1. Keep both\n  2. Overwrite')).toBe('input')
    expect(typeOf('Which branch should I target?')).toBe('question')
    expect(typeOf('Build finished in 4.2s')).toBeNull()
  })
})
