import { describe, expect, test } from 'vitest'
import type { TerminalState } from '@slayzone/terminal-contracts'
import {
  AGENT_GROUPS,
  agentGroup,
  canAcknowledge,
  isAcknowledged,
  taskAgentGroup,
  taskStage,
  type TaskStage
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
  stage: TaskStage
): string {
  // A done task never needs you: as if acknowledged and nothing blocked.
  if (stage === 'done') return expected(mainState, true, false, 'open')
  // A task in triage: as if acknowledged; only a blocker puts it in Needs you.
  if (stage === 'triage') return expected(mainState, true, blocked, 'open')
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
  test('every combination of main state × acknowledged × blocked × stage', () => {
    for (const mainState of STATES)
      for (const acknowledged of [false, true])
        for (const blocked of [false, true])
          for (const stage of ['open', 'triage', 'done'] as const)
            expect(
              agentGroup({ mainState, acknowledged, blocked, stage }),
              `${mainState} ack=${acknowledged} blocked=${blocked} stage=${stage}`
            ).toBe(expected(mainState, acknowledged, blocked, stage))
  })

  test('a task in triage: never Needs you until accepted, unless an agent is blocked', () => {
    for (const mainState of STATES.filter((s) => s !== 'running' && s !== 'starting'))
      expect(
        agentGroup({ mainState, acknowledged: false, blocked: false, stage: 'triage' })
      ).not.toBe('needs-you')
    expect(
      agentGroup({ mainState: undefined, acknowledged: false, blocked: false, stage: 'triage' })
    ).toBe('none')
    expect(
      agentGroup({ mainState: 'idle', acknowledged: false, blocked: true, stage: 'triage' })
    ).toBe('needs-you')
  })

  test('a done task never needs you: a stop reads idle, a blocker nothing', () => {
    for (const mainState of ['idle', 'error', 'background'] as const)
      expect(agentGroup({ mainState, acknowledged: false, blocked: true, stage: 'done' })).toBe(
        'idle'
      )
    expect(
      agentGroup({ mainState: 'running', acknowledged: false, blocked: true, stage: 'done' })
    ).toBe('running')
  })

  test('a blocker wins over anything, acknowledged or not, agent or not', () => {
    for (const mainState of STATES)
      expect(agentGroup({ mainState, acknowledged: true, blocked: true, stage: 'open' })).toBe(
        'needs-you'
      )
  })

  test('a finished turn, an error, only subagents left, or paused: needs you until acknowledged', () => {
    for (const mainState of ['idle', 'error', 'background', 'hibernated'] as const) {
      expect(agentGroup({ mainState, acknowledged: false, blocked: false, stage: 'open' })).toBe(
        'needs-you'
      )
      expect(agentGroup({ mainState, acknowledged: true, blocked: false, stage: 'open' })).toBe(
        'idle'
      )
    }
  })

  test('a working main agent runs whatever the acknowledgement', () => {
    for (const mainState of ['running', 'starting'] as const)
      for (const acknowledged of [false, true])
        expect(agentGroup({ mainState, acknowledged, blocked: false, stage: 'open' })).toBe(
          'running'
        )
  })

  test('no live agent (a new task, or its agent gone): needs you until acknowledged', () => {
    for (const mainState of ['dead', undefined] as const) {
      expect(agentGroup({ mainState, acknowledged: false, blocked: false, stage: 'open' })).toBe(
        'needs-you'
      )
      expect(agentGroup({ mainState, acknowledged: true, blocked: false, stage: 'open' })).toBe(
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
    expect(taskAgentGroup(t, 'idle', false, 'open')).toBe('idle')
    expect(
      taskAgentGroup({ ...t, acknowledged: false, needs_attention: false }, 'idle', false, 'open')
    ).toBe('needs-you')
  })
})

describe('taskAgentGroup', () => {
  test('a done task with an unacknowledged stop reads idle', () => {
    const t = { acknowledged: false, needs_attention: true, snoozed_until: null }
    expect(taskAgentGroup(t, 'idle', false, 'open')).toBe('needs-you')
    expect(taskAgentGroup(t, 'idle', false, 'done')).toBe('idle')
  })

  test('a new task in triage is in no group of waiting: No agent, Idle once its agent stopped', () => {
    const t = { acknowledged: false, needs_attention: false, snoozed_until: null, untouched: true }
    expect(taskAgentGroup(t, undefined, false, 'triage')).toBe('none')
    expect(taskAgentGroup(t, 'idle', false, 'triage')).toBe('idle')
    expect(taskAgentGroup(t, undefined, false, 'open')).toBe('needs-you')
  })
})

describe('taskStage', () => {
  const columns = [
    { id: 'inbox', label: 'Inbox', color: 'gray', position: 0, category: 'triage' as const },
    { id: 'todo', label: 'Todo', color: 'blue', position: 1, category: 'unstarted' as const },
    { id: 'done', label: 'Done', color: 'green', position: 2, category: 'completed' as const }
  ]
  test('done wins, then a triage column, else open', () => {
    expect(taskStage('inbox', columns, false)).toBe('triage')
    expect(taskStage('inbox', columns, true)).toBe('done')
    expect(taskStage('todo', columns, false)).toBe('open')
    expect(taskStage('done', columns, true)).toBe('done')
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
      expect(canAcknowledge(unacked, s, 'open')).toBe(true)
      expect(canAcknowledge({ ...unacked, acknowledged: true }, s, 'open')).toBe(false)
    }
    for (const s of ['running', 'starting'] as const)
      expect(canAcknowledge(unacked, s, 'open')).toBe(false)
  })

  test('never in triage or done: nothing to acknowledge there', () => {
    const unacked = { acknowledged: false, needs_attention: false, snoozed_until: null }
    expect(canAcknowledge(unacked, 'idle', 'triage')).toBe(false)
    expect(canAcknowledge(unacked, 'idle', 'done')).toBe(false)
  })
})
