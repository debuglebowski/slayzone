import { create } from 'zustand'
import { createTaskMoveSteps, runTaskMove, type TaskMoveJournal } from '@slayzone/task/client'
import type { TaskMove } from '@slayzone/task-contracts'
import { matchProjectRef } from '@slayzone/projects-contracts'
import { FAIL_WHILE_SIGNED_OUT, useHubOwnershipStore } from '@slayzone/transport/client'
import { getClientForHub, type TasksTrpcClient } from './trpc'

/**
 * Moves of tasks to another hub, as this app runs and watches them (slice 3e). The
 * hub the tasks leave keeps each move's journal; this store mirrors the unfinished
 * moves of every hub the app knows, runs the ones this app started or resumed, and
 * answers which tasks are moving (the "Moving…" mark on cards and rows).
 *
 * One code path runs a move: {@link runTaskMove}, for a fresh start, a resume after
 * pause, and a move the app finds running at start (a crash or a quit in between).
 */

export interface TrackedMove {
  move: TaskMove
  /** The hub the tasks leave (whose journal this is). */
  sourceHubId: string
  /** This app is running the move's steps now. */
  running: boolean
  /** Pause asked: takes effect after the running step. */
  pauseRequested: boolean
}

interface TaskMovesState {
  moves: Record<string, TrackedMove>
}

export const useTaskMovesStore = create<TaskMovesState>(() => ({ moves: {} }))

const setMove = (id: string, patch: Partial<TrackedMove>): void =>
  useTaskMovesStore.setState((s) => {
    const prev = s.moves[id]
    if (!prev && !patch.move) return s
    return { moves: { ...s.moves, [id]: { ...(prev as TrackedMove), ...patch } } }
  })

const forget = (id: string): void =>
  useTaskMovesStore.setState((s) => {
    const { [id]: _gone, ...rest } = s.moves
    return { moves: rest }
  })

/** A running move whose journal has not moved for this long has nobody running it. */
const ORPHANED_AFTER_MS = 60_000

const UNFINISHED = new Set<TaskMove['status']>(['running', 'paused', 'failed'])

/** Whether `taskId` is in an unfinished move this app knows of. */
export function useIsTaskMoving(taskId: string | null | undefined): boolean {
  return useTaskMovesStore((s) =>
    taskId
      ? Object.values(s.moves).some(
          (m) =>
            m.move.mode !== 'copy' &&
            UNFINISHED.has(m.move.status) &&
            m.move.taskIds.includes(taskId)
        )
      : false
  )
}

function journalOf(client: TasksTrpcClient): TaskMoveJournal {
  return {
    get: (id) => client.taskMoves.get.query({ id }),
    advance: (id, completed) => client.taskMoves.advance.mutate({ id, completed }),
    progress: (id, step, done, total) =>
      client.taskMoves.progress.mutate({ id, step, done, total }),
    pause: (id) => client.taskMoves.pause.mutate({ id }),
    fail: (id, error) => client.taskMoves.fail.mutate({ id, error }),
    release: (id) => client.taskMoves.release.mutate({ id })
  }
}

const activeDrivers = new Set<string>()

/** Only one local driver may enter a journal, including concurrent reloads. */
async function drive(id: string, sourceHubId: string): Promise<void> {
  if (activeDrivers.has(id)) return
  activeDrivers.add(id)
  try {
    await driveTransfer(id, sourceHubId)
  } catch (error) {
    console.warn('[task-moves] runner unavailable:', error)
    setMove(id, { running: false })
  } finally {
    activeDrivers.delete(id)
  }
}

/** Run move `id` (journal on `sourceHubId`) to its end, pause or failure. */
async function driveTransfer(id: string, sourceHubId: string): Promise<void> {
  const tracked = useTaskMovesStore.getState().moves[id]
  if (tracked?.running) return
  const source = getClientForHub(sourceHubId) as unknown as TasksTrpcClient
  const first = await source.taskMoves.get.query({ id })
  const target = getClientForHub(
    first.peerHubId === 'same-hub' ? sourceHubId : first.peerHubId
  ) as unknown as TasksTrpcClient
  setMove(id, { move: first, sourceHubId, running: true, pauseRequested: false })
  const done = await runTaskMove(id, {
    journal: journalOf(source),
    steps: createTaskMoveSteps({
      sourceHubId,
      source: {
        exportBundle: (moveId) => source.taskMoves.export.query({ id: moveId }),
        addRemoteBlockers: (moveId, links) =>
          source.taskMoves.addRemoteBlockers.mutate({ moveId, links }).then(() => undefined),
        fileManifest: (moveId) => source.artifacts.moveManifest.query({ moveId }),
        readFile: (moveId, ref, offset, length) =>
          source.artifacts.moveRead.query({ moveId, ref, offset, length }),
        sessionsExport: (moveId, taskId) =>
          source.taskMoves.sessionsExport.mutate({ moveId, taskId }),
        sessionsRead: (input) => source.taskMoves.sessionsRead.query(input),
        sessionsReadAttachment: (input) => source.taskMoves.sessionsReadAttachment.query(input),
        sessionsFiles: (moveId, taskId) => source.taskMoves.sessionsFiles.query({ moveId, taskId }),
        sessionsFileRead: (input) => source.taskMoves.sessionsFileRead.query(input),
        sessionsDiscard: (moveId) =>
          source.taskMoves.sessionsDiscard.mutate({ moveId }).then(() => undefined)
      },
      target: {
        importBundle: (input) => target.taskMoves.import.mutate(input).then(() => undefined),
        addRemoteBlockers: (moveId, links) =>
          target.taskMoves.addRemoteBlockers.mutate({ moveId, links }).then(() => undefined),
        missingFiles: (moveId, entries) => target.artifacts.moveMissing.mutate({ moveId, entries }),
        writeFile: (input) => target.artifacts.moveWrite.mutate(input).then(() => undefined),
        clearStaging: (moveId) =>
          target.artifacts.moveClearStaging.mutate({ moveId }).then(() => undefined),
        sessionsBegin: (moveId, taskId, manifest) =>
          target.taskMoves.sessionsBegin.mutate({ moveId, taskId, manifest }),
        sessionsChunk: (input) =>
          target.taskMoves.sessionsChunk.mutate(input).then(() => undefined),
        sessionsFinish: (moveId, taskId, transferId) =>
          target.taskMoves.sessionsFinish.mutate({ moveId, taskId, transferId }),
        sessionsPutAttachment: (input) =>
          target.taskMoves.sessionsPutAttachment.mutate(input).then(() => undefined),
        sessionsActivate: (input) =>
          target.taskMoves.sessionsActivate.mutate(input).then(() => undefined),
        sessionsFilesMissing: (moveId, taskId, entries) =>
          target.taskMoves.sessionsFilesMissing.mutate({ moveId, taskId, entries }),
        sessionsFileWrite: (input) =>
          target.taskMoves.sessionsFileWrite.mutate(input).then(() => undefined),
        sessionsImportLedger: (moveId, taskId, ledger) =>
          target.taskMoves.sessionsImportLedger
            .mutate({ moveId, taskId, ledger })
            .then(() => undefined),
        sessionsRegister: (moveId, taskId, chats) =>
          target.taskMoves.sessionsRegister.mutate({ moveId, taskId, chats }).then(() => undefined),
        commit: (moveId) => target.taskMoves.commit.mutate({ id: moveId }).then(() => undefined)
      }
    }),
    pauseRequested: () => useTaskMovesStore.getState().moves[id]?.pauseRequested ?? false,
    onUpdate: (move) => setMove(id, { move })
  }).catch(async (error: unknown) => {
    // A call that failed outside a step (a hub went away mid-journal): recorded as
    // failed when the source still answers, else left for the next resume.
    const message = error instanceof Error ? error.message : String(error)
    return source.taskMoves.fail.mutate({ id, error: message }).catch(() => ({
      ...first,
      status: 'failed' as const,
      error: message
    }))
  })
  setMove(id, { move: done, running: false })
  if (done.status === 'done') {
    if (done.mode === 'copy') {
      forget(id)
      return
    }
    // The tasks are the target hub's: every open tab and link resolves there now.
    const { noteProjectHub, noteTaskHub } = useHubOwnershipStore.getState()
    for (const taskId of done.taskIds) noteTaskHub(taskId, done.peerHubId)
    if (done.scope === 'project' && done.projectId) noteProjectHub(done.projectId, done.peerHubId)
    forget(id)
  }
}

/** Begin moving `taskIds` to `targetProjectId` on `targetHubId`, and run it. */
export async function startCrossHubMove(input: {
  sourceHubId: string
  mode?: 'move' | 'copy'
  targetHubId: string
  targetProjectId: string
  taskIds: string[]
  includeSubtasks: boolean
  includeSessions?: boolean
}): Promise<TaskMove> {
  const source = getClientForHub(input.sourceHubId) as unknown as TasksTrpcClient
  const move = await source.taskMoves.begin.mutate({
    id: crypto.randomUUID(),
    mode: input.mode,
    taskIds: input.taskIds,
    targetHubId: input.targetHubId,
    targetProjectId: input.targetProjectId,
    includeSubtasks: input.includeSubtasks,
    includeSessions: input.includeSessions ?? true
  })
  setMove(move.id, { move, sourceHubId: input.sourceHubId, running: false, pauseRequested: false })
  void drive(move.id, input.sourceHubId)
  return move
}

/**
 * Begin moving project `projectId` (every task in it and its own rows) from
 * `sourceHubId` to `targetHubId`, and run it. The project keeps its id there.
 */
export async function startProjectMove(input: {
  sourceHubId: string
  mode?: 'move' | 'copy'
  targetHubId: string
  projectId: string
  includeSessions?: boolean
}): Promise<TaskMove> {
  const source = getClientForHub(input.sourceHubId) as unknown as TasksTrpcClient
  const move = await source.taskMoves.beginProject.mutate({
    id: crypto.randomUUID(),
    mode: input.mode,
    projectId: input.projectId,
    targetHubId: input.targetHubId,
    includeSessions: input.includeSessions ?? true
  })
  setMove(move.id, { move, sourceHubId: input.sourceHubId, running: false, pauseRequested: false })
  void drive(move.id, input.sourceHubId)
  return move
}

/** Pause after the running step (its tasks stay locked). */
export async function pauseCrossHubMove(id: string): Promise<void> {
  const tracked = useTaskMovesStore.getState().moves[id]
  if (!tracked) return
  if (tracked.running) {
    setMove(id, { pauseRequested: true })
    return
  }
  const client = getClientForHub(tracked.sourceHubId) as unknown as TasksTrpcClient
  setMove(id, { move: await client.taskMoves.pause.mutate({ id }) })
}

/** Resume a paused or failed move from the step it stopped at. */
export async function resumeCrossHubMove(id: string): Promise<void> {
  const tracked = useTaskMovesStore.getState().moves[id]
  if (!tracked || tracked.running) return
  const client = getClientForHub(tracked.sourceHubId) as unknown as TasksTrpcClient
  const resumed = await client.taskMoves.resume.mutate({ id })
  setMove(id, { move: resumed })
  if (resumed.runnerRequested) return
  await drive(id, tracked.sourceHubId)
}

/** Leave the sessions behind after all and go on: only before they were copied. */
export async function skipSessionsOfCrossHubMove(id: string): Promise<void> {
  const tracked = useTaskMovesStore.getState().moves[id]
  if (!tracked || tracked.running) return
  const client = getClientForHub(tracked.sourceHubId) as unknown as TasksTrpcClient
  setMove(id, { move: await client.taskMoves.skipSessions.mutate({ id }) })
  await resumeCrossHubMove(id)
}

/**
 * Give up a move the target has not taken yet: the target drops what it imported,
 * the source lifts the lock. Refused by the hub once the target committed.
 */
export async function cancelCrossHubMove(id: string): Promise<void> {
  const tracked = useTaskMovesStore.getState().moves[id]
  if (!tracked || tracked.running) return
  const source = getClientForHub(tracked.sourceHubId) as unknown as TasksTrpcClient
  if (tracked.move.runnerRequested) {
    await source.taskMoves.cancel.mutate({ id })
    forget(id)
    return
  }
  const target = getClientForHub(
    tracked.move.peerHubId === 'same-hub' ? tracked.sourceHubId : tracked.move.peerHubId
  ) as unknown as TasksTrpcClient
  // The target's copy first: an abort of a move it never imported is refused (NOT_FOUND).
  await target.taskMoves.abort
    .mutate({ id: tracked.move.mode === 'copy' ? `${id}-copy` : id })
    .catch((error: unknown) => {
      if ((error as { data?: { code?: string } }).data?.code !== 'NOT_FOUND') throw error
    })
  await source.taskMoves.cancel.mutate({ id })
  forget(id)
}

/**
 * Read every hub's unfinished outgoing moves into the store, and run the ones the
 * journal says are running but nobody here runs (the app quit or crashed mid-move).
 * `hubIds` are every hub the app is connected to (a move's target is matched among
 * them); `read` the ones to read (default: all), e.g. the one hub that pushed a change.
 */
export async function syncCrossHubMoves(
  hubIds: readonly string[],
  hubName?: (id: string) => string,
  read: readonly string[] = hubIds
): Promise<void> {
  const seen = new Set<string>()
  // Hubs whose list did not come: what they hold is not known, so their moves stay.
  const unanswered = new Set<string>()
  const reading = new Set(read.filter((id) => hubIds.includes(id)))
  for (const hubId of reading) {
    const client = getClientForHub(hubId) as unknown as TasksTrpcClient
    // A hub signed out of fails at once instead of holding the call until a sign-in
    // (hubAuthHold.ts): the sync reads hubs one by one, so waiting on one would stop
    // it — and every later sync — for all of them.
    const moves = await client.taskMoves.list
      .query(
        { statuses: ['running', 'paused', 'failed'] },
        { context: { [FAIL_WHILE_SIGNED_OUT]: true } }
      )
      .catch(() => {
        unanswered.add(hubId)
        return [] as TaskMove[]
      })
    for (const move of moves) {
      if (move.direction !== 'out') continue
      seen.add(move.id)
      const tracked = useTaskMovesStore.getState().moves[move.id]
      if (move.runnerRequested && move.runnerAction) {
        await client.taskMoves.clearAction.mutate({ id: move.id })
        if (move.runnerAction === 'cancel') {
          await client.taskMoves.cancel.mutate({ id: move.id })
          forget(move.id)
          continue
        }
        if (move.runnerAction === 'pause') {
          await client.taskMoves.pause.mutate({ id: move.id })
          continue
        }
        if (move.runnerAction === 'resume')
          Object.assign(move, await client.taskMoves.resume.mutate({ id: move.id }))
      }
      if (move.runnerRequested && move.status === 'running') {
        // A move begun elsewhere (`slay tasks move --hub`) is announced while its hub
        // is still at "lock", stopping the tasks' agents. Its target can only be set
        // once it waits at "export" (`resolveTarget` refuses anything else, which
        // failed the move); reaching "export" announces the move again.
        if (move.step !== 'export') continue
        try {
          const matches = hubIds.filter(
            (id) =>
              id === move.peerHubId || hubName?.(id).toLowerCase() === move.peerHubId.toLowerCase()
          )
          if (matches.length !== 1)
            throw new Error(`Target hub not connected or ambiguous: ${move.peerHubId}`)
          const targetId = matches[0]
          let projectId = move.targetProjectId
          if (move.scope === 'task') {
            const target = getClientForHub(targetId) as unknown as TasksTrpcClient
            const projects = await target.projects.list.query()
            const found = matchProjectRef(projects, projectId)
            if (found.kind === 'none') throw new Error(`Target project not found: ${projectId}`)
            if (found.kind === 'ambiguous')
              throw new Error(
                `Target project ambiguous: ${projectId} (${found.projects.map((p) => p.name).join(', ')})`
              )
            projectId = found.project.id
          }
          if (targetId === hubId && move.mode !== 'copy') {
            if (move.scope === 'project') throw new Error('The project already belongs to this hub')
            await client.taskMoves.finishLocal.mutate({ id: move.id, projectId })
            forget(move.id)
            continue
          }
          Object.assign(
            move,
            await client.taskMoves.resolveTarget.mutate({ id: move.id, hubId: targetId, projectId })
          )
          setMove(move.id, { move, sourceHubId: hubId, running: false, pauseRequested: false })
          void drive(move.id, hubId)
        } catch (error) {
          if (move.status === 'running')
            await client.taskMoves.fail.mutate({
              id: move.id,
              error: error instanceof Error ? error.message : String(error)
            })
        }
        continue
      }
      if (move.runnerAction) {
        setMove(move.id, {
          move,
          sourceHubId: hubId,
          running: tracked?.running ?? false,
          pauseRequested: tracked?.pauseRequested ?? false
        })
        if (move.runnerAction === 'cancel' && tracked?.running) {
          await pauseCrossHubMove(move.id)
          continue
        }
        await client.taskMoves.clearAction.mutate({ id: move.id })
        if (move.runnerAction === 'pause') await pauseCrossHubMove(move.id)
        if (move.runnerAction === 'resume') void resumeCrossHubMove(move.id)
        if (move.runnerAction === 'cancel') await cancelCrossHubMove(move.id)
        continue
      }
      if (tracked?.running) continue
      setMove(move.id, {
        move,
        sourceHubId: hubId,
        running: false,
        pauseRequested: tracked?.pauseRequested ?? false
      })
      // Running, but quiet for a while: whoever ran it is gone (quit, crash). A move
      // another device is driving keeps writing progress, so it is left to it.
      if (move.status === 'running' && Date.now() - move.updatedAt > ORPHANED_AFTER_MS)
        void drive(move.id, hubId)
    }
  }
  // A move no hub lists as unfinished any more (done or canceled elsewhere).
  for (const [id, tracked] of Object.entries(useTaskMovesStore.getState().moves)) {
    if (
      !tracked.running &&
      !seen.has(id) &&
      reading.has(tracked.sourceHubId) &&
      !unanswered.has(tracked.sourceHubId)
    )
      forget(id)
  }
}
