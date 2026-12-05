import { describe, expect, it } from 'vitest'
import type { ResolvedAgentHook } from './agent-hook'
import {
  AGENT_HOOK_OUTPUT_CONTENT_TYPE,
  createAgentTurnClock,
  isGatedStop,
  stopReportBlock
} from './agent-stop-gate'

const hook = (hookEvent: string, over: Partial<ResolvedAgentHook> = {}): ResolvedAgentHook => ({
  agentId: 'claude-code',
  mode: 'claude-code',
  hookEvent,
  taskId: 'task-1',
  sessionId: 'sess-1',
  raw: { hook_event_name: hookEvent },
  ...over
})

describe('isGatedStop', () => {
  it('gates a Stop of claude-code and codex in a task session', () => {
    expect(isGatedStop(hook('Stop'))).toBe(true)
    expect(isGatedStop(hook('Stop', { agentId: 'codex', mode: 'codex' }))).toBe(true)
  })

  it('never gates a Stop that already continues because of a Stop hook', () => {
    expect(isGatedStop(hook('Stop', { raw: { stop_hook_active: true } }))).toBe(false)
  })

  it('never gates without a task or a session (an agent outside SlayZone)', () => {
    expect(isGatedStop(hook('Stop', { taskId: undefined }))).toBe(false)
    expect(isGatedStop(hook('Stop', { sessionId: undefined }))).toBe(false)
  })

  it('never gates other events or agents whose hosts cannot take a block', () => {
    expect(isGatedStop(hook('SubagentStop'))).toBe(false)
    expect(isGatedStop(hook('UserPromptSubmit'))).toBe(false)
    expect(isGatedStop(hook('Stop', { agentId: 'antigravity', mode: 'antigravity' }))).toBe(false)
    expect(isGatedStop(hook('AfterAgent', { agentId: 'gemini', mode: 'gemini' }))).toBe(false)
  })
})

describe('createAgentTurnClock', () => {
  it('times a turn from the session’s latest UserPromptSubmit', () => {
    let now = 1_000
    const clock = createAgentTurnClock({ now: () => now })
    expect(clock.ageMs(hook('Stop'))).toBeNull()
    clock.observe(hook('UserPromptSubmit'))
    now = 4_000
    expect(clock.ageMs(hook('Stop'))).toBe(3_000)
    clock.observe(hook('UserPromptSubmit'))
    now = 4_500
    expect(clock.ageMs(hook('Stop'))).toBe(500)
  })

  it('keys by task and session, ignores other events, forgets on SessionEnd', () => {
    const clock = createAgentTurnClock({ now: () => 10 })
    clock.observe(hook('UserPromptSubmit'))
    clock.observe(hook('PreToolUse', { sessionId: 'sess-2' }))
    expect(clock.ageMs(hook('Stop', { sessionId: 'sess-2' }))).toBeNull()
    expect(clock.ageMs(hook('Stop', { taskId: 'task-2' }))).toBeNull()
    expect(clock.ageMs(hook('Stop'))).toBe(0)
    clock.observe(hook('SessionEnd'))
    expect(clock.ageMs(hook('Stop'))).toBeNull()
  })

  it('stays bounded: the oldest sessions go first', () => {
    const clock = createAgentTurnClock({ max: 2, now: () => 0 })
    for (const s of ['a', 'b', 'c']) clock.observe(hook('UserPromptSubmit', { sessionId: s }))
    expect(clock.ageMs(hook('Stop', { sessionId: 'a' }))).toBeNull()
    expect(clock.ageMs(hook('Stop', { sessionId: 'c' }))).toBe(0)
  })
})

describe('stopReportBlock', () => {
  it('is a Claude/Codex Stop block decision naming slay report', () => {
    const out = stopReportBlock()
    expect(out.decision).toBe('block')
    expect(out.reason).toContain('slay report')
    expect(Object.keys(out).sort()).toEqual(['decision', 'reason'])
    expect(AGENT_HOOK_OUTPUT_CONTENT_TYPE).toBe('application/vnd.slayzone.hook-output+json')
  })
})
