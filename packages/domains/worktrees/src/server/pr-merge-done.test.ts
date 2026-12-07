import { describe, expect, it } from 'vitest'
import {
  completionKey,
  decideMergedPrCompletions,
  parseHubTime,
  type MergeDoneInput,
  type ObservedPr,
  type PrObservation
} from './pr-merge-done'

const T = (iso: string): number => Date.parse(iso)
const PR_A = 'https://github.com/acme/app/pull/1'
const PR_B = 'https://github.com/acme/app/pull/2'

const merged = (url: string, mergedAt: string, number = 1): ObservedPr => ({
  url,
  number,
  state: 'MERGED',
  mergedAt,
  isDraft: false,
  reviewDecision: null,
  createdAt: null
})

function input(over: Partial<MergeDoneInput> & { observations: PrObservation[] }): MergeDoneInput {
  return {
    watchingSince: new Map(over.observations.map((o) => [o.taskId, T('2026-12-01T00:00:00Z')])),
    openSince: new Map(over.observations.map((o) => [o.taskId, T('2026-12-02T00:00:00Z')])),
    completed: new Set(),
    ...over
  }
}

describe('decideMergedPrCompletions', () => {
  it('completes a task whose PR merged while it was open and the hub was watching', () => {
    const d = decideMergedPrCompletions(
      input({
        observations: [{ taskId: 't1', source: 'linked', pr: merged(PR_A, '2026-12-03T10:00:00Z') }]
      })
    )
    expect(d.complete).toEqual([
      {
        taskId: 't1',
        prUrl: PR_A,
        prNumber: 1,
        mergedAt: '2026-12-03T10:00:00Z',
        source: 'linked'
      }
    ])
    expect(d.skipped).toEqual([])
  })

  it('skips a task whose project is not watching (the setting is off for it)', () => {
    const d = decideMergedPrCompletions(
      input({
        watchingSince: new Map(),
        observations: [{ taskId: 't1', source: 'linked', pr: merged(PR_A, '2026-12-03T10:00:00Z') }]
      })
    )
    expect(d.complete).toEqual([])
    expect(d.skipped).toEqual([{ taskId: 't1', prUrl: PR_A, reason: 'not-watching' }])
  })

  it('ignores open, closed-unmerged and absent PRs', () => {
    const d = decideMergedPrCompletions(
      input({
        observations: [
          { taskId: 't1', source: 'linked', pr: { ...merged(PR_A, ''), state: 'OPEN' } },
          {
            taskId: 't2',
            source: 'branch',
            pr: { ...merged(PR_B, '', 2), state: 'CLOSED', mergedAt: null }
          },
          { taskId: 't3', source: 'branch', pr: null }
        ]
      })
    )
    expect(d).toEqual({ complete: [], skipped: [] })
  })

  it('skips a PR merged before the hub started watching (first enable: no mass completion)', () => {
    const d = decideMergedPrCompletions(
      input({
        watchingSince: new Map([['t1', T('2026-12-05T00:00:00Z')]]),
        observations: [{ taskId: 't1', source: 'linked', pr: merged(PR_A, '2026-12-03T10:00:00Z') }]
      })
    )
    expect(d.complete).toEqual([])
    expect(d.skipped).toEqual([{ taskId: 't1', prUrl: PR_A, reason: 'merged-before-watching' }])
  })

  it('skips a PR merged before the task was created or last reopened', () => {
    const d = decideMergedPrCompletions(
      input({
        openSince: new Map([['t1', T('2026-12-04T00:00:00Z')]]),
        observations: [{ taskId: 't1', source: 'branch', pr: merged(PR_A, '2026-12-03T10:00:00Z') }]
      })
    )
    expect(d.complete).toEqual([])
    expect(d.skipped).toEqual([{ taskId: 't1', prUrl: PR_A, reason: 'merged-before-task-opened' }])
  })

  it('treats a task with no known open time as not open (never guesses)', () => {
    const d = decideMergedPrCompletions(
      input({
        openSince: new Map(),
        observations: [{ taskId: 't1', source: 'linked', pr: merged(PR_A, '2026-12-03T10:00:00Z') }]
      })
    )
    expect(d.complete).toEqual([])
    expect(d.skipped[0]?.reason).toBe('merged-before-task-opened')
  })

  it('never completes a task twice for the same PR (a reopened task stays open)', () => {
    const d = decideMergedPrCompletions(
      input({
        completed: new Set([completionKey('t1', 'https://github.com/ACME/app/pull/1/')]),
        observations: [{ taskId: 't1', source: 'linked', pr: merged(PR_A, '2026-12-03T10:00:00Z') }]
      })
    )
    expect(d.complete).toEqual([])
    expect(d.skipped).toEqual([{ taskId: 't1', prUrl: PR_A, reason: 'already-completed' }])
  })

  it('skips a merge time it cannot read', () => {
    const d = decideMergedPrCompletions(
      input({
        observations: [{ taskId: 't1', source: 'linked', pr: merged(PR_A, 'garbage') }]
      })
    )
    expect(d.complete).toEqual([])
    expect(d.skipped).toEqual([{ taskId: 't1', prUrl: PR_A, reason: 'unknown-merge-time' }])
  })

  it('skips a branch-detected PR that several tasks resolve to (a shared checkout)', () => {
    const pr = merged(PR_A, '2026-12-03T10:00:00Z')
    const d = decideMergedPrCompletions(
      input({
        observations: [
          { taskId: 't1', source: 'branch', pr },
          { taskId: 't2', source: 'branch', pr: { ...pr, url: PR_A.toUpperCase() } },
          // An explicit link is the user's word: it still counts.
          { taskId: 't3', source: 'linked', pr }
        ]
      })
    )
    expect(d.complete.map((c) => c.taskId)).toEqual(['t3'])
    expect(d.skipped).toEqual([
      { taskId: 't1', prUrl: PR_A, reason: 'ambiguous-branch-pr' },
      { taskId: 't2', prUrl: PR_A.toUpperCase(), reason: 'ambiguous-branch-pr' }
    ])
  })

  it('completes every task explicitly linked to the merged PR', () => {
    const pr = merged(PR_A, '2026-12-03T10:00:00Z')
    const d = decideMergedPrCompletions(
      input({
        observations: [
          { taskId: 't1', source: 'linked', pr },
          { taskId: 't2', source: 'linked', pr }
        ]
      })
    )
    expect(d.complete.map((c) => c.taskId)).toEqual(['t1', 't2'])
  })
})

describe('parseHubTime', () => {
  it('reads SQLite datetime() text as UTC', () => {
    expect(parseHubTime('2026-12-03 10:00:00')).toBe(T('2026-12-03T10:00:00Z'))
  })

  it('reads ISO times with a zone as given', () => {
    expect(parseHubTime('2026-12-03T10:00:00Z')).toBe(T('2026-12-03T10:00:00Z'))
    expect(parseHubTime('2026-12-03T12:00:00+02:00')).toBe(T('2026-12-03T10:00:00Z'))
    expect(parseHubTime('2026-12-03T10:00:00.123Z')).toBe(T('2026-12-03T10:00:00.123Z'))
  })

  it('is null for missing or unreadable text', () => {
    expect(parseHubTime(null)).toBeNull()
    expect(parseHubTime('')).toBeNull()
    expect(parseHubTime('yesterday')).toBeNull()
  })
})
