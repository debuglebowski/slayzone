import { randomUUID } from 'node:crypto'
import { currentSecurityContext } from '@slayzone/platform/security-log'
import type { BoardPart, TasksChange } from '@slayzone/task-contracts'

/**
 * The hub's board revision and a bounded journal of what changed at each one, so a
 * client that missed pushes (its socket dropped) asks only for what changed since the
 * revision it holds (`task.loadBoardChanges`) instead of reloading the whole board
 * (MBs). Same idea as the chat log's catch-up and the pty buffer's `afterSeq`.
 *
 * Fed by every `tasks-changed` on the hub's notify bus (`setNotifyEvents`), so it holds
 * exactly what the `notify.onTasksChanged` pushes announce: a change naming its rows
 * (and board lists), or one of unknown scope. An access change (sharing: a user gained
 * or lost a project or task) is noted too ({@link BoardJournal.noteAccessChanged}): the
 * rows a user may see changed without any row changing.
 *
 * In memory: a hub restart starts a new `epoch`, and a client holding another epoch's
 * revision reloads its board once. Nothing is written per change.
 */
export interface BoardJournal {
  /** This journal's identity: a revision means nothing under another epoch. */
  readonly epoch: string
  /** The latest revision; 0 before any change. */
  readonly revision: number
  /** One change (`undefined` = unknown scope), attributed to the user on the async
   *  context (who caused it). Answers its revision. */
  record(change: TasksChange | undefined): number
  /** What `userIds` may see changed (sharing). Answers its revision. */
  noteAccessChanged(userIds: readonly string[]): number
  /**
   * What changed for `userId` after revision `since`, up to `upTo` (default: now): the
   * named task ids and board lists, or why the caller must reload its whole board.
   * `userId` null: a hub without login (no owner gate) — every change counts.
   */
  changesSince(since: number, userId: string | null, upTo?: number): BoardJournalDelta
}

/** Why a delta cannot be answered: the caller reloads its whole board. */
export type BoardJournalFull = 'too-old' | 'ahead' | 'unscoped' | 'access'

export type BoardJournalDelta =
  | { full: BoardJournalFull }
  | { taskIds: string[]; parts: BoardPart[] }

interface Entry {
  revision: number
  /** null: unknown scope. */
  taskIds: readonly string[] | null
  parts: readonly BoardPart[]
  /** Who caused it (absent: the hub itself). */
  actor?: string
  /** An access change: the users it concerns. */
  users?: readonly string[]
}

/** How many changes a journal keeps. A client further behind reloads its board. */
export const BOARD_JOURNAL_CAPACITY = 5000

export function createBoardJournal(opts: { capacity?: number } = {}): BoardJournal {
  const capacity = opts.capacity ?? BOARD_JOURNAL_CAPACITY
  const epoch = randomUUID()
  const entries: Entry[] = []
  let revision = 0

  const push = (entry: Omit<Entry, 'revision'>): number => {
    revision += 1
    entries.push({ ...entry, revision })
    if (entries.length > capacity) entries.splice(0, entries.length - capacity)
    return revision
  }

  return {
    epoch,
    get revision() {
      return revision
    },
    record(change) {
      const actor = currentSecurityContext()?.actor ?? undefined
      return push({
        taskIds: change ? [...change.taskIds] : null,
        parts: change?.parts ? [...change.parts] : [],
        ...(actor ? { actor } : {})
      })
    },
    noteAccessChanged(userIds) {
      return push({ taskIds: null, parts: [], users: [...userIds] })
    },
    changesSince(since, userId, upTo = revision) {
      if (since > revision) return { full: 'ahead' }
      // Kept: entries[0].revision .. revision. `since` must be at most one before the oldest.
      const oldest = entries.length > 0 ? entries[0].revision : revision + 1
      if (since < 0 || since < oldest - 1) return { full: 'too-old' }
      const taskIds = new Set<string>()
      const parts = new Set<BoardPart>()
      for (const e of entries) {
        if (e.revision <= since || e.revision > upTo) continue
        // As the owner gate delivers the live event (`byActor`): another user's ping
        // that names nothing never reaches this user, nor do its named lists.
        const othersOwn = userId !== null && !!e.actor && e.actor !== userId
        if (e.users) {
          if (userId === null || e.users.includes(userId)) return { full: 'access' }
          continue
        }
        if (e.taskIds === null) {
          if (othersOwn) continue
          return { full: 'unscoped' }
        }
        for (const id of e.taskIds) taskIds.add(id)
        if (!othersOwn) for (const p of e.parts) parts.add(p)
      }
      return { taskIds: [...taskIds], parts: [...parts] }
    }
  }
}
