/**
 * The `tasks-changed` refresh signal.
 *
 * A writer that knows EXACTLY which task rows it touched — and touched nothing
 * else the board shows (no other task's row, no tag definitions, projects or
 * groups) — names them in `taskIds`. The named rows themselves may be new, moved,
 * deleted, retagged or (un)blocked: the renderer patches just those rows
 * (`task.loadBoardRows`, which places a new or moved row before its board
 * successor) instead of reloading the whole board. Any writer that cannot vouch for that omits the
 * change, which means "anything may have changed": full reload. Omitting is
 * always safe; naming ids is a promise.
 */
export interface TasksChange {
  taskIds: readonly string[]
  /**
   * Board lists that changed besides those rows ({@link BoardPart}). A writer that
   * changed tag definitions (and no task row) sends `{ taskIds: [], parts: ['tags'] }`:
   * the renderer reloads that list alone instead of the whole board. Same promise as
   * `taskIds`: nothing else the board shows changed.
   */
  parts?: readonly BoardPart[]
  /**
   * What of the named tasks changed ({@link TaskChangeKind}), so a client refetches only
   * the queries that show it (a new artifact: the artifact lists, not the task's row,
   * reports, findings and tags). Absent: anything of them may have changed — always
   * safe. Same promise as `taskIds`: naming kinds vouches that nothing else of those
   * tasks changed. Says nothing of `parts`.
   */
  kinds?: readonly TaskChangeKind[]
}

/**
 * What of a task a {@link TasksChange} can say changed: `row` = the task's own row (its
 * fields, blocked state, sub-task links), `tags` = which tags it carries, `artifacts` =
 * its artifacts, folders and artifact links, `reports` = its agent reports, `findings` =
 * what its agents did outside SlayZone, `controls` = who controls it (orchestrators).
 */
export const TASK_CHANGE_KINDS = [
  'row',
  'tags',
  'artifacts',
  'reports',
  'findings',
  'controls'
] as const
export type TaskChangeKind = (typeof TASK_CHANGE_KINDS)[number]

/**
 * Board lists a {@link TasksChange} can name besides task rows: `tags` = tag
 * definitions and which tasks carry them, `projects` = project rows, `projectGroups` =
 * sidebar project groups.
 */
export const BOARD_PARTS = ['tags', 'projects', 'projectGroups'] as const
export type BoardPart = (typeof BOARD_PARTS)[number]

/**
 * What `notify.onTasksChanged` delivers. `taskIds: null` = unknown scope (full
 * reload). Bursts are coalesced server-side, so one event can carry the union
 * of several changes. Hubs that predate the payload send nothing at all —
 * consumers must read `undefined` as `null`.
 */
export interface TasksChangedEvent {
  taskIds: string[] | null
  /**
   * The board lists that changed besides `taskIds` (see `TasksChange.parts`). Sent
   * only to a subscriber that asked for them (`{ boardParts: true }`); any other gets
   * `taskIds: null` for an event that names a part, since it cannot read one.
   */
  parts?: BoardPart[]
  /**
   * The hub's board revision this event brings the subscriber up to: every change up to
   * it that the subscriber may see has been sent (this event included). Sent only to a
   * subscriber that asked (`{ revisions: true }`), by a hub that keeps them
   * (`board-revisions`). With the board's `epoch`, what `task.loadBoardChanges` takes
   * after a dropped socket.
   */
  revision?: number
  /**
   * What of `taskIds` changed (see `TasksChange.kinds`), merged across the coalesced
   * burst; absent = anything of them may have. Sent only to a subscriber that asked
   * (`{ changeKinds: true }`), by a hub that knows them (`task-change-kinds`).
   */
  kinds?: TaskChangeKind[]
}
