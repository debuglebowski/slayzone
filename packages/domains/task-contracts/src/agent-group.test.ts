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
  blocked: boolean
): string {
  if (blocked) return 'needs-you'
  switch (mainState) {
    case 'running':
    case 'starting':
      return 'running'
    case 'idle':
    case 'error':
    case 'background':
      return acknowledged ? 'idle' : 'needs-you'
    case 'hibernated':
      return 'paused'
    default:
      return 'none'
  }
}

describe('agentGroup', () => {
  test('every combination of main state × acknowledged × blocked', () => {
    for (const mainState of STATES)
      for (const acknowledged of [false, true])
        for (const blocked of [false, true])
          expect(
            agentGroup({ mainState, acknowledged, blocked }),
            `${mainState} ack=${acknowledged} blocked=${blocked}`
          ).toBe(expected(mainState, acknowledged, blocked))
  })

  test('a blocker wins over anything, acknowledged or not, agent or not', () => {
    for (const mainState of STATES)
      expect(agentGroup({ mainState, acknowledged: true, blocked: true })).toBe('needs-you')
  })

  test('a finished turn, an error, or only subagents left: needs you until acknowledged', () => {
    for (const mainState of ['idle', 'error', 'background'] as const) {
      expect(agentGroup({ mainState, acknowledged: false, blocked: false })).toBe('needs-you')
      expect(agentGroup({ mainState, acknowledged: true, blocked: false })).toBe('idle')
    }
  })

  test('a working main agent runs whatever the acknowledgement', () => {
    for (const mainState of ['running', 'starting'] as const)
      for (const acknowledged of [false, true])
        expect(agentGroup({ mainState, acknowledged, blocked: false })).toBe('running')
  })

  test('paused and no agent are untouched by the acknowledgement', () => {
    for (const acknowledged of [false, true]) {
      expect(agentGroup({ mainState: 'hibernated', acknowledged, blocked: false })).toBe('paused')
      expect(agentGroup({ mainState: 'dead', acknowledged, blocked: false })).toBe('none')
      expect(agentGroup({ mainState: undefined, acknowledged, blocked: false })).toBe('none')
    }
  })

  test('groups and labels in display order', () => {
    expect(AGENT_GROUPS.map((g) => g.label)).toEqual([
      'Needs you',
      'Running',
      'Idle',
      'Paused',
      'No agent'
    ])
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
    expect(taskAgentGroup(t, 'idle', false)).toBe('idle')
    expect(
      taskAgentGroup({ ...t, acknowledged: false, needs_attention: false }, 'idle', false)
    ).toBe('needs-you')
  })
})

describe('canAcknowledge', () => {
  test('only a stopped main agent not yet acknowledged (what Acknowledge moves to Idle)', () => {
    const unacked = {
      acknowledged: false,
      needs_attention: false,
      snoozed_until: null
    }
    for (const s of ['idle', 'error', 'background'] as const) {
      expect(canAcknowledge(unacked, s)).toBe(true)
      expect(canAcknowledge({ ...unacked, acknowledged: true }, s)).toBe(false)
    }
    for (const s of ['running', 'starting', 'hibernated', 'dead', undefined] as const)
      expect(canAcknowledge(unacked, s)).toBe(false)
  })
})
