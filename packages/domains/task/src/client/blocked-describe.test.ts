import { describe, expect, it } from 'vitest'
import type { BlockerWait } from '@slayzone/task-contracts'
import { describeBlocked } from './blocked-describe'

const NOW = new Date('2026-12-09T12:00:00Z')
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString()
const lookup = (id: string) => ({ a: { title: 'Alpha' }, b: { title: 'Beta' } })[id]
const done = { kind: 'category', category: 'completed' } as const
const link = (id: string, met = false): BlockerWait => ({
  blockerTaskId: id,
  state: done,
  metAt: met ? 1 : null
})
const byHand = { is_blocked: true, blocked_comment: null, blocked_until: null }
const byLinks = { is_blocked: false, blocked_comment: null, blocked_until: null }

describe('describeBlocked', () => {
  it('by hand: the reason, and when it lifts; time left as the short form', () => {
    expect(describeBlocked(byHand, null, lookup, NOW)).toEqual({ short: null, long: 'Blocked' })
    const d = describeBlocked(
      { ...byHand, blocked_comment: 'design review', blocked_until: at(3 * 3_600_000) },
      null,
      lookup,
      NOW
    )
    expect(d.short).toBe('3h')
    expect(d.long).toMatch(/^Blocked until .+ — design review$/)
  })

  it('on tasks: the ones still blocking, named; how many cleared when several', () => {
    expect(describeBlocked(byLinks, [link('a')], lookup, NOW)).toEqual({
      short: null,
      long: 'Blocked until Alpha is done'
    })
    expect(describeBlocked(byLinks, [link('a', true), link('b')], lookup, NOW)).toEqual({
      short: '1/2',
      long: 'Blocked until Beta is done'
    })
  })

  it('on any of several: joined by "or", no count (the first one there unblocks)', () => {
    expect(
      describeBlocked({ ...byLinks, blocker_match: 'any' }, [link('a'), link('b')], lookup, NOW)
    ).toEqual({ short: null, long: 'Blocked until Alpha is done or Beta is done' })
  })

  it('on tasks with a time at the latest, and a note', () => {
    const d = describeBlocked(
      { ...byLinks, blocked_comment: 'needs the API', blocked_until: at(30 * 60_000) },
      [link('a')],
      lookup,
      NOW
    )
    expect(d.short).toBe('30m')
    expect(d.long).toMatch(
      /^Blocked until Alpha is done, or until .+ at the latest — needs the API$/
    )
  })

  it('links not known (yet): blocked on other tasks', () => {
    expect(describeBlocked(byLinks, null, lookup, NOW).long).toBe('Blocked on other tasks')
    expect(describeBlocked(byLinks, [], lookup, NOW).long).toBe('Blocked on other tasks')
    expect(describeBlocked(byLinks, [link('a', true)], lookup, NOW).long).toBe(
      'Blocked on other tasks'
    )
  })
})
