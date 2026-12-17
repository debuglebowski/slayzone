import { useEffect } from 'react'
import { TASK_MOVE_STEPS, type TaskMoveStep } from '@slayzone/task-contracts'
import {
  electronBootstrap,
  hubHasFeature,
  useFederationOrNull,
  watchReopen
} from '@slayzone/transport/client'
import { Button, toast, useStableCallback } from '@slayzone/ui'
import {
  cancelCrossHubMove,
  pauseCrossHubMove,
  resumeCrossHubMove,
  skipSessionsOfCrossHubMove,
  syncCrossHubMoves,
  useTaskMovesStore,
  type TrackedMove
} from './cross-hub-moves'
import { getClientForHub } from './trpc'

/** A hub socket's state stream, as `watchReopen` reads it. */
type ConnectionStateSource = Parameters<typeof watchReopen>[0]

/** The part of a hub's client the push needs (`taskMoves.onChanged`). */
type MovesPushClient = {
  taskMoves: {
    onChanged: {
      subscribe: (input: undefined, opts: { onData: () => void }) => { unsubscribe: () => void }
    }
  }
}

const STEP_LABELS: Record<TaskMoveStep, string> = {
  lock: 'Locking',
  export: 'Reading',
  import: 'Writing content',
  'copy-files': 'Copying files',
  'copy-sessions': 'Copying agent sessions',
  links: 'Linking blockers',
  commit: 'Handing over',
  release: 'Finishing'
}

const QUIT_MESSAGE =
  'A task or project transfer is running. If you quit, it resumes the next time SlayZone starts.'

/** Whole-move progress: finished steps, plus the running step's share. */
function percent(m: TrackedMove): number {
  const steps = TASK_MOVE_STEPS.length
  const at = TASK_MOVE_STEPS.indexOf(m.move.step)
  const p = m.move.progress
  const within = p && p.step === m.move.step && p.total > 0 ? p.done / p.total : 0
  return Math.round(((at + within) / steps) * 100)
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** What a card says it moves: the project by name, or how many tasks. */
function moveTitle(
  m: TrackedMove,
  hub: string,
  projectName?: (projectId: string) => string | undefined
): string {
  const verb = m.move.mode === 'copy' ? 'Copying' : 'Moving'
  if (m.move.scope === 'project' && m.move.projectId) {
    const name = projectName?.(m.move.projectId)
    return name ? `${verb} project “${name}” to ${hub}` : `${verb} a project to ${hub}`
  }
  const n = m.move.taskIds.length
  return `${verb} ${n === 1 ? '1 task' : `${n} tasks`} to ${hub}`
}

/**
 * Moves of tasks to another hub (cross-hub-moves.ts): a progress card per unfinished
 * move, with pause, resume and cancel. Mounted once, by the app shell. It also keeps
 * the moves in sync with the hubs (at start — resuming a move left running by a quit
 * or a crash — then as `watchMoves` says a hub's moves may have changed), and asks
 * before quitting while one runs.
 */
export function TaskMovesPanel({
  hubIds,
  hubName,
  projectName
}: {
  /** The hubs the app is connected to. */
  hubIds: readonly string[]
  hubName: (hubId: string) => string
  /** A project move's card names its project (undefined: not known here). */
  projectName?: (projectId: string) => string | undefined
}): React.JSX.Element | null {
  const moves = useTaskMovesStore((s) => s.moves)
  const anyRunning = Object.values(moves).some((m) => m.running)
  const hubKey = hubIds.join('\n')
  // The shell hands a new `hubName` each render: the sync reads the latest one, and
  // never restarts (re-reading every hub) for it.
  const nameOf = useStableCallback(hubName)
  const fed = useFederationOrNull()

  useEffect(() => {
    const all = hubKey ? hubKey.split('\n') : []
    const sync = movesSyncer(all, nameOf)
    sync(all)
    return watchMoves(all, sync, (hubId) => fed?.resolve(hubId)?.ws.wsClient.connectionState)
  }, [hubKey, nameOf, fed])

  useEffect(() => {
    void electronBootstrap.setQuitGuard(anyRunning ? { message: QUIT_MESSAGE } : null)
  }, [anyRunning])

  const list = Object.values(moves)
  if (list.length === 0) return null
  return (
    <div
      className="fixed right-4 bottom-4 z-50 flex w-80 flex-col gap-2"
      data-testid="task-moves-panel"
    >
      {list.map((m) => {
        const pct = percent(m)
        const canCancel =
          !m.running && TASK_MOVE_STEPS.indexOf(m.move.step) <= TASK_MOVE_STEPS.indexOf('commit')
        const run = (action: () => Promise<void>) => () => {
          action().catch((e: unknown) => toast.error(`Move: ${errorText(e)}`))
        }
        return (
          <div
            key={m.move.id}
            className="flex flex-col gap-2 rounded-lg border border-border bg-popover p-3 text-sm shadow-lg"
            data-testid={`task-move-${m.move.id}`}
            data-status={m.move.status}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">
                {moveTitle(m, hubName(m.move.peerHubId), projectName)}
              </span>
              <span className="text-muted-foreground">{pct}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
            </div>
            <div className="text-muted-foreground">
              {m.move.status === 'paused'
                ? 'Paused'
                : m.move.status === 'failed'
                  ? `Stopped: ${m.move.error ?? 'error'}`
                  : m.pauseRequested
                    ? `${STEP_LABELS[m.move.step]} — pausing after this step`
                    : STEP_LABELS[m.move.step]}
            </div>
            <div className="flex justify-end gap-2">
              {m.move.status === 'running' && m.running && !m.pauseRequested && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={run(() => pauseCrossHubMove(m.move.id))}
                >
                  Pause
                </Button>
              )}
              {(m.move.status === 'paused' || m.move.status === 'failed') &&
                m.move.includeSessions &&
                m.move.step === 'copy-sessions' && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-testid="task-move-skip-sessions"
                    onClick={run(() => skipSessionsOfCrossHubMove(m.move.id))}
                  >
                    Resume without sessions
                  </Button>
                )}
              {(m.move.status === 'paused' || m.move.status === 'failed') && (
                <Button size="sm" onClick={run(() => resumeCrossHubMove(m.move.id))}>
                  Resume
                </Button>
              )}
              {canCancel && m.move.status !== 'running' && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={run(() => cancelCrossHubMove(m.move.id))}
                >
                  Cancel
                </Button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/**
 * A sync of the given hubs' moves into the store: one at a time, never in parallel.
 * Hubs asked for while one runs are read together once it ends.
 */
function movesSyncer(
  all: readonly string[],
  hubName: (hubId: string) => string
): (hubIds: readonly string[]) => void {
  let syncing = false
  const pending = new Set<string>()
  const sync = (hubIds: readonly string[]): void => {
    for (const id of hubIds) pending.add(id)
    if (syncing || pending.size === 0) return
    syncing = true
    const read = [...pending]
    pending.clear()
    void syncCrossHubMoves(all, hubName, read)
      .catch((e: unknown) => console.warn('[task-moves] sync failed:', e))
      .finally(() => {
        syncing = false
        sync([])
      })
  }
  return sync
}

/** How often a move another device runs is read again (it may have gone quiet). */
const ELSEWHERE_EVERY_TICKS = 30

/**
 * Run `sync` for a hub whenever its moves may have changed:
 * - a hub that pushes move changes (`task-moves-push`) on each push;
 * - any hub when its socket (re)opens (a push sent while it was down is lost, and a
 *   first read made before it opened may have failed);
 * - a hub that cannot push every 2s, as before (CLI handoffs and transfers must
 *   progress while the window is hidden);
 * - a hub with a move running that nobody here runs, once a minute: no push says
 *   when the device running it quits, so it is taken over once it goes quiet.
 * Returns the stop.
 */
function watchMoves(
  hubIds: readonly string[],
  sync: (hubIds: readonly string[]) => void,
  connectionOf: (hubId: string) => ConnectionStateSource | undefined
): () => void {
  let stopped = false
  const polled = new Set<string>()
  const unsubs: Array<() => void> = []
  for (const hubId of hubIds) {
    const client = getClientForHub(hubId) as unknown as MovesPushClient
    const source = connectionOf(hubId)
    if (source) unsubs.push(watchReopen(source, () => sync([hubId])))
    void hubHasFeature(client as unknown as Parameters<typeof hubHasFeature>[0], 'task-moves-push')
      .then((pushes) => {
        if (stopped) return
        if (!pushes) {
          polled.add(hubId)
          return
        }
        const sub = client.taskMoves.onChanged.subscribe(undefined, {
          onData: () => sync([hubId])
        })
        unsubs.push(() => sub.unsubscribe())
      })
      .catch(() => {
        polled.add(hubId)
      })
  }
  let ticks = 0
  // eslint-disable-next-line no-restricted-syntax -- CLI handoffs and transfers must progress while the window is hidden.
  const timer = setInterval(() => {
    ticks++
    const due = new Set(polled)
    if (ticks % ELSEWHERE_EVERY_TICKS === 0)
      for (const m of Object.values(useTaskMovesStore.getState().moves))
        if (m.move.status === 'running' && !m.running && hubIds.includes(m.sourceHubId))
          due.add(m.sourceHubId)
    if (due.size > 0) sync([...due])
  }, 2000)
  return () => {
    stopped = true
    clearInterval(timer)
    for (const u of unsubs) u()
  }
}
