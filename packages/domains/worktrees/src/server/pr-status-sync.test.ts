import { describe, expect, it } from 'vitest'
import { parseColumnsConfig } from '@slayzone/projects-contracts'
import { DEFAULT_PR_STATUS_MAPPING } from '@slayzone/task-contracts'
import type { ObservedPr, PrObservation } from './pr-merge-done'
import { decidePrPhaseChanges, prPhaseOf, resolvePrStatusTarget } from './pr-status-sync'

const T = (iso: string) => Date.parse(iso)
const SINCE = T('2026-12-01T00:00:00Z')

const pr = (over: Partial<ObservedPr> = {}): ObservedPr => ({
  url: 'https://github.com/acme/app/pull/7',
  number: 7,
  state: 'OPEN',
  mergedAt: null,
  isDraft: false,
  reviewDecision: null,
  createdAt: '2026-12-02T00:00:00Z',
  ...over
})
const obs = (
  taskId: string,
  p: ObservedPr | null,
  source: 'linked' | 'branch' = 'linked'
): PrObservation => ({
  taskId,
  source,
  pr: p
})

describe('prPhaseOf', () => {
  it('reads the phase from state, draft flag and review decision', () => {
    expect(prPhaseOf(pr({ isDraft: true }))).toBe('draft')
    expect(prPhaseOf(pr())).toBe('ready')
    expect(prPhaseOf(pr({ reviewDecision: 'REVIEW_REQUIRED' }))).toBe('ready')
    expect(prPhaseOf(pr({ reviewDecision: 'CHANGES_REQUESTED' }))).toBe('changes_requested')
    expect(prPhaseOf(pr({ reviewDecision: 'APPROVED' }))).toBe('approved')
    expect(prPhaseOf(pr({ state: 'MERGED', reviewDecision: 'APPROVED' }))).toBe('merged')
    expect(prPhaseOf(pr({ state: 'CLOSED', isDraft: true }))).toBe('closed')
  })
})

describe('decidePrPhaseChanges', () => {
  const decide = (
    observations: PrObservation[],
    lastSeen: Array<[string, { prUrl: string; phase: string }]> = [],
    watching: Array<[string, number]> = [['t1', SINCE]]
  ) =>
    decidePrPhaseChanges({
      observations,
      statusWatchingSince: new Map(watching),
      lastSeen: new Map(lastSeen) as never
    })

  it('a phase that differs from the last one seen for the same PR is an event', () => {
    const { changes } = decide(
      [obs('t1', pr({ reviewDecision: 'CHANGES_REQUESTED' }))],
      [['t1', { prUrl: 'https://github.com/acme/app/pull/7', phase: 'ready' }]]
    )
    expect(changes).toEqual([
      {
        taskId: 't1',
        prUrl: 'https://github.com/acme/app/pull/7',
        prNumber: 7,
        phase: 'changes_requested',
        event: true
      }
    ])
  })

  it('the same phase again is no change: a manual card move wins until the next PR event', () => {
    expect(
      decide(
        [obs('t1', pr())],
        [['t1', { prUrl: 'HTTPS://github.com/acme/app/pull/7/files', phase: 'ready' }]]
      ).changes
    ).toEqual([])
  })

  it('a PR first seen counts as an event only when it was opened after watching started', () => {
    expect(decide([obs('t1', pr({ isDraft: true }))]).changes).toEqual([
      expect.objectContaining({ phase: 'draft', event: true })
    ])
    // Opened before: recorded as the baseline (the card shows it), nothing moves.
    expect(decide([obs('t1', pr({ createdAt: '2026-11-20T00:00:00Z' }))]).changes).toEqual([
      expect.objectContaining({ phase: 'ready', event: false })
    ])
    expect(decide([obs('t1', pr({ createdAt: null }))]).changes).toEqual([
      expect.objectContaining({ event: false })
    ])
  })

  it('a different PR than the one last seen is a first sighting', () => {
    const other = pr({
      url: 'https://github.com/acme/app/pull/9',
      number: 9,
      createdAt: '2026-11-01T00:00:00Z'
    })
    expect(
      decide(
        [obs('t1', other)],
        [['t1', { prUrl: 'https://github.com/acme/app/pull/7', phase: 'ready' }]]
      ).changes
    ).toEqual([expect.objectContaining({ prNumber: 9, phase: 'ready', event: false })])
  })

  it('no PR, a task not watching, or a PR several tasks reach by branch changes nothing', () => {
    expect(decide([obs('t1', null)]).changes).toEqual([])
    expect(decide([obs('t2', pr())]).changes).toEqual([])
    expect(
      decide(
        [obs('t1', pr(), 'branch'), obs('t2', pr(), 'branch')],
        [],
        [
          ['t1', SINCE],
          ['t2', SINCE]
        ]
      ).changes
    ).toEqual([])
  })
})

describe('resolvePrStatusTarget', () => {
  const custom = parseColumnsConfig(
    JSON.stringify([
      { id: 'todo', label: 'Todo', color: 'blue', position: 0, category: 'unstarted' },
      { id: 'doing', label: 'In Progress', color: 'yellow', position: 1, category: 'started' },
      { id: 'qa', label: 'QA', color: 'purple', position: 2, category: 'started' },
      { id: 'shipped', label: 'Shipped', color: 'green', position: 3, category: 'completed' },
      { id: 'dropped', label: 'Dropped', color: 'slate', position: 4, category: 'canceled' }
    ])
  )

  it('stay = no move, done = the completed column, else a column id or label', () => {
    expect(resolvePrStatusTarget('stay', null)).toBeNull()
    expect(resolvePrStatusTarget('done', null)).toBe('done')
    expect(resolvePrStatusTarget('done', custom)).toBe('shipped')
    expect(resolvePrStatusTarget(DEFAULT_PR_STATUS_MAPPING.ready, null)).toBe('review')
    expect(resolvePrStatusTarget('in_progress', custom)).toBe('doing')
    expect(resolvePrStatusTarget('qa', custom)).toBe('qa')
  })

  it('a column the project does not have resolves to nothing (no move)', () => {
    expect(resolvePrStatusTarget('review', custom)).toBeNull()
  })
})
