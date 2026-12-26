import { describe, expect, it } from 'vitest'
import {
  acpAutoReviewReason,
  computeStructuredPatch,
  formatAcpError,
  normalizeAcpPlanSteps,
  normalizeAcpToolCall,
  normalizeAcpToolResult,
  parseAcpModels
} from './acp-protocol'

describe('parseAcpModels', () => {
  it('derives per-model efforts from configOptions + availableModels', () => {
    const parsed = parseAcpModels(
      {
        currentModelId: 'gemini-4-neon-high',
        availableModels: [
          { modelId: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
          { modelId: 'gemini-4-neon-low', name: 'Gemini Neon (Low)' },
          { modelId: 'gemini-4-neon-xhigh', name: 'Gemini Neon (XHigh)' },
          { modelId: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' }
        ]
      },
      [
        {
          id: 'model',
          currentValue: 'gemini-4-neon',
          options: [
            { value: 'gemini-4-neon', name: 'Gemini Neon' },
            { value: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' }
          ]
        },
        {
          id: 'thought_level',
          currentValue: 'high',
          options: [
            { value: 'low', name: 'Low' },
            { value: 'high', name: 'High' },
            { value: 'xhigh', name: 'Extra' }
          ]
        },
        {
          id: 'mode',
          currentValue: 'accept-edits',
          options: []
        }
      ]
    )

    expect(parsed.currentModel).toBe('gemini-4-neon')
    expect(parsed.currentEffort).toBe('high')
    expect(parsed.currentMode).toBe('accept-edits')
    expect(parsed.models[0]).toEqual({
      id: 'gemini-4-neon',
      label: 'Gemini Neon',
      supportsEffort: true,
      isDefault: true,
      defaultEffort: 'high',
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'high', label: 'High' },
        { id: 'xhigh', label: 'Extra' }
      ]
    })
    expect(parsed.models[1]).toEqual({
      id: 'gemini-pro-orchestrator-neon',
      label: 'Orchestrator (Neon)',
      supportsEffort: false,
      efforts: []
    })
  })
})

describe('computeStructuredPatch', () => {
  it('computes unified hunks with context', () => {
    const hunks = computeStructuredPatch('a\nb\nc\nd\n', 'a\nB\nc\nd\n')
    expect(hunks).toHaveLength(1)
    expect(hunks[0]).toEqual({
      oldStart: 1,
      oldLines: 4,
      newStart: 1,
      newLines: 4,
      lines: [' a', '-b', '+B', ' c', ' d']
    })
  })
})

describe('normalizeAcpToolCall / normalizeAcpToolResult', () => {
  it('maps edit_file with diff block to Edit + structuredPatch', () => {
    const update = {
      toolCallId: 'c1',
      name: 'edit_file',
      status: 'completed' as const,
      rawInput: { Path: '/tmp/a.ts', Target: 'old', Replacement: 'new' },
      content: [
        {
          type: 'diff' as const,
          path: '/tmp/a.ts',
          oldText: 'line1\nold\nline3\n',
          newText: 'line1\nnew\nline3\n'
        }
      ]
    }
    expect(normalizeAcpToolCall(update)).toEqual({
      name: 'Edit',
      input: {
        Path: '/tmp/a.ts',
        Target: 'old',
        Replacement: 'new',
        file_path: '/tmp/a.ts',
        old_string: 'old',
        new_string: 'new'
      }
    })
    const res = normalizeAcpToolResult(update)
    expect(res.isError).toBe(false)
    expect(res.structured.filePath).toBe('/tmp/a.ts')
    expect(res.structured.structuredPatch).toEqual([
      {
        oldStart: 1,
        oldLines: 3,
        newStart: 1,
        newLines: 3,
        lines: [' line1', '-old', '+new', ' line3']
      }
    ])
  })

  it('maps write_file without oldText to Write create', () => {
    const update = {
      toolCallId: 'c2',
      name: 'write_file',
      status: 'completed' as const,
      rawInput: { Path: '/tmp/new.ts', Content: 'export const x = 1\n' },
      content: [{ type: 'diff' as const, path: '/tmp/new.ts', newText: 'export const x = 1\n' }]
    }
    expect(normalizeAcpToolCall(update).name).toBe('Write')
    expect(normalizeAcpToolResult(update).structured).toEqual({
      type: 'create',
      filePath: '/tmp/new.ts',
      content: 'export const x = 1\n'
    })
  })

  it('maps run_command to Bash', () => {
    const update = {
      toolCallId: 'c3',
      name: 'run_command',
      status: 'completed' as const,
      rawInput: { CommandLine: 'echo ok', toolSummary: 'Echo ok' },
      rawOutput: { output: 'ok\n', exit_code: 0 }
    }
    expect(normalizeAcpToolCall(update)).toEqual({
      name: 'Bash',
      input: {
        CommandLine: 'echo ok',
        toolSummary: 'Echo ok',
        command: 'echo ok',
        description: 'Echo ok'
      }
    })
    expect(normalizeAcpToolResult(update).rawContent).toBe('ok\n')
  })

  it('maps autoReview metadata and plan steps', () => {
    expect(
      acpAutoReviewReason({
        antigravity: {
          autoReview: {
            decision: 'escalated',
            mode: 'accept-edits',
            trigger: { type: 'default_grant', detail: 'write_file(/)' }
          }
        }
      })
    ).toBe('Escalated in accept-edits mode (write_file(/))')

    expect(
      normalizeAcpPlanSteps([
        { content: 'Read', status: 'completed' },
        { content: 'Edit', status: 'in_progress' },
        { content: 'Test', status: 'pending' }
      ])
    ).toEqual([
      { step: 'Read', status: 'completed' },
      { step: 'Edit', status: 'inProgress' },
      { step: 'Test', status: 'pending' }
    ])
  })

  it('maps invoke_subagent to Task with description and subagent_type', () => {
    expect(
      normalizeAcpToolCall({
        toolCallId: 'sub-1',
        name: 'invoke_subagent',
        rawInput: { TypeName: 'research', Role: 'Codebase Researcher', Prompt: 'find x' }
      })
    ).toEqual({
      name: 'Task',
      input: {
        TypeName: 'research',
        Role: 'Codebase Researcher',
        Prompt: 'find x',
        description: 'Codebase Researcher',
        subagent_type: 'research'
      }
    })
    expect(
      normalizeAcpToolCall({
        toolCallId: 'sub-2',
        name: 'invoke_subagent',
        rawInput: { TypeName: 'research' }
      }).input.description
    ).toBe('research')
    expect(
      normalizeAcpToolCall({
        toolCallId: 'sub-3',
        name: 'invoke_subagent',
        rawInput: {}
      }).input.description
    ).toBe('Subagent')
  })
})

describe('formatAcpError', () => {
  it('translates auth errors into actionable login guidance', () => {
    for (const msg of [
      'UNAUTHENTICATED: please sign in',
      'User is not logged in',
      'not signed in',
      'login required',
      'HTTP 401 unauthorized'
    ]) {
      expect(formatAcpError(new Error(msg))).toBe(
        'Antigravity is not signed in. Run `agy login` in a terminal, then press Retry.'
      )
    }
    expect(formatAcpError(new Error('network timeout'))).toBe('network timeout')
  })
})
