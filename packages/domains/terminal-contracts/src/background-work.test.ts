import { describe, expect, test } from 'vitest'
import {
  backgroundMarkerLabel,
  backgroundMarkerOf,
  backgroundWorkOf,
  sameBackgroundWork
} from './background-work'

describe('backgroundMarkerOf', () => {
  test('nothing running: no marker', () => {
    expect(backgroundMarkerOf(undefined)).toBeNull()
    expect(backgroundMarkerOf({ jobs: 0 })).toBeNull()
  })

  test('counts subagents, monitors and background jobs', () => {
    expect(backgroundMarkerOf({ jobs: 3, monitors: 1, subagents: 2 })).toEqual({
      count: 5,
      subagents: 2,
      monitors: 1,
      jobs: 2
    })
  })

  test('dev servers (jobs listening on a port) are not counted', () => {
    expect(backgroundMarkerOf({ jobs: 2, servers: 1 })).toEqual({
      count: 1,
      subagents: 0,
      monitors: 0,
      jobs: 1
    })
    // Only dev servers: no marker at all.
    expect(backgroundMarkerOf({ jobs: 1, servers: 1 })).toBeNull()
  })

  test('subagents alone', () => {
    expect(backgroundMarkerOf({ jobs: 0, subagents: 1 })?.count).toBe(1)
  })

  test('inconsistent counts never go negative', () => {
    expect(backgroundMarkerOf({ jobs: 1, servers: 1, monitors: 1 })).toBeNull()
  })
})

describe('backgroundMarkerLabel', () => {
  test('the breakdown, singular and plural, parts with nothing left out', () => {
    expect(backgroundMarkerLabel({ count: 3, subagents: 2, monitors: 1, jobs: 0 })).toBe(
      '2 subagents working · 1 monitor'
    )
    expect(backgroundMarkerLabel({ count: 4, subagents: 1, monitors: 2, jobs: 1 })).toBe(
      '1 subagent working · 2 monitors · 1 background job'
    )
    expect(backgroundMarkerLabel({ count: 2, subagents: 0, monitors: 0, jobs: 2 })).toBe(
      '2 background jobs'
    )
  })
})

describe('backgroundWorkOf', () => {
  test('a push or a session-list entry, old peers included (count only)', () => {
    expect(backgroundWorkOf({ count: 2 })).toEqual({ jobs: 2 })
    expect(
      backgroundWorkOf({
        count: 3,
        servers: [{ jobId: 'a', ports: [3000] }],
        monitors: 1,
        subagents: 2
      })
    ).toEqual({ jobs: 3, servers: 1, monitors: 1, subagents: 2 })
    expect(backgroundWorkOf({ count: 0, subagents: 0, monitors: 0, servers: [] })).toEqual({
      jobs: 0
    })
  })
})

test('sameBackgroundWork: absent counts are 0', () => {
  expect(sameBackgroundWork({ jobs: 1 }, { jobs: 1, subagents: 0 })).toBe(true)
  expect(sameBackgroundWork({ jobs: 1 }, { jobs: 1, subagents: 1 })).toBe(false)
  expect(sameBackgroundWork(undefined, { jobs: 0 })).toBe(true)
})
