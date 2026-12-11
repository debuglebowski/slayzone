import { describe, expect, test } from 'vitest'
import type { TerminalState } from '@slayzone/terminal-contracts'
import {
  AGENT_GROUPS,
  agentGroup,
  canAcknowledge,
  isAcknowledged,
  taskAgentGroup
} from './agent-group'

const STATES: Array<TerminalState | undefined> = [
  undefined,
  'starting',
  'running',
  'background',
  'idle',
  'error',
  'dead',
  'hibernated'
]

/** The table the user decided (docs: the task's group follows the MAIN agent only). */
function expected(
  mainState: TerminalState | undefined,
  acknowledged: boolean,
  blocked: boolean,
  done: boolean
): string {
  // A done task never needs you: as if acknowledged and nothing blocked.
  if (done) return expected(mainState, true, false, false)
  if (blocked) return 'needs-you'
  switch (mainState) {
    case 'running':
    case 'starting':
      return 'running'
    case 'idle':
    case 'error':
    case 'background':
    case 'hibernated':
      return acknowledged ? 'idle' : 'needs-you'
    default:
      // No live agent: a new task nobody looked at yet, or its agent gone.
      return acknowledged ? 'none' : 'needs-you'
  }
}

describe('agentGroup', () => {
  test('every combination of main state × acknowledged × blocked × done', () => {
    for (const mainState of STATES)
      for (const acknowledged of [false, true])
        for (const blocked of [false, true])
          for (const done of [false, true])
            expect(
              agentGroup({ mainState, acknowledged, blocked, done }),
              `${mainState} ack=${acknowledged} blocked=${blocked} done=${done}`
            ).toBe(expected(mainState, acknowledged, blocked, done))
  })

  test('a done task never needs you: a stop reads idle, a blocker nothing', () => {
    for (const mainState of ['idle', 'error', 'background'] as const)
      expect(agentGroup({ mainState, acknowledged: false, blocked: true, done: true })).toBe('idle')
    expect(
      agentGroup({ mainState: 'running', acknowledged: false, blocked: true, done: true })
    ).toBe('running')
  })

  test('a blocker wins over anything, acknowledged or not, agent or not', () => {
    for (const mainState of STATES)
      expect(agentGroup({ mainState, acknowledged: true, blocked: true, done: false })).toBe(
        'needs-you'
      )
  })

  test('a finished turn, an error, only subagents left, or paused: needs you until acknowledged', () => {
    for (const mainState of ['idle', 'error', 'background', 'hibernated'] as const) {
      expect(agentGroup({ mainState, acknowledged: false, blocked: false, done: false })).toBe(
        'needs-you'
      )
      expect(agentGroup({ mainState, acknowledged: true, blocked: false, done: false })).toBe(
        'idle'
      )
    }
  })

  test('a working main agent runs whatever the acknowledgement', () => {
    for (const mainState of ['running', 'starting'] as const)
      for (const acknowledged of [false, true])
        expect(agentGroup({ mainState, acknowledged, blocked: false, done: false })).toBe('running')
  })

  test('no live agent (a new task, or its agent gone): needs you until acknowledged', () => {
    for (const mainState of ['dead', undefined] as const) {
      expect(agentGroup({ mainState, acknowledged: false, blocked: false, done: false })).toBe(
        'needs-you'
      )
      expect(agentGroup({ mainState, acknowledged: true, blocked: false, done: false })).toBe(
        'none'
      )
    }
  })

  test('groups and labels in display order', () => {
    expect(AGENT_GROUPS.map((g) => g.label)).toEqual(['Needs you', 'Running', 'Idle', 'No agent'])
  })
})

describe('isAcknowledged', () => {
  test('the stored flag when the hub sends it; else NOT unread (how the column was backfilled)', () => {
    expect(
      isAcknowledged({
        acknowledged: true,
        needs_attention: true,
        snoozed_until: null
      })
    ).toBe(true)
    expect(
      isAcknowledged({
        acknowledged: false,
        needs_attention: false,
        snoozed_until: null
      })
    ).toBe(false)
    expect(isAcknowledged({ needs_attention: true, snoozed_until: null })).toBe(false)
    expect(isAcknowledged({ needs_attention: false, snoozed_until: null })).toBe(true)
  })

  test('unread alone never decides the group', () => {
    const t = {
      acknowledged: true,
      needs_attention: true,
      snoozed_until: null
    }
    expect(taskAgentGroup(t, 'idle', false, false)).toBe('idle')
    expect(
      taskAgentGroup({ ...t, acknowledged: false, needs_attention: false }, 'idle', false, false)
    ).toBe('needs-you')
  })
})

describe('taskAgentGroup', () => {
  test('a done task with an unacknowledged stop reads idle', () => {
    const t = { acknowledged: false, needs_attention: true, snoozed_until: null }
    expect(taskAgentGroup(t, 'idle', false, false)).toBe('needs-you')
    expect(taskAgentGroup(t, 'idle', false, true)).toBe('idle')
  })
})

describe('canAcknowledge', () => {
  test('any main agent not working, not yet acknowledged (what Acknowledge moves out)', () => {
    const unacked = {
      acknowledged: false,
      needs_attention: false,
      snoozed_until: null
    }
    for (const s of ['idle', 'error', 'background', 'hibernated', 'dead', undefined] as const) {
      expect(canAcknowledge(unacked, s)).toBe(true)
      expect(canAcknowledge({ ...unacked, acknowledged: true }, s)).toBe(false)
    }
    for (const s of ['running', 'starting'] as const) expect(canAcknowledge(unacked, s)).toBe(false)
  })
})
