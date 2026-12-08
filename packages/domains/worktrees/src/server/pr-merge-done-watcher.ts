/**
 * The hub's watcher behind "mark a task done when its PR merges" (setting
 * `pr_merge_marks_done`, on by default). Hub-side on purpose: it works with no PR
 * panel open and for merges made anywhere (GitHub web, auto-merge, an agent's
 * `gh pr merge`).
 *
 * Cadence: a sweep 1 min after boot, then every 5 min, each delay ±20% jittered (many
 * hubs never sweep in step). When every check of a sweep fails (gh missing or logged
 * out, computer unreachable) the delay doubles up to 30 min, back to 5 after a good
 * sweep. A sweep does no gh work while the setting is off, no computer is connected,
 * or no open task has a PR. A successful in-app merge (`worktrees.mergePr`, not
 * `--auto`) checks its task (or project) at once: {@link requestPrMergeCheck}.
 *
 * A sweep: open tasks with a PR (store) → one `gh pr view` each on its computer
 * (pr-merge-done-gh.ts) → the pure decision (pr-merge-done.ts) → each task to
 * complete goes to its project's completed column through the hub's task update
 * (every side effect a done button has), then is recorded so it is never completed
 * again for that PR. A task with an agent mid-reply is left for a later sweep:
 * completing a task stops its agents. Checks never overlap: sweeps and targeted
 * checks run one after another.
 *
 * Watch PR rides the same sweep (no second poller): tasks switched to watch their PR
 * (`task_pr_watch`, pr-watch-store.ts) join the candidates, merge-done on or off.
 * After the `gh pr view` above, each watched task's PR gets one more gh call for its
 * checks, reviews and mergeability (pr-watch-gh.ts); what changed since the last look
 * (pr-watch.ts) is delivered into the task's main agent — before a merged task is
 * completed, so its agent hears of the merge. The snapshot is saved only once the
 * agent got the message: an agent that cannot be reached hears it on a later sweep.
 * While any task watches, sweeps come every {@link PrMergeDoneTiming.watchIntervalMs}.
 *
 * Status moves ride it too: each observed PR's phase (draft, ready, changes requested,
 * approved, merged, closed — pr-status-sync.ts) is recorded on the task (`pr_state`,
 * the card's ✅ / closed flag), and a PR EVENT (a phase that changed since the last
 * look) moves the task to where its project's mapping (`pr_status_mapping`) says,
 * logged "Moved by PR #N". Merges keep their own decision above, and go where the
 * mapping sends merges (default: the completed column; `stay` completes nothing).
 */
import type { SlayzoneDb } from '@slayzone/platform'
import { forEachIsolated } from '@slayzone/platform/isolation'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import type { DiagnosticSource } from '@slayzone/diagnostics/shared'
import {
  decideMergedPrCompletions,
  type MergeDoneAction,
  type PrObservation,
  type PrObservationResult,
  type PrWatchTask
} from './pr-merge-done'
import {
  applyPrPhaseToTask,
  completeTaskForMergedPr,
  createPrMergeDoneStore,
  type PrCheckScope,
  type PrMergeDoneStore,
  type PrPhaseApplyResult
} from './pr-merge-done-store'
import {
  PR_TARGET_STAY,
  type PrStatusMapping,
  type PrStatusTarget,
  type UpdateTaskInput
} from '@slayzone/task-contracts'
import { decidePrPhaseChanges, type PrPhaseChange } from './pr-status-sync'
import { observeTaskPrs, type PrObserveDeps } from './pr-merge-done-gh'
import { decidePrWatch, formatPrWatchMessage, type PrWatchSnapshot } from './pr-watch'
import { fetchPrWatchDetails, type PrWatchDetailResult, type PrWatchTarget } from './pr-watch-gh'
import { createPrWatchStore } from './pr-watch-store'

export type { PrCheckScope } from './pr-merge-done-store'

export interface PrMergeDoneTiming {
  initialDelayMs: number
  intervalMs: number
  maxBackoffMs: number
  /** The interval while any task watches its PR (Watch PR); default `intervalMs`. */
  watchIntervalMs?: number
  /** Each delay is scaled by a random factor in [1 - jitter, 1 + jitter]. */
  jitter: number
}

export const PR_MERGE_DONE_TIMING: PrMergeDoneTiming = {
  initialDelayMs: 60_000,
  intervalMs: 5 * 60_000,
  watchIntervalMs: 2 * 60_000,
  maxBackoffMs: 30 * 60_000,
  jitter: 0.2
}

export interface PrMergeDoneEvent {
  level: 'info' | 'warn'
  source: DiagnosticSource
  event: string
  message: string
  taskId?: string
  payload?: Record<string, unknown>
}

export interface PrMergeDoneWatcherDeps extends PrMergeDoneStore {
  now(): number
  /** In [0, 1). */
  random(): number
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
  /** The host is resetting (e2e): do nothing. */
  paused(): boolean
  /** A computer is connected: gh has somewhere to run. */
  hasComputer(): boolean
  observe(tasks: readonly PrWatchTask[]): Promise<PrObservationResult[]>
  /** An agent of the task is mid-reply: completing it now would stop that agent. */
  isMidReply(taskId: string): Promise<boolean>
  /**
   * Move a task whose PR merged to `target` (the mapping's merge target: by default
   * its completed column); false when it is no longer open or has no such column.
   */
  complete(action: MergeDoneAction, target: PrStatusTarget): Promise<boolean>
  /**
   * Record a PR phase on its task and, with a `target`, move it there (pr-merge-done-
   * store.ts `applyPrPhaseToTask`).
   */
  applyPhase(change: PrPhaseChange & { target: PrStatusTarget | null }): Promise<PrPhaseApplyResult>
  report(event: PrMergeDoneEvent): void
  /** Watch PR: every watched task, with what its agent was already told (null: no look yet). */
  listPrWatch(): Promise<Map<string, PrWatchSnapshot | null>>
  /** Watch PR: each target PR's checks, reviews and state. */
  fetchPrWatch(targets: readonly PrWatchTarget[]): Promise<PrWatchDetailResult[]>
  savePrWatch(taskId: string, snapshot: PrWatchSnapshot): Promise<void>
  /** Deliver text into the task's main agent; rejects when it could not. */
  wake(taskId: string, text: string): Promise<void>
}

export type PrCheckOutcome =
  | {
      kind: 'skipped'
      reason: 'paused' | 'disabled' | 'no-computer' | 'no-candidates'
    }
  | {
      kind: 'checked'
      checked: number
      failed: number
      completed: string[]
      deferred: string[]
      /** Tasks a PR event moved to another column (merges are in `completed`). */
      moved: string[]
      /** Watch PR: tasks whose agent was told something. */
      woken: string[]
    }
  | { kind: 'failed'; error: unknown }

export interface PrMergeDoneWatcher {
  start(): void
  stop(): void
  /** Check now: every open task with a PR, or only `scope`'s. Never rejects. */
  checkNow(scope?: PrCheckScope): Promise<PrCheckOutcome>
  /** Resolves once the checks running or queued now are done. */
  idle(): Promise<void>
}

const isFailure = (o: PrCheckOutcome): boolean =>
  o.kind === 'failed' || (o.kind === 'checked' && o.checked > 0 && o.failed === o.checked)

export function createPrMergeDoneWatcher(
  deps: PrMergeDoneWatcherDeps,
  timing: PrMergeDoneTiming = PR_MERGE_DONE_TIMING
): PrMergeDoneWatcher {
  let timer: unknown = null
  let running = false
  let failures = 0
  /** The last timed sweep saw a task watching its PR: sweep at the watch interval. */
  let watchingPrs = false
  let tail: Promise<unknown> = Promise.resolve()

  const jittered = (ms: number): number =>
    Math.round(ms * (1 - timing.jitter + 2 * timing.jitter * deps.random()))

  const arm = (ms: number): void => {
    if (!running) return
    timer = deps.setTimer(() => {
      timer = null
      void enqueue(undefined, true)
    }, jittered(ms))
  }

  const enqueue = (
    scope: PrCheckScope | undefined,
    fromTimer: boolean
  ): Promise<PrCheckOutcome> => {
    const result = tail.then(async () => {
      const outcome = await check(scope)
      if (fromTimer) {
        failures = isFailure(outcome) ? failures + 1 : 0
        const interval = watchingPrs
          ? (timing.watchIntervalMs ?? timing.intervalMs)
          : timing.intervalMs
        arm(Math.min(interval * 2 ** failures, timing.maxBackoffMs))
      }
      return outcome
    })
    tail = result
    return result
  }

  const check = async (scope: PrCheckScope | undefined): Promise<PrCheckOutcome> => {
    try {
      const outcome = await sweep(scope)
      if (isFailure(outcome))
        deps.report({
          level: 'warn',
          source: 'gh',
          event: 'pr_merge_done.sweep_failed',
          message: 'Every PR check failed (gh missing or logged out, or the computer unreachable)',
          payload: {
            scope: scope ?? null,
            checked: outcome.kind === 'checked' ? outcome.checked : 0
          }
        })
      return outcome
    } catch (error) {
      deps.report({
        level: 'warn',
        source: 'gh',
        event: 'pr_merge_done.sweep_failed',
        message: error instanceof Error ? error.message : String(error),
        payload: { scope: scope ?? null }
      })
      return { kind: 'failed', error }
    }
  }

  const sweep = async (scope: PrCheckScope | undefined): Promise<PrCheckOutcome> => {
    if (deps.paused()) return { kind: 'skipped', reason: 'paused' }
    // Watching starts when the switch is on, computer or not: a merge while no
    // computer is connected is still found once one is.
    const watching = await deps.syncWatching(deps.now())
    const prWatch = await deps.listPrWatch()
    if (scope === undefined) watchingPrs = prWatch.size > 0
    if (watching.size === 0 && prWatch.size === 0) return { kind: 'skipped', reason: 'disabled' }
    if (!deps.hasComputer()) return { kind: 'skipped', reason: 'no-computer' }
    const candidates = (await deps.listCandidates(scope)).filter(
      (c) => watching.has(c.projectId) || prWatch.has(c.id)
    )
    if (candidates.length === 0) return { kind: 'skipped', reason: 'no-candidates' }

    const results = await deps.observe(candidates)
    const observations = results.filter((r): r is PrObservation => !('error' in r))
    const failed = results.length - observations.length
    const outcome = {
      kind: 'checked' as const,
      checked: results.length,
      failed,
      completed: [] as string[],
      deferred: [] as string[],
      moved: [] as string[],
      woken: [] as string[]
    }
    // Watch PR first: a merged task's agent hears of it before the task completes.
    if (prWatch.size > 0) outcome.woken = await watchPrs(candidates, observations, prWatch)

    const mergeDone = new Set(candidates.filter((c) => watching.has(c.projectId)).map((c) => c.id))
    const withPr = observations.filter((o) => o.pr && mergeDone.has(o.taskId))
    if (withPr.length === 0) return outcome
    const projectOf = new Map(candidates.map((c) => [c.id, c.projectId]))
    const mappings = await deps.statusMappings([
      ...new Set(withPr.map((o) => projectOf.get(o.taskId) as string))
    ])
    const mappingOf = (taskId: string): PrStatusMapping | undefined =>
      mappings.get(projectOf.get(taskId) as string)

    await completeMerged(candidates, observations, watching, mergeDone, mappingOf, outcome)
    await syncPhases(withPr, projectOf, mappingOf, outcome)
    return outcome
  }

  const completeMerged = async (
    candidates: readonly PrWatchTask[],
    observations: readonly PrObservation[],
    watching: ReadonlyMap<string, number>,
    mergeDone: ReadonlySet<string>,
    mappingOf: (taskId: string) => PrStatusMapping | undefined,
    outcome: { completed: string[]; deferred: string[] }
  ): Promise<void> => {
    const merged = observations
      .filter((o) => o.pr?.state === 'MERGED' && mergeDone.has(o.taskId))
      .map((o) => o.taskId)
    if (merged.length === 0) return

    const [openSince, completed] = await Promise.all([
      deps.openSince(merged),
      deps.completedPairs(merged)
    ])
    const decision = decideMergedPrCompletions({
      watchingSince: new Map(
        candidates.map((c) => [c.id, watching.get(c.projectId) as number] as const)
      ),
      observations,
      openSince,
      completed
    })
    for (const action of decision.complete) {
      const target = mappingOf(action.taskId)?.merged ?? PR_TARGET_STAY
      // Mapped to stay: the merge moves nothing (the card still shows it merged).
      if (target === PR_TARGET_STAY) continue
      if (await deps.isMidReply(action.taskId)) {
        outcome.deferred.push(action.taskId)
        continue
      }
      if (await completeOne(action, target)) outcome.completed.push(action.taskId)
    }
  }

  /** Record each PR's phase on its task; a PR event moves it per its project's mapping. */
  const syncPhases = async (
    observations: readonly PrObservation[],
    projectOf: ReadonlyMap<string, string>,
    mappingOf: (taskId: string) => PrStatusMapping | undefined,
    outcome: { deferred: string[]; moved: string[] }
  ): Promise<void> => {
    const statusSince = await deps.statusWatching()
    const since = new Map<string, number>()
    for (const o of observations) {
      const at = statusSince.get(projectOf.get(o.taskId) as string)
      if (at !== undefined) since.set(o.taskId, at)
    }
    const { changes } = decidePrPhaseChanges({
      observations,
      statusWatchingSince: since,
      lastSeen: await deps.lastSeenPhases(observations.map((o) => o.taskId))
    })
    // One task's failure never stops the others; its event is retried next sweep.
    await forEachIsolated(
      changes,
      { pass: 'pr-status.sync', key: (c) => c.taskId, taskId: (c) => c.taskId },
      async (change) => {
        // Merges move through their own decision above; this only records them.
        const target =
          change.event && change.phase !== 'merged'
            ? (mappingOf(change.taskId)?.[change.phase] ?? PR_TARGET_STAY)
            : PR_TARGET_STAY
        let result: PrPhaseApplyResult
        try {
          result = await deps.applyPhase({
            ...change,
            target: target === PR_TARGET_STAY ? null : target
          })
        } catch (error) {
          deps.report({
            level: 'warn',
            source: 'task',
            event: 'pr_status.apply_failed',
            message: error instanceof Error ? error.message : String(error),
            taskId: change.taskId,
            payload: { ...change }
          })
          return
        }
        // Not recorded: the same event is seen again next sweep and retried.
        if (result === 'deferred') {
          outcome.deferred.push(change.taskId)
          return
        }
        if (result === 'gone') return
        await deps.recordPhase(change, deps.now()).catch(() => undefined)
        if (result === 'moved') {
          outcome.moved.push(change.taskId)
          deps.report({
            level: 'info',
            source: 'task',
            event: 'pr_status.moved',
            message: `Task moved by PR #${change.prNumber}: ${change.phase}`,
            taskId: change.taskId,
            payload: { ...change, target }
          })
        }
      }
    )
  }

  const watchPrs = async (
    candidates: readonly PrWatchTask[],
    observations: readonly PrObservation[],
    prWatch: ReadonlyMap<string, PrWatchSnapshot | null>
  ): Promise<string[]> => {
    const byId = new Map(candidates.map((c) => [c.id, c]))
    const targets: PrWatchTarget[] = []
    for (const o of observations) {
      const task = byId.get(o.taskId)
      if (task && o.pr && prWatch.has(o.taskId)) targets.push({ task, prUrl: o.pr.url })
    }
    if (targets.length === 0) return []
    const woken: string[] = []
    for (const result of await deps.fetchPrWatch(targets)) {
      if ('error' in result || !result.detail) continue
      const { taskId, detail } = result
      const { events, next } = decidePrWatch(prWatch.get(taskId) ?? null, detail)
      if (events.length > 0) {
        try {
          await deps.wake(taskId, formatPrWatchMessage(detail, events))
        } catch (error) {
          // Not saved: told on a later sweep, once the agent can hear it.
          deps.report({
            level: 'info',
            source: 'task',
            event: 'pr_watch.wake_failed',
            message: error instanceof Error ? error.message : String(error),
            taskId,
            payload: { prUrl: detail.url, events: events.map((e) => e.kind) }
          })
          continue
        }
        woken.push(taskId)
        deps.report({
          level: 'info',
          source: 'task',
          event: 'pr_watch.woke',
          message: `Agent told: PR #${detail.number} ${events.map((e) => e.kind).join(', ')}`,
          taskId,
          payload: { prUrl: detail.url, events: events.map((e) => e.kind) }
        })
      }
      await deps.savePrWatch(taskId, next).catch(() => undefined)
    }
    return woken
  }

  const completeOne = async (action: MergeDoneAction, target: PrStatusTarget): Promise<boolean> => {
    try {
      if (!(await deps.complete(action, target))) return false
    } catch (error) {
      deps.report({
        level: 'warn',
        source: 'task',
        event: 'pr_merge_done.complete_failed',
        message: error instanceof Error ? error.message : String(error),
        taskId: action.taskId,
        payload: { ...action }
      })
      return false
    }
    // Completed even if this record fails: the task's reopen history still keeps a
    // later reopen open (pr-merge-done.ts, merged-before-task-opened).
    await deps.recordCompleted(action, deps.now()).catch(() => undefined)
    deps.report({
      level: 'info',
      source: 'task',
      event: 'pr_merge_done.completed',
      message: `Task marked done: PR #${action.prNumber} merged`,
      taskId: action.taskId,
      payload: { ...action }
    })
    return true
  }

  return {
    start() {
      if (running) return
      running = true
      arm(timing.initialDelayMs)
    },
    stop() {
      running = false
      if (timer !== null) deps.clearTimer(timer)
      timer = null
    },
    checkNow: (scope) => enqueue(scope, false),
    idle: () => tail.then(() => undefined)
  }
}

let active: PrMergeDoneWatcher | null = null

/** The watcher {@link requestPrMergeCheck} reaches; null = none (hosts without it). */
export function setActivePrMergeDoneWatcher(watcher: PrMergeDoneWatcher | null): void {
  active = watcher
}

/**
 * A PR of `scope` was just merged in the app: check it now instead of at the next
 * sweep. Null when no watcher runs here.
 */
export function requestPrMergeCheck(scope: PrCheckScope): Promise<PrCheckOutcome | null> {
  return active ? active.checkNow(scope) : Promise.resolve(null)
}

export interface PrMergeDoneHubDeps {
  db: SlayzoneDb
  hasComputer(): boolean
  paused?(): boolean
  readPaths: PrObserveDeps['readPaths']
  projectRootForTask: PrObserveDeps['projectRootForTask']
  isMidReply(taskId: string): Promise<boolean>
  /** The hub's task update (`updateTaskOp` with its bus and board push). */
  updateTask(input: UpdateTaskInput): Promise<unknown>
  /** Watch PR: deliver text into the task's main agent (`slay agent send`'s path). */
  wakeAgent(taskId: string, text: string): Promise<void>
  timing?: PrMergeDoneTiming
}

/** Build the real watcher, start it, and make it the one in-app merges reach. */
export function startPrMergeDoneWatcher(hub: PrMergeDoneHubDeps): PrMergeDoneWatcher {
  const store = createPrMergeDoneStore(hub.db)
  const watchStore = createPrWatchStore(hub.db)
  const ghDeps: PrObserveDeps = {
    db: hub.db,
    readPaths: hub.readPaths,
    projectRootForTask: hub.projectRootForTask
  }
  const watcher = createPrMergeDoneWatcher(
    {
      syncWatching: (now) => store.syncWatching(now),
      listCandidates: (scope) => store.listCandidates(scope),
      openSince: (ids) => store.openSince(ids),
      completedPairs: (ids) => store.completedPairs(ids),
      recordCompleted: (action, now) => store.recordCompleted(action, now),
      statusWatching: () => store.statusWatching(),
      lastSeenPhases: (ids) => store.lastSeenPhases(ids),
      recordPhase: (change, now) => store.recordPhase(change, now),
      statusMappings: (ids) => store.statusMappings(ids),
      now: () => Date.now(),
      random: () => Math.random(),
      setTimer: (fn, ms) => {
        const t = setTimeout(fn, ms)
        t.unref?.()
        return t
      },
      clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
      paused: () => hub.paused?.() ?? false,
      hasComputer: () => hub.hasComputer(),
      observe: (tasks) => observeTaskPrs(tasks, ghDeps),
      isMidReply: (taskId) => hub.isMidReply(taskId),
      complete: (action, target) => completeTaskForMergedPr(hub.db, action, target, hub.updateTask),
      applyPhase: (change) =>
        applyPrPhaseToTask(hub.db, change, {
          update: hub.updateTask,
          isMidReply: hub.isMidReply
        }),
      report: ({ source, taskId, ...e }) =>
        recordDiagnosticEvent({ ...e, source, taskId: taskId ?? null }),
      listPrWatch: () => watchStore.listWatched(),
      fetchPrWatch: (targets) => fetchPrWatchDetails(targets, ghDeps),
      savePrWatch: (taskId, snapshot) => watchStore.saveSnapshot(taskId, snapshot),
      wake: (taskId, text) => hub.wakeAgent(taskId, text)
    },
    hub.timing
  )
  watcher.start()
  setActivePrMergeDoneWatcher(watcher)
  return watcher
}
