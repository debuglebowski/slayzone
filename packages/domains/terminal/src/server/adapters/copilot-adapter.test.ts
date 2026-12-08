/**
 * CopilotAdapter output classification.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/terminal/src/server/adapters/copilot-adapter.test.ts
 */
import { describe, expect, it } from 'vitest'
import { CopilotAdapter } from './copilot-adapter'

const copilot = new CopilotAdapter()

const errorCode = (chunk: string) => copilot.detectError(chunk)?.code ?? null
const promptType = (chunk: string) => copilot.detectPrompt(chunk)?.type ?? null

describe('CopilotAdapter activity', () => {
  it('leaves activity to the input transition, whatever the TUI draws', () => {
    const redraw = '\x1b[2J\x1b[H\x1b[36m● Thinking…\x1b[0m  reading src/index.ts'.repeat(4)
    expect(copilot.detectActivity(redraw, 'unknown')).toBeNull()
    expect(copilot.detectActivity('> ', 'working')).toBeNull()
  })
})

describe('CopilotAdapter prompts', () => {
  it('treats a yes/no choice as a permission request', () => {
    expect(promptType('Run `rm -rf build`? [Y/n]')).toBe('permission')
  })

  it('treats a highlighted numbered menu as an input request', () => {
    expect(promptType('Allow this tool?\n❯ 1. Yes\n  2. No, and tell Copilot why')).toBe('input')
  })

  it('reports a trailing question line, trimmed', () => {
    const prompt = copilot.detectPrompt('done.\r\n  Shall I also update the tests?  \r\n')
    expect(prompt).toMatchObject({ type: 'question', text: 'Shall I also update the tests?' })
  })

  it('stays quiet on plain output', () => {
    expect(promptType('Wrote 3 files.')).toBeNull()
  })
})

describe('CopilotAdapter errors', () => {
  it('maps a stale resume id to SESSION_NOT_FOUND, with or without the ERROR: prefix', () => {
    const id = '0b5f2c1e-8d7a-4c3b-9e21-6f4a8b0d1c2e'
    expect(errorCode(`No saved session found with ID ${id}`)).toBe('SESSION_NOT_FOUND')
    const prefixed = copilot.detectError(
      `\x1b[31mERROR:\x1b[0m No saved session found with ID ${id}`
    )
    expect(prefixed).toEqual({
      code: 'SESSION_NOT_FOUND',
      message: 'Session not found',
      recoverable: false
    })
  })

  it('maps a login request to AUTH_ERROR', () => {
    expect(errorCode('You are signed out. Please run copilot login to continue.')).toBe(
      'AUTH_ERROR'
    )
  })

  it('maps HTTP 429 to a recoverable RATE_LIMIT', () => {
    expect(copilot.detectError('request failed (429 Too Many Requests)')).toMatchObject({
      code: 'RATE_LIMIT',
      recoverable: true
    })
  })

  it('surfaces any other ERROR: line as CLI_ERROR with its text', () => {
    expect(copilot.detectError('ERROR:   model gpt-x is not available \n')).toEqual({
      code: 'CLI_ERROR',
      message: 'model gpt-x is not available',
      recoverable: true
    })
  })

  it('ignores ordinary output', () => {
    expect(errorCode('All checks passed.')).toBeNull()
  })
})
