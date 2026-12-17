import { CARD_ROWS_INPUT, type BoardPart, type Task } from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import type { BoardParts, BoardRows } from './board-patch'
import type { BoardLoadReason } from './board-load-report'
import type { TasksTrpcClient } from './trpc'

/**
 * Board revisions (hub feature `board-revisions`): the revision each hub's board is up
 * to, so a socket that dropped catches up with what changed meanwhile
 * (`task.loadBoardChanges`, a few KB) instead of reloading the whole board (MBs).
 *
 * A board answers its `epoch` + `revision` (read before its rows); each `tasks-changed`
 * event carries the revision it brings the subscriber up to. A hub that keeps none
 * (0.48.0 and older) answers neither: its board reloads whole as before.
 */
export interface HeldRevision {
  epoch: string
  revision: number
}

/** The revision a board (or delta) is up to; null from a hub that keeps none. */
export function revisionOf(board: unknown): HeldRevision | null {
  if (typeof board !== 'object' || board === null) return null
  const { epoch, revision } = board as { epoch?: unknown; revision?: unknown }
  if (typeof epoch !== 'string' || epoch.length === 0) return null
  if (typeof revision !== 'number' || !Number.isInteger(revision)) return null
  return { epoch, revision }
}

/** Per hub: the revision its board is up to. */
export class BoardRevisions {
  private readonly byHub = new Map<string, HeldRevision>()

  held(hubId: string): HeldRevision | null {
    return this.byHub.get(hubId) ?? null
  }

  /** A whole board (or a delta) landed: it is up to its own revision, whatever was held. */
  landed(hubId: string, board: unknown): void {
    const at = revisionOf(board)
    if (at) this.byHub.set(hubId, at)
    else this.byHub.delete(hubId)
  }

  /** Every patch an event named applied: the board is up to the event's revision. */
  advance(hubId: string, revision: number | undefined): void {
    const held = this.byHub.get(hubId)
    if (!held || revision === undefined || revision <= held.revision) return
    this.byHub.set(hubId, { epoch: held.epoch, revision })
  }

  forget(hubId: string): void {
    this.byHub.delete(hubId)
  }
}

/** `task.loadBoardChanges`' delta (the server's `BoardDelta`, as rows the client reads). */
export interface BoardDelta extends HeldRevision {
  /** Every task that changed; one absent from `tasks` is gone. */
  taskIds: string[]
  parts: BoardPart[]
  tasks: Task[]
  taskTags: Record<string, string[]>
  blockedTaskIds: string[]
  nextTaskIds: Record<string, string | null>
  tags?: Tag[]
  allTaskTags?: Record<string, string[]>
  projects?: Project[]
}

type BoardChanges = BoardDelta | (HeldRevision & { full: true; reason: string })

/** A catch-up: the delta to patch in, or why the whole board reloads. */
export type BoardCatchUp = { delta: BoardDelta } | { full: BoardLoadReason }

/**
 * What a hub's board missed since `held`: a delta, or a whole board when none is held
 * (an older hub), the hub cannot answer one (another epoch, too far behind, a change of
 * unknown scope, an access change) or the read fails.
 */
export async function readBoardCatchUp(
  client: TasksTrpcClient,
  held: HeldRevision | null
): Promise<BoardCatchUp> {
  if (!held) return { full: 'reconnect' }
  const changes = (await client.task.loadBoardChanges
    .query({ epoch: held.epoch, sinceRevision: held.revision, ...CARD_ROWS_INPUT })
    .catch(() => null)) as BoardChanges | null
  if (!changes) return { full: 'reconnect:delta-failed' }
  if ('full' in changes) return { full: `reconnect:${changes.reason}` }
  return { delta: changes }
}

/** A delta's rows, as `task.loadBoardRows` answers them. */
export function deltaRowsOf(delta: BoardDelta): BoardRows {
  return {
    tasks: delta.tasks,
    taskTags: delta.taskTags,
    blockedTaskIds: delta.blockedTaskIds,
    nextTaskIds: delta.nextTaskIds
  }
}

/** A delta's lists, as a parts reload answers them. */
export function deltaPartsOf(delta: BoardDelta): BoardParts {
  return {
    ...(delta.tags ? { tags: delta.tags, taskTags: delta.allTaskTags } : {}),
    ...(delta.projects ? { projects: delta.projects } : {})
  }
}
