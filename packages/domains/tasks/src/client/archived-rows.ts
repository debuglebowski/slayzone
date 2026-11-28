import type { Task } from '@slayzone/task-contracts'
import type { BoardRows } from './board-patch'

/** An archived task the app holds outside its board, with what a board row carries. */
export interface ArchivedEntry {
  task: Task
  tags: string[]
  blocked: boolean
}

/** `rows` without its archived rows (and their tags / blocked ids). */
export function liveRowsOf(rows: BoardRows): BoardRows {
  const live = rows.tasks.filter((t) => !t.archived_at)
  if (live.length === rows.tasks.length) return rows
  const keep = new Set(live.map((t) => t.id))
  const taskTags: Record<string, string[]> = {}
  for (const [id, tags] of Object.entries(rows.taskTags)) if (keep.has(id)) taskTags[id] = tags
  return {
    ...rows,
    tasks: live,
    taskTags,
    blockedTaskIds: rows.blockedTaskIds.filter((id) => keep.has(id))
  }
}

/**
 * The archived tasks the app holds per hub, outside a board that leaves them out
 * (`archived: 'exclude'`): those open in a tab, a project's under "Show archived" or
 * its pull requests, and any a change event named. Composed into the app's task list
 * after the board's rows; kept current by the same events that patch the board.
 */
export class ArchivedRows {
  private byHub = new Map<string, Map<string, ArchivedEntry>>()

  private hub(hubId: string): Map<string, ArchivedEntry> {
    let m = this.byHub.get(hubId)
    if (!m) this.byHub.set(hubId, (m = new Map()))
    return m
  }

  /** Hold `task` (archived) on `hubId`, with no tags known. */
  put(hubId: string, task: Task, tags: string[] = [], blocked = false): void {
    this.hub(hubId).set(task.id, { task, tags, blocked })
  }

  /**
   * Take the freshly loaded rows of `ids` on `hubId`: an archived one is held (or
   * replaced), a live or absent one is let go (the board has it, or it is gone).
   * Returns whether anything held changed.
   */
  stash(hubId: string, ids: readonly string[], rows: BoardRows): boolean {
    const held = this.hub(hubId)
    const fresh = new Map(rows.tasks.map((t) => [t.id, t]))
    const blocked = new Set(rows.blockedTaskIds)
    let changed = false
    for (const id of ids) {
      const row = fresh.get(id)
      if (row?.archived_at) {
        const prev = held.get(id)
        const tags = rows.taskTags[id] ?? []
        if (
          prev?.task === row &&
          prev.blocked === blocked.has(id) &&
          prev.tags.join() === tags.join()
        )
          continue
        held.set(id, { task: row, tags, blocked: blocked.has(id) })
        changed = true
      } else if (held.delete(id)) {
        changed = true
      }
    }
    return changed
  }

  entries(hubId: string): ArchivedEntry[] {
    return [...(this.byHub.get(hubId)?.values() ?? [])]
  }

  ids(hubId: string): string[] {
    return [...(this.byHub.get(hubId)?.keys() ?? [])]
  }

  has(hubId: string, taskId: string): boolean {
    return this.byHub.get(hubId)?.has(taskId) ?? false
  }

  dropHub(hubId: string): void {
    this.byHub.delete(hubId)
  }
}
