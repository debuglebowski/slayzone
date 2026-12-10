import { describe, expect, it } from 'vitest'
import {
  BLOCKER_DEFAULT_STATE,
  blockerStateOf,
  blockerWaitsUnmet,
  describeBlockerWait
} from './blocker-wait'

describe('blocker waits: what a "blocked by" link waits for', () => {
  it('no state stored (or unreadable): the blocker being done', () => {
    expect(blockerStateOf(null)).toEqual(BLOCKER_DEFAULT_STATE)
    expect(blockerStateOf('{')).toEqual(BLOCKER_DEFAULT_STATE)
    expect(blockerStateOf('{"kind":"agent","agent":"nope"}')).toEqual(BLOCKER_DEFAULT_STATE)
    expect(BLOCKER_DEFAULT_STATE).toEqual({ kind: 'category', category: 'completed' })
  })

  it('a stored state reads back', () => {
    expect(blockerStateOf('{"kind":"agent","agent":"stopped"}')).toEqual({
      kind: 'agent',
      agent: 'stopped'
    })
    expect(blockerStateOf({ kind: 'status', status: 'review' })).toEqual({
      kind: 'status',
      status: 'review'
    })
  })

  it('only links not yet met block', () => {
    const waits = [
      { blockerTaskId: 'a', state: BLOCKER_DEFAULT_STATE, metAt: 5 },
      { blockerTaskId: 'b', state: BLOCKER_DEFAULT_STATE, metAt: null }
    ]
    expect(blockerWaitsUnmet(waits).map((w) => w.blockerTaskId)).toEqual(['b'])
  })

  it('in words, after the blocker', () => {
    expect(describeBlockerWait(BLOCKER_DEFAULT_STATE)).toBe('is done')
    expect(describeBlockerWait({ kind: 'agent', agent: 'stopped' })).toBe('agent stops')
  })
})
