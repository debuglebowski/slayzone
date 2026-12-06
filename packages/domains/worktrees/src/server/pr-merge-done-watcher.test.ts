import { afterEach, describe, expect, it } from 'vitest'
import {
  createPrMergeDoneWatcher,
  requestPrMergeCheck,
  setActivePrMergeDoneWatcher,
  type PrMergeDoneWatcherDeps,
  type PrMergeDoneTiming
} from './pr-merge-done-watcher'
import type { PrObservationResult, PrWatchTask } from './pr-merge-done'

const TIMING: PrMergeDoneTiming = {
  initialDelayMs: 1_000,
  intervalMs: 10_000,
  maxBackoffMs: 60_000,
  jitter: 0.2
}
const MERGED_AT = '2026-12-03T10:00:00Z'
const NOW = Date.parse('2026-12-04T00:00:00Z')
const task = (id: string, over: Partial<PrWatchTask> = {}): PrWatchTask => ({
  id,
  projectId: 'p1',
  prUrl: `https://github.com/acme/app/pull/${id.slice(1)}`,
  hasOwnCheckout: false,
  ...over
})
const mergedObs = (t: PrWatchTask): PrObservationResult => ({
  taskId: t.id,
  source: 'linked',
  pr: { url: t.prUrl!, number: 1, state: 'MERGED', mergedAt: MERGED_AT }
})

/** Fakes for every dep, with a manual timer queue. */
function harness(over: Partial<PrMergeDoneWatcherDeps> = {}) {
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = []
  const calls = {
    listCandidates: [] as unknown[],
    observe: [] as string[][],
    complete: [] as string[],
    recorded: [] as string[],
    events: [] as string[]
  }
  let candidates: PrWatchTask[] = [task('t1')]
  const deps: PrMergeDoneWatcherDeps = {
    now: () => NOW,
    random: () => 0.5,
    setTimer: (fn, ms) => {
      const t = { fn, ms, cleared: false }
      timers.push(t)
      return t
    },
    clearTimer: (h) => {
      ;(h as { cleared: boolean }).cleared = true
    },
    paused: () => false,
    hasComputer: () => true,
    syncWatching: async () => new Map([['p1', Date.parse('2026-12-01T00:00:00Z')]]),
    listCandidates: async (scope) => {
      calls.listCandidates.push(scope)
      return candidates
    },
    observe: async (tasks) => {
      calls.observe.push(tasks.map((t) => t.id))
      return tasks.map(mergedObs)
    },
    openSince: async (ids) => new Map(ids.map((id) => [id, Date.parse('2026-12-02T00:00:00Z')])),
    completedPairs: async () => new Set(),
    isMidReply: async () => false,
    complete: async (taskId) => {
      calls.complete.push(taskId)
      return true
    },
    recordCompleted: async (action) => {
      calls.recorded.push(action.taskId)
    },
    report: (e) => calls.events.push(e.event),
    ...over
  }
  const watcher = createPrMergeDoneWatcher(deps, TIMING)
  /** Fire the newest live timer and let its sweep finish. */
  const tick = async () => {
    const live = timers.filter((t) => !t.cleared)
    const next = live.at(-1)
    if (!next) throw new Error('no timer armed')
    next.cleared = true
    next.fn()
    await watcher.idle()
  }
  return {
    watcher,
    timers,
    calls,
    tick,
    setCandidates: (c: PrWatchTask[]) => {
      candidates = c
    },
    liveDelays: () => timers.filter((t) => !t.cleared).map((t) => t.ms)
  }
}

afterEach(() => setActivePrMergeDoneWatcher(null))

describe('pr-merge-done watcher: scheduling', () => {
  it('first sweeps after the initial delay, then every interval', async () => {
    const h = harness()
    h.watcher.start()
    expect(h.liveDelays()).toEqual([1_000])
    await h.tick()
    expect(h.calls.observe).toEqual([['t1']])
    expect(h.liveDelays()).toEqual([10_000])
    await h.tick()
    expect(h.calls.observe).toHaveLength(2)
    expect(h.liveDelays()).toEqual([10_000])
  })

  it('jitters every delay within ±jitter', async () => {
    const lo = harness({ random: () => 0 })
    lo.watcher.start()
    expect(lo.liveDelays()).toEqual([800])
    const hi = harness({ random: () => 1 })
    hi.watcher.start()
    expect(hi.liveDelays()).toEqual([1_200])
  })

  it('start is idempotent and stop cancels the armed timer', () => {
    const h = harness()
    h.watcher.start()
    h.watcher.start()
    expect(h.liveDelays()).toHaveLength(1)
    h.watcher.stop()
    expect(h.liveDelays()).toEqual([])
  })

  it('backs off (doubling, capped) while every check fails, and recovers after a good sweep', async () => {
    let failing = true
    const h = harness({
      observe: async (tasks) =>
        tasks.map((t) => (failing ? { taskId: t.id, error: new Error('gh down') } : mergedObs(t)))
    })
    h.watcher.start()
    await h.tick()
    expect(h.liveDelays()).toEqual([20_000])
    await h.tick()
    expect(h.liveDelays()).toEqual([40_000])
    await h.tick()
    expect(h.liveDelays()).toEqual([60_000])
    await h.tick()
    expect(h.liveDelays()).toEqual([60_000])
    failing = false
    await h.tick()
    expect(h.liveDelays()).toEqual([10_000])
  })

  it('a dep that throws counts as a failed sweep and never stops the loop', async () => {
    const h = harness({
      listCandidates: async () => {
        throw new Error('db locked')
      }
    })
    h.watcher.start()
    await h.tick()
    expect(h.liveDelays()).toEqual([20_000])
    expect(h.calls.events).toContain('pr_merge_done.sweep_failed')
  })
})

describe('pr-merge-done watcher: skips', () => {
  it('does no gh work when the setting is off for every project', async () => {
    const h = harness({ syncWatching: async () => new Map() })
    h.watcher.start()
    await h.tick()
    expect(h.calls.listCandidates).toEqual([])
    expect(h.calls.observe).toEqual([])
    expect(h.liveDelays()).toEqual([10_000])
  })

  it("checks only tasks of projects that have it on, each from its project's start", async () => {
    const h = harness({
      syncWatching: async () =>
        new Map([
          ['p1', Date.parse('2026-12-01T00:00:00Z')],
          // Turned on after the merge: its task stays open.
          ['p3', Date.parse('2026-12-03T12:00:00Z')]
        ])
    })
    h.setCandidates([task('t1'), task('t2', { projectId: 'p2' }), task('t3', { projectId: 'p3' })])
    expect(await h.watcher.checkNow()).toMatchObject({ kind: 'checked', completed: ['t1'] })
    expect(h.calls.observe).toEqual([['t1', 't3']])
  })

  it('does no gh work while no computer is connected', async () => {
    const h = harness({ hasComputer: () => false })
    h.watcher.start()
    await h.tick()
    expect(h.calls.observe).toEqual([])
    expect(h.liveDelays()).toEqual([10_000])
  })

  it('does no gh work when no open task has a PR', async () => {
    const h = harness()
    h.setCandidates([])
    h.watcher.start()
    await h.tick()
    expect(h.calls.observe).toEqual([])
  })

  it('does nothing while the host is paused (test reset)', async () => {
    const h = harness({ paused: () => true })
    expect(await h.watcher.checkNow()).toEqual({ kind: 'skipped', reason: 'paused' })
    expect(h.calls.listCandidates).toEqual([])
  })
})

describe('pr-merge-done watcher: acting', () => {
  it('completes a merged task once and records it', async () => {
    const h = harness()
    const outcome = await h.watcher.checkNow()
    expect(outcome).toMatchObject({ kind: 'checked', completed: ['t1'], deferred: [] })
    expect(h.calls.complete).toEqual(['t1'])
    expect(h.calls.recorded).toEqual(['t1'])
    expect(h.calls.events).toContain('pr_merge_done.completed')
  })

  it('only looks up open times and completions for tasks whose PR merged', async () => {
    const seen: string[][] = []
    const h = harness({
      observe: async (tasks) =>
        tasks.map((t) =>
          t.id === 't2' ? mergedObs(t) : { taskId: t.id, source: 'linked' as const, pr: null }
        ),
      openSince: async (ids) => {
        seen.push([...ids])
        return new Map(ids.map((id) => [id, Date.parse('2026-12-02T00:00:00Z')]))
      }
    })
    h.setCandidates([task('t1'), task('t2')])
    await h.watcher.checkNow()
    expect(seen).toEqual([['t2']])
    expect(h.calls.complete).toEqual(['t2'])
  })

  it('defers a task whose agent is mid-reply, then completes it once idle', async () => {
    let busy = true
    const h = harness({ isMidReply: async () => busy })
    expect(await h.watcher.checkNow()).toMatchObject({ completed: [], deferred: ['t1'] })
    expect(h.calls.complete).toEqual([])
    expect(h.calls.recorded).toEqual([])
    busy = false
    expect(await h.watcher.checkNow()).toMatchObject({ completed: ['t1'], deferred: [] })
  })

  it('records nothing when the task was already closed meanwhile', async () => {
    const h = harness({ complete: async () => false })
    expect(await h.watcher.checkNow()).toMatchObject({ completed: [] })
    expect(h.calls.recorded).toEqual([])
  })

  it('a targeted check asks only for that task, and waits for a running sweep', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const order: string[] = []
    const h = harness({
      observe: async (tasks) => {
        order.push(`observe:${tasks.map((t) => t.id).join(',')}`)
        if (order.length === 1) await gate
        return tasks.map(mergedObs)
      },
      complete: async (id) => {
        order.push(`complete:${id}`)
        return true
      }
    })
    const sweep = h.watcher.checkNow()
    const targeted = h.watcher.checkNow({ taskId: 't1' })
    while (order.length === 0) await new Promise((r) => setTimeout(r, 0))
    // Give a wrongly parallel targeted check every chance to start.
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
    expect(order).toEqual(['observe:t1'])
    release()
    await Promise.all([sweep, targeted])
    expect(h.calls.listCandidates).toEqual([undefined, { taskId: 't1' }])
    expect(order[1]).toBe('complete:t1')
  })
})

describe('requestPrMergeCheck', () => {
  it('is a no-op without a running watcher', async () => {
    expect(await requestPrMergeCheck({ taskId: 't1' })).toBeNull()
  })

  it('runs a targeted check on the active watcher', async () => {
    const h = harness()
    setActivePrMergeDoneWatcher(h.watcher)
    expect(await requestPrMergeCheck({ taskId: 't1' })).toMatchObject({ completed: ['t1'] })
    expect(h.calls.listCandidates).toEqual([{ taskId: 't1' }])
  })
})
