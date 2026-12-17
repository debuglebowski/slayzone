import { observable } from '@trpc/server/observable'
import { router, publicProcedure } from '@slayzone/trpc-server'
import type {
  BoardPart,
  TaskChangeKind,
  TasksChange,
  TasksChangedEvent
} from '@slayzone/task-contracts'
import { currentSecurityContext } from '@slayzone/platform/security-log'
import { getBoardJournal, getNotifyEvents, type SettingsChange } from './notify-events'
import { createNotifyCoalescer } from './notify-coalescer'

/**
 * Cross-domain refresh signals. Mirrors (and in slice 5 replaces) the
 * `tasks:changed` / `settings:changed` `webContents.send` broadcasts driven by
 * `notifyRenderer()`. The CLI → `POST /api/notify` → `notifyRenderer()` →
 * `notifyEvents.emit(...)` chain fans out to every WS subscriber (all windows,
 * no windowId filter). Both are refresh signals: `onTasksChanged` names the
 * changed task ids when every writer in the (coalesced) burst knew them
 * (`TasksChangedEvent`), `onSettingsChanged` names the written setting keys the
 * same way (`settings.set` emits its key; a generic ping names none). Bursts are merged
 * per subscriber (`createNotifyCoalescer`) so a storm of writes costs each
 * renderer one refetch per window, not one per write.
 */
/**
 * `onTasksChanged`'s input. `boardParts`: this subscriber reads `TasksChangedEvent.parts`
 * (a tag/project/group list changed, reload just it). Without it (a client older than
 * the field) an event that names a part arrives as unknown scope (`taskIds: null`), the
 * full reload that client already does for it.
 */
export interface TasksChangedInput {
  boardParts?: true
  /**
   * This subscriber tracks the hub's board revision (`TasksChangedEvent.revision`), to
   * catch up after a dropped socket with only what changed since
   * (`task.loadBoardChanges`). An older hub ignores it and sends none.
   */
  revisions?: true
  /**
   * This subscriber reads `TasksChangedEvent.kinds` (what of the named tasks changed),
   * to refetch only the queries that show it. An older hub ignores it and sends none.
   */
  changeKinds?: true
}

function parseTasksChangedInput(raw: unknown): TasksChangedInput | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object') throw new Error('notify.onTasksChanged: input must be an object')
  const { boardParts, revisions, changeKinds } = raw as {
    boardParts?: unknown
    revisions?: unknown
    changeKinds?: unknown
  }
  return {
    ...(boardParts === true ? { boardParts: true as const } : {}),
    ...(revisions === true ? { revisions: true as const } : {}),
    ...(changeKinds === true ? { changeKinds: true as const } : {})
  }
}

export const notifyRouter = router({
  onTasksChanged: publicProcedure.input(parseTasksChangedInput).subscription(({ input }) =>
    observable<TasksChangedEvent>((emit) => {
      const readsParts = input?.boardParts === true
      const readsKinds = input?.changeKinds === true
      const journal = input?.revisions === true ? getBoardJournal() : null
      // Per coalescer bucket (acting user): the revision of the oldest change waiting in
      // it. A delivery names the revision every change up to which this subscriber has
      // been sent: the latest, or just before a change still waiting in another bucket.
      const waiting = new Map<string, number>()
      const revisionAfter = (bucket: string): { revision?: number } => {
        if (!journal) return {}
        waiting.delete(bucket)
        let oldest = Number.POSITIVE_INFINITY
        for (const rev of waiting.values()) oldest = Math.min(oldest, rev)
        return { revision: Number.isFinite(oldest) ? oldest - 1 : journal.revision }
      }
      const coalescer = createNotifyCoalescer<TasksChange>(
        (taskIds, parts, bucket, kinds) => {
          const rev = revisionAfter(bucket)
          // Kinds only for named rows (an unknown scope refreshes everything anyway).
          const named =
            readsKinds && kinds && taskIds && taskIds.length > 0
              ? { kinds: kinds as TaskChangeKind[] }
              : {}
          if (parts.length === 0) emit.next({ taskIds, ...named, ...rev })
          else if (readsParts) emit.next({ taskIds, parts: parts as BoardPart[], ...named, ...rev })
          else emit.next({ taskIds: null, ...rev })
        },
        (change) => change?.taskIds,
        undefined,
        (change) => change?.parts,
        (change) => change?.kinds
      )
      const handler = (change?: TasksChange): void => {
        // The journal heard this change first (`setNotifyEvents`): its revision is it.
        if (journal) {
          const bucket = currentSecurityContext()?.actor ?? ''
          if (!waiting.has(bucket)) waiting.set(bucket, journal.revision)
        }
        coalescer.push(change)
      }
      const ev = getNotifyEvents()
      ev.on('tasks-changed', handler)
      return () => {
        ev.off('tasks-changed', handler)
        coalescer.dispose()
      }
    })
  ),
  // `keys`: the setting keys written (merged across a burst), or null = any.
  onSettingsChanged: publicProcedure.subscription(() =>
    observable<{ keys: string[] | null }>((emit) => {
      const coalescer = createNotifyCoalescer<SettingsChange>(
        (keys) => emit.next({ keys }),
        (change) => change?.keys
      )
      const handler = (change?: SettingsChange): void => coalescer.push(change)
      const ev = getNotifyEvents()
      ev.on('settings-changed', handler)
      return () => {
        ev.off('settings-changed', handler)
        coalescer.dispose()
      }
    })
  ),
  // Supervised embedded server exhausted its restart backoff (slice 7) —
  // carries a payload (unlike the refresh signals above) so the renderer's
  // persistent toast can say how many attempts were made and why.
  onEmbeddedServerFailed: publicProcedure.subscription(() =>
    observable<{ attempts: number; message: string }>((emit) => {
      const handler = (payload: { attempts: number; message: string }): void => emit.next(payload)
      const ev = getNotifyEvents()
      ev.on('embedded-server-failed', handler)
      return () => ev.off('embedded-server-failed', handler)
    })
  )
})

export type NotifyRouter = typeof notifyRouter
/** Where `@slayzone/api` mounts it: `notify`. */
export type NotifyMounts = { notify: NotifyRouter }
