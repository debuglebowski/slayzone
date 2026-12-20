import { blockerWaitsUnmet, type BlockerMatch, type Task } from '@slayzone/task-contracts'
import { getClientForTask, type TaskTrpcClient } from '../trpc'
import { groupTasksByHub, setTasksBlocked, snoozeTasks } from '../taskActions'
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

/** `action`'s write of `after`, as a change: with what the hub changed along with it
 *  (a wake or an unblock asks for you again). Rejects when it fails, or the task is gone. */
async function write(
  kind: TaskChange['kind'],
  task: WakeFields,
  after: TaskChangePatch,
  action: () => Promise<Task[]>
): Promise<TaskChange> {
  const [updated] = await action()
  if (!updated) throw new Error('Task not found')
  return { kind, taskId: task.id, ...landedPatches(task, after, updated) }
}

/**
 * Ends the task's snooze now, of any kind (`snoozeOfWrite`), on its own hub: a change
 * Slay Mode's history can undo. Rejects when the write fails.
 */
export function unsnoozeTask(task: WakeFields): Promise<TaskChange> {
  return write('unsnooze', task, { snoozedUntil: null }, () => snoozeTasks([task.id], null))
}

/** Keep successful hubs undoable even if a different hub refused its batch. */
export async function snoozeQueueTasks(
  tasks: readonly Task[],
  until: string
): Promise<TaskChange[]> {
  const groups = groupTasksByHub(tasks.map((task) => task.id))
  const results = await Promise.allSettled(
    groups.map(([client, ids]) => snoozeTasks(ids, until, { client }))
  )
  const written = new Map(
    results
      .flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
      .map((t) => [t.id, t])
  )
  return tasks.flatMap<TaskChange>((task) => {
    const updated = written.get(task.id)
    if (!updated) return []
    return {
      kind: 'snooze',
      taskId: task.id,
      payload: { until: updated.snoozed_until },
      ...landedPatches(task, { snoozedUntil: updated.snoozed_until }, updated)
    }
  })
}

/**
 * Unblocks the task on its own hub and brings it back, as the hub does when its block
 * clears (`blocker-wake.ts`): its links still blocking dropped, then the Blocked action
 * (`setTasksBlocked`) clears the flag, note and time to lift, and — no link blocking any
 * more — makes it unread and not acknowledged: a change Slay Mode's history can undo,
 * links with it. Rejects when a write fails.
 */
export async function unblockTask(task: WakeFields): Promise<TaskChange> {
  const client = getClientForTask(task.id)
  // A hub without links that clear (older): none to drop, only the fields.
  const waits = await client.task.getBlockerWaits.query({ taskId: task.id }).catch(() => [])
  const before = blockerWaitsUnmet(waits).map((w) => ({ taskId: w.blockerTaskId, state: w.state }))
  if (before.length > 0) await writeBlockerLinks(client, task.id, [])
  const change = await write(
    'unblock',
    task,
    { isBlocked: false, blockedComment: null, blockedUntil: null },
    () => setTasksBlocked([task.id], { blocked: false }, { client })
  )
  return { ...change, extra: blockerLinksExtra(client, task.id, before, []) }
}
