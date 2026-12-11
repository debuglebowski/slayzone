import { blockerWaitsUnmet, type BlockerMatch, type Task } from '@slayzone/task-contracts'
import { getClientForTask, type TaskTrpcClient } from '../trpc'
import type { TaskWatch } from '../TaskWatchPicker'
import { landedPatches, type TaskChange, type TaskChangePatch } from './taskChange'

/**
 * Sets the task's links still blocking to `links` (met ones stay), on the hub `client`
 * talks to. `refuseMet`: the hub refuses a link already met. `match`: unblocked once all
 * got there, or the first one (absent: as it was).
 */
export async function writeBlockerLinks(
  client: TaskTrpcClient,
  taskId: string,
  links: readonly TaskWatch[],
  refuseMet = false,
  match?: BlockerMatch
): Promise<void> {
  await client.task.setBlockerWaits.mutate({
    taskId,
    blockers: links.map((l) => ({ blockerTaskId: l.taskId, state: l.state })),
    refuseMet,
    ...(match ? { match } : {})
  })
  // The board's blocked set (links block without the flag).
  window.dispatchEvent(new CustomEvent('slayzone:blocked-changed'))
}

/** Undo / redo of a task's links, beside its fields: only when they changed. */
export function blockerLinksExtra(
  client: TaskTrpcClient,
  taskId: string,
  from: readonly TaskWatch[],
  to: readonly TaskWatch[]
): TaskChange['extra'] {
  return from.length === 0 && to.length === 0
    ? undefined
    : {
        undo: () => writeBlockerLinks(client, taskId, from),
        redo: () => writeBlockerLinks(client, taskId, to)
      }
}

type WakeFields = Pick<
  Task,
  | 'id'
  | 'acknowledged'
  | 'needs_attention'
  | 'is_blocked'
  | 'blocked_comment'
  | 'blocked_until'
  | 'snoozed_until'
  | 'status'
>

async function write(
  client: TaskTrpcClient,
  kind: TaskChange['kind'],
  task: WakeFields,
  after: TaskChangePatch
): Promise<TaskChange> {
  const updated = await client.task.update.mutate({ id: task.id, ...after })
  // With what the hub changed along with it (a wake asks for you again).
  return { kind, taskId: task.id, ...landedPatches(task, after, updated) }
}

/**
 * Ends the task's snooze now, of any kind (`snoozeOfWrite`), on its own hub: a change
 * SuperSlay's history can undo. Rejects when the write fails.
 */
export function unsnoozeTask(task: WakeFields): Promise<TaskChange> {
  return write(getClientForTask(task.id), 'unsnooze', task, { snoozedUntil: null })
}

/**
 * Unblocks the task on its own hub and brings it back, as the hub does when its block
 * clears (`blocker-wake.ts`): its links still blocking dropped, the flag, note and time
 * to lift cleared, unread and not acknowledged — a change SuperSlay's history can undo,
 * links with it. Rejects when a write fails.
 */
export async function unblockTask(task: WakeFields): Promise<TaskChange> {
  const client = getClientForTask(task.id)
  // A hub without links that clear (older): none to drop, only the fields.
  const waits = await client.task.getBlockerWaits.query({ taskId: task.id }).catch(() => [])
  const before = blockerWaitsUnmet(waits).map((w) => ({ taskId: w.blockerTaskId, state: w.state }))
  if (before.length > 0) await writeBlockerLinks(client, task.id, [])
  const change = await write(client, 'unblock', task, {
    isBlocked: false,
    blockedComment: null,
    blockedUntil: null,
    acknowledged: false,
    needsAttention: true
  })
  return { ...change, extra: blockerLinksExtra(client, task.id, before, []) }
}
