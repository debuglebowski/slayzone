import { describe, expect, it } from 'vitest'
import type { ResolvedAgentHook } from './agent-hook'
import {
  AGENT_HOOK_OUTPUT_CONTENT_TYPE,
  AGENT_REPORT_ENFORCEMENT_SETTING,
  DEFAULT_AGENT_REPORT_ENFORCEMENT,
  REPORT_NUDGE_INTERVAL_MS,
  REPORT_NUDGE_TEXT,
  createAgentTurnClock,
  isGatedNudge,
  isGatedStop,
  parseAgentReportEnforcement,
  reportNudgeOutput,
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

describe('report enforcement setting', () => {
  it('is off by default and on only for "1"', () => {
    expect(AGENT_REPORT_ENFORCEMENT_SETTING).toBe('agent_report_enforcement')
    expect(DEFAULT_AGENT_REPORT_ENFORCEMENT).toBe(false)
    expect(parseAgentReportEnforcement(null)).toBe(false)
    expect(parseAgentReportEnforcement(undefined)).toBe(false)
    expect(parseAgentReportEnforcement('')).toBe(false)
    expect(parseAgentReportEnforcement('0')).toBe(false)
    expect(parseAgentReportEnforcement('true')).toBe(false)
    expect(parseAgentReportEnforcement('1')).toBe(true)
  })
})

describe('isGatedNudge', () => {
  it('gates a PostToolUse of claude-code and codex in a task session', () => {
    expect(isGatedNudge(hook('PostToolUse'))).toBe(true)
    expect(isGatedNudge(hook('PostToolUse', { agentId: 'codex', mode: 'codex' }))).toBe(true)
  })

  it('never gates other events, other agents, or an agent outside a task', () => {
    expect(isGatedNudge(hook('PreToolUse'))).toBe(false)
    expect(isGatedNudge(hook('Stop'))).toBe(false)
    expect(isGatedNudge(hook('PostToolUse', { agentId: 'antigravity', mode: 'antigravity' }))).toBe(
      false
    )
    expect(isGatedNudge(hook('PostToolUse', { taskId: undefined }))).toBe(false)
    expect(isGatedNudge(hook('PostToolUse', { sessionId: undefined }))).toBe(false)
  })
})

describe('reportNudgeOutput', () => {
  it('is PostToolUse additionalContext naming slay report', () => {
    expect(reportNudgeOutput()).toEqual({
      hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: REPORT_NUDGE_TEXT }
    })
    expect(REPORT_NUDGE_TEXT).toContain('slay report note')
    expect(REPORT_NUDGE_INTERVAL_MS).toBe(10 * 60_000)
  })
})

describe('the turn clock’s nudge window', () => {
  const MIN = 60_000

  it('is never due for an unknown turn', () => {
    const clock = createAgentTurnClock({ now: () => 0 })
    expect(clock.nudgeDue(hook('PostToolUse'))).toBe(false)
  })

  it('is due 10 minutes after the turn began, then deferred as told', () => {
    let now = 0
    const clock = createAgentTurnClock({ now: () => now })
    clock.observe(hook('UserPromptSubmit'))
    now = 10 * MIN - 1
    expect(clock.nudgeDue(hook('PostToolUse'))).toBe(false)
    now = 10 * MIN
    expect(clock.nudgeDue(hook('PostToolUse'))).toBe(true)
    // Nudged (or told "not yet"): not due again until the deferral passes.
    clock.deferNudge(hook('PostToolUse'), 10 * MIN)
    now = 19 * MIN
    expect(clock.nudgeDue(hook('PostToolUse'))).toBe(false)
    now = 20 * MIN
    expect(clock.nudgeDue(hook('PostToolUse'))).toBe(true)
  })

  it('a new turn restarts the window', () => {
    let now = 0
    const clock = createAgentTurnClock({ now: () => now })
    clock.observe(hook('UserPromptSubmit'))
    now = 9 * MIN
    clock.observe(hook('UserPromptSubmit'))
    now = 12 * MIN
    expect(clock.nudgeDue(hook('PostToolUse'))).toBe(false)
    now = 19 * MIN
    expect(clock.nudgeDue(hook('PostToolUse'))).toBe(true)
  })

  it('deferring an unknown turn is a no-op', () => {
    const clock = createAgentTurnClock({ now: () => 0 })
    clock.deferNudge(hook('PostToolUse'), 1)
    expect(clock.nudgeDue(hook('PostToolUse'))).toBe(false)
  })
})
