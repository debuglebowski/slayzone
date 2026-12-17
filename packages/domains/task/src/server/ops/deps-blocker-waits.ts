import type { SlayzoneDb, BatchOp } from '@slayzone/platform'
import {
  BLOCKER_DEFAULT_STATE,
  blockerStateOf,
  describeBlockerWait,
  snoozeWatchMet,
  snoozeWatchStateSchema,
  type BlockerMatch,
  type BlockerWait,
  type SnoozeWatchState
} from '@slayzone/task-contracts'
import { isKnownStatus } from '@slayzone/projects-contracts'
import { readSnoozeWatchFacts } from '../snooze-condition.js'
import { InvalidTaskUpdateError, type OpDeps } from './shared.js'
import { isTaskBlocked, settleBlockAttention } from './block-attention.js'

/**
 * "Blocked by" links that clear themselves (`blocker-wait.ts` in @slayzone/task-contracts):
 * each waits for its blocker to reach a state. Every write of a link goes through
 * {@link writeBlockerLinks}: it checks the state, and marks a link met at once when its
 * blocker is already there (so it never blocks); the hub's waker (`snooze-wake.ts`)
 * marks the rest as their blockers get there.
 */

/** A link to write: the blocker, and what to wait for (absent: keep / done). */
export interface BlockerLinkInput {
  blockerTaskId: string
  state?: SnoozeWatchState
}

/** The stored form: null for the default (done), so old and new links read alike. */
const stored = (state: SnoozeWatchState): string | null =>
  JSON.stringify(state) === JSON.stringify(BLOCKER_DEFAULT_STATE) ? null : JSON.stringify(state)

/**
 * Writes `taskId`'s links to `links`' blockers — `add`: beside the others (a link it
 * already has keeps its state unless one is given); `set`: in place of all of them (a
 * link kept keeps its state and met time unless one is given); `unmet`: in place of the
 * ones still blocking (met ones stay, as the record of what cleared). A state given
 * re-arms the link (met again only if the blocker is there now). `refuseMet`: refused
 * when links are given and every one is met at once (the task would not be blocked).
 * `match`: when the task is unblocked — all its links met, or the first one (with 'any',
 * one met at once meets them all; `refuseMet` refuses it). One transaction; then the
 * task blocked by it is acknowledged, or unblocked by it asks for you again
 * (`block-attention.ts`). Returns every task whose row changed (the blocked task,
 * blockers gained or lost).
 */
export async function writeBlockerLinks(
  db: SlayzoneDb,
  taskId: string,
  links: readonly BlockerLinkInput[],
  mode: 'add' | 'set' | 'unmet',
  now: number = Date.now(),
  opts: { refuseMet?: boolean; match?: BlockerMatch } = {}
): Promise<string[]> {
  for (const link of links) {
    if (link.blockerTaskId === taskId)
      throw new InvalidTaskUpdateError('A task cannot block itself.')
    if (link.state && !snoozeWatchStateSchema.safeParse(link.state).success)
      throw new InvalidTaskUpdateError(`Invalid blocker state: ${JSON.stringify(link.state)}`)
  }
  const existing = await db.all<{
    task_id: string
    wait_state: string | null
    met_at: number | null
  }>('SELECT task_id, wait_state, met_at FROM task_dependencies WHERE blocks_task_id = ?', [taskId])
  const had = new Map(existing.map((r) => [r.task_id, r.wait_state]))
  const wasBlocked = await isTaskBlocked(db, taskId)
  const match: BlockerMatch =
    opts.match ??
    ((
      await db.get<{ blocker_match: string | null }>(
        'SELECT blocker_match FROM tasks WHERE id = ?',
        [taskId]
      )
    )?.blocker_match === 'any'
      ? 'any'
      : 'all')
  const facts = await readSnoozeWatchFacts(
    db,
    links.map((l) => l.blockerTaskId),
    now
  )
  const ops: BatchOp[] = []
  const wanted = new Set(links.map((l) => l.blockerTaskId))
  const metBefore = new Set(existing.filter((r) => r.met_at !== null).map((r) => r.task_id))
  if (mode !== 'add')
    for (const id of had.keys())
      if (!wanted.has(id) && !(mode === 'unmet' && metBefore.has(id)))
        ops.push({
          type: 'run',
          sql: 'DELETE FROM task_dependencies WHERE task_id = ? AND blocks_task_id = ?',
          params: [id, taskId]
        })
  let blocksAgain = false
  const metAtOnce: string[] = []
  for (const link of links) {
    const isNew = !had.has(link.blockerTaskId)
    if (!isNew && !link.state) continue
    const state = link.state ?? BLOCKER_DEFAULT_STATE
    const blocker = facts.get(link.blockerTaskId)
    if (blocker && state.kind === 'status' && !isKnownStatus(state.status, blocker.columns))
      throw new InvalidTaskUpdateError(
        `Unknown status ${JSON.stringify(state.status)} for "${blocker.title}".`
      )
    // Gone (deleted, archived) or already there: met now, it never blocks.
    const met = !blocker || snoozeWatchMet(state, blocker)
    if (!met) blocksAgain = true
    else
      metAtOnce.push(
        blocker ? `${blocker.title} ${describeBlockerWait(state, blocker.columns)}` : 'a task'
      )
    ops.push(
      isNew
        ? {
            type: 'run',
            sql: `INSERT INTO task_dependencies (task_id, blocks_task_id, wait_state, met_at, added_at)
                  VALUES (?, ?, ?, ?, ?)`,
            params: [link.blockerTaskId, taskId, stored(state), met ? now : null, now]
          }
        : {
            type: 'run',
            sql: `UPDATE task_dependencies SET wait_state = ?, met_at = ?, added_at = ?
                   WHERE task_id = ? AND blocks_task_id = ?`,
            params: [stored(state), met ? now : null, now, link.blockerTaskId, taskId]
          }
    )
  }
  if (opts.refuseMet && links.length > 0 && metAtOnce.length === links.length)
    throw new InvalidTaskUpdateError(`${metAtOnce.join(', ')} already`)
  // Any: one there already is the task's block over before it starts.
  if (match === 'any' && metAtOnce.length > 0) {
    if (opts.refuseMet) throw new InvalidTaskUpdateError(`${metAtOnce[0]} already`)
    blocksAgain = false
    ops.push({
      type: 'run',
      sql: 'UPDATE task_dependencies SET met_at = ? WHERE blocks_task_id = ? AND met_at IS NULL',
      params: [now, taskId]
    })
  }
  if (opts.match)
    ops.push({
      type: 'run',
      sql: 'UPDATE tasks SET blocker_match = ? WHERE id = ?',
      params: [opts.match === 'any' ? 'any' : null, taskId]
    })
  // Blocked again: the last reason it was unblocked no longer stands.
  if (blocksAgain)
    ops.push({
      type: 'run',
      sql: 'UPDATE tasks SET unblocked_by = NULL WHERE id = ?',
      params: [taskId]
    })
  if (ops.length > 0) await db.batchTxn(ops)
  await settleBlockAttention(db, taskId, wasBlocked)
  return [...new Set([taskId, ...had.keys(), ...wanted])]
}

/** `taskId`'s links: each blocker, what it waits for, and whether it got there. */
export async function getBlockerWaitsOp(db: SlayzoneDb, taskId: string): Promise<BlockerWait[]> {
  const rows = await db.all<{ task_id: string; wait_state: string | null; met_at: number | null }>(
    `SELECT d.task_id, d.wait_state, d.met_at FROM task_dependencies d
       JOIN tasks t ON t.id = d.task_id
      WHERE d.blocks_task_id = ? ORDER BY t.created_at, t.id`,
    [taskId]
  )
  return rows.map((r) => ({
    blockerTaskId: r.task_id,
    state: blockerStateOf(r.wait_state),
    metAt: r.met_at
  }))
}

/**
 * `taskId`'s links still blocking become exactly `links` (each re-armed with its state,
 * default done); links already met stay. The Blocked popover's write: `refuseMet` refuses
 * tasks that are all there already (the task would not be blocked); `match`: all of them
 * or the first one there unblocks it.
 */
export async function setBlockerWaitsOp(
  db: SlayzoneDb,
  taskId: string,
  links: readonly BlockerLinkInput[],
  deps: Pick<OpDeps, 'onMutation'> = {},
  opts: { refuseMet?: boolean; match?: BlockerMatch } = {}
): Promise<void> {
  const changed = await writeBlockerLinks(
    db,
    taskId,
    links.map((l) => ({ blockerTaskId: l.blockerTaskId, state: l.state ?? BLOCKER_DEFAULT_STATE })),
    'unmet',
    Date.now(),
    opts
  )
  deps.onMutation?.({ taskIds: changed, kinds: ['row'] })
}

/** What `taskId`'s link to `blockerTaskId` waits for: changed, and re-armed. */
export async function setBlockerStateOp(
  db: SlayzoneDb,
  taskId: string,
  blockerTaskId: string,
  state: SnoozeWatchState,
  deps: Pick<OpDeps, 'onMutation'> = {}
): Promise<void> {
  const link = await db.get<{ task_id: string }>(
    'SELECT task_id FROM task_dependencies WHERE task_id = ? AND blocks_task_id = ?',
    [blockerTaskId, taskId]
  )
  if (!link) throw new InvalidTaskUpdateError('That task does not block this one.')
  const changed = await writeBlockerLinks(db, taskId, [{ blockerTaskId, state }], 'add')
  deps.onMutation?.({ taskIds: changed, kinds: ['row'] })
}
