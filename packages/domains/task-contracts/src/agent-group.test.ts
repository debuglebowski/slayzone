import { describe, expect, test } from 'vitest'
import type { TerminalState } from '@slayzone/terminal-contracts'
import {
  AGENT_GROUPS,
  agentGroup,
  isTaskHeld,
  taskAgentGroup,
  taskStage,
  type TaskStage
} from './agent-group'
import type { NeedsYouScope } from './needs-you-rules'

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

const SCOPES: NeedsYouScope[] = [
  { stopped: false, asking: false },
  { stopped: true, asking: false },
  { stopped: false, asking: true },
  { stopped: true, asking: true }
]

const IN: NeedsYouScope = { stopped: true, asking: true }
const OUT: NeedsYouScope = { stopped: false, asking: false }

/**
 * The table the user decided: the Needs you rules say which tasks can need you
 * (`scope`); within them a stopped main agent (or none) and an agent asking do. A done
 * task never needs you. The group follows the MAIN agent only.
 */
function expected(
  mainState: TerminalState | undefined,
  scope: NeedsYouScope,
  blocked: boolean,
  stage: TaskStage
): string {
  if (stage === 'done') return expected(mainState, OUT, false, 'open')
  if (blocked && scope.asking) return 'needs-you'
  switch (mainState) {
    case 'running':
    case 'starting':
      return 'running'
    case 'idle':
    case 'error':
    case 'background':
    case 'hibernated':
      return scope.stopped ? 'needs-you' : 'idle'
    default:
      return scope.stopped ? 'needs-you' : 'none'
  }
}

describe('agentGroup', () => {
  test('every combination of main state × scope × blocked × stage', () => {
    for (const mainState of STATES)
      for (const scope of SCOPES)
        for (const blocked of [false, true])
          for (const stage of ['open', 'triage', 'done'] as const)
            expect(
              agentGroup({ mainState, scope, blocked, stage }),
              `${mainState} scope=${JSON.stringify(scope)} blocked=${blocked} stage=${stage}`
            ).toBe(expected(mainState, scope, blocked, stage))
  })

  test('a stopped agent outside the rules is Idle, not Needs you', () => {
    for (const mainState of ['idle', 'error', 'background', 'hibernated'] as const) {
      expect(agentGroup({ mainState, scope: IN, blocked: false, stage: 'open' })).toBe(
        'needs-you'
      )
      expect(agentGroup({ mainState, scope: OUT, blocked: false, stage: 'open' })).toBe('idle')
    }
  })

  test('no live agent in the rules needs you: the task is on you', () => {
    for (const mainState of ['dead', undefined] as const) {
      expect(agentGroup({ mainState, scope: IN, blocked: false, stage: 'open' })).toBe(
        'needs-you'
      )
      expect(agentGroup({ mainState, scope: OUT, blocked: false, stage: 'open' })).toBe('none')
    }
  })

  test('an agent asking needs you wherever the rules let it, working or not', () => {
    const askingOnly = { stopped: false, asking: true }
    for (const mainState of STATES)
      expect(agentGroup({ mainState, scope: askingOnly, blocked: true, stage: 'open' })).toBe(
        'needs-you'
      )
  })

  test('a working main agent runs, whatever the rules', () => {
    for (const mainState of ['running', 'starting'] as const)
      expect(agentGroup({ mainState, scope: IN, blocked: false, stage: 'open' })).toBe('running')
  })

  test('a done task never needs you: a stop reads idle, a question nothing', () => {
    for (const mainState of ['idle', 'error', 'background'] as const)
      expect(agentGroup({ mainState, scope: IN, blocked: true, stage: 'done' })).toBe('idle')
    expect(agentGroup({ mainState: 'running', scope: IN, blocked: true, stage: 'done' })).toBe(
      'running'
    )
  })

  test('groups and labels in display order', () => {
    expect(AGENT_GROUPS.map((g) => g.label)).toEqual(['Needs you', 'Running', 'Idle', 'No agent'])
  })
})

describe('taskAgentGroup', () => {
  const NOW = Date.UTC(2026, 11, 20, 12)
  const open = { snoozed_until: null, is_blocked: false, blocked_now: false }

  test('the rules decide; unread alone never does', () => {
    const unread = { ...open, needs_attention: true }
    expect(taskAgentGroup(unread, 'idle', false, 'open', OUT, NOW)).toBe('idle')
    expect(taskAgentGroup(open, 'idle', false, 'open', IN, NOW)).toBe('needs-you')
  })

  test('snoozed: never Needs you, not even an agent asking', () => {
    const snoozed = { ...open, snoozed_until: new Date(NOW + 60_000).toISOString() }
    expect(taskAgentGroup(snoozed, 'idle', false, 'open', IN, NOW)).toBe('idle')
    expect(taskAgentGroup(snoozed, 'idle', true, 'open', IN, NOW)).toBe('idle')
    expect(taskAgentGroup(snoozed, undefined, false, 'open', IN, NOW)).toBe('none')
    expect(taskAgentGroup(snoozed, 'running', false, 'open', IN, NOW)).toBe('running')
    // Lapsed: back in.
    const lapsed = { ...open, snoozed_until: new Date(NOW - 60_000).toISOString() }
    expect(taskAgentGroup(lapsed, 'idle', false, 'open', IN, NOW)).toBe('needs-you')
  })

  test('blocked (by hand, a link, another hub): a stop waits on that, an agent asking on you', () => {
    const blocked = { ...open, blocked_now: true }
    expect(taskAgentGroup(blocked, 'idle', false, 'open', IN, NOW)).toBe('idle')
    expect(taskAgentGroup(blocked, undefined, false, 'open', IN, NOW)).toBe('none')
    expect(taskAgentGroup(blocked, 'idle', true, 'open', IN, NOW)).toBe('needs-you')
  })

  test('a hub too old to send blocked_now: the flag set by hand', () => {
    const old = { snoozed_until: null, is_blocked: true }
    expect(isTaskHeld(old, NOW)).toBe(true)
    expect(taskAgentGroup(old, 'idle', false, 'open', IN, NOW)).toBe('idle')
    expect(isTaskHeld({ snoozed_until: null, is_blocked: false }, NOW)).toBe(false)
  })
})

describe('taskStage', () => {
  const columns = [
    { id: 'inbox', label: 'Triage', color: 'gray', position: 0, category: 'triage' as const },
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
