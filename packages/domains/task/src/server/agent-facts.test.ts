import { describe, expect, test } from 'vitest'
import { createAgentFacts } from './agent-facts'

describe('createAgentFacts', () => {
  test('the main agent state follows the main session only; dead forgets it', () => {
    const f = createAgentFacts()
    f.noteState('t:side', 'running', 'idle')
    expect(f.mainState('t')).toBeUndefined()
    f.noteState('t:t', 'running', 'idle')
    expect(f.mainState('t')).toBe('running')
    f.noteState('t', 'idle', 'running')
    expect(f.mainState('t')).toBe('idle')
    f.noteState('t:t', 'dead', 'idle')
    expect(f.mainState('t')).toBeUndefined()
  })

  test('a task is blocked while any of its sessions is', () => {
    const f = createAgentFacts()
    f.noteState('t:t', 'running', 'idle')
    f.noteWaiting('t:t', true)
    f.noteWaiting('t:side', true)
    expect(f.blocked('t')).toBe(true)
    f.noteWaiting('t:t', false)
    expect(f.blocked('t')).toBe(true)
    f.noteWaiting('t:side', false)
    expect(f.blocked('t')).toBe(false)
  })

  test('a blocker edge reports before/after for the task, with its main state', () => {
    const f = createAgentFacts()
    f.noteState('t:t', 'running', 'idle')
    expect(f.noteWaiting('t:t', true)).toEqual({
      taskId: 't',
      mainState: 'running',
      before: false,
      after: true,
      live: true
    })
    // No change: no edge.
    expect(f.noteWaiting('t:t', true)).toBeNull()
  })

  test('live only once the session was seen changing state from a live one (not a comeback)', () => {
    const f = createAgentFacts()
    // A hub restart / respawn re-announces the session (from dead, starting, hibernated):
    // a blocker it reports then is the one it had before, not a new one.
    f.noteState('t:t', 'running', 'dead')
    expect(f.noteWaiting('t:t', true)?.live).toBe(false)
    f.noteWaiting('t:t', false)
    f.noteState('t:t', 'idle', 'running')
    expect(f.noteWaiting('t:t', true)?.live).toBe(true)
  })

  test('a session ending clears its blocker and its liveness', () => {
    const f = createAgentFacts()
    f.noteState('t:t', 'running', 'idle')
    f.noteWaiting('t:t', true)
    f.noteState('t:t', 'dead', 'running')
    expect(f.blocked('t')).toBe(false)
    f.noteState('t:t', 'running', 'dead')
    expect(f.noteWaiting('t:t', true)?.live).toBe(false)
  })
})
