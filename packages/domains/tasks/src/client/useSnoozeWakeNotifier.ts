import { useEffect, useRef } from 'react'
import type { Task } from '@slayzone/task-contracts'
import {
  snoozeWakeBody,
  snoozeWakeNotices,
  unblockNotices,
  type SeenSnooze
} from './snooze-wake-notice'

/**
 * Display only: a desktop notification for each task the hub woke from its snooze
 * (`snoozeWakeNotices`), saying why for a wait on other tasks, and for each task the
 * hub unblocked because its blockers got there (`unblockNotices`). Waking and
 * unblocking themselves — clearing the snooze or link, making the task unread and
 * unacknowledged — are the hub's (`snooze-wake.ts`, `blocker-wake.ts` in @slayzone/task),
 * whether or not any window is open; this window only says so. One tag per task, so several windows show
 * one notification.
 */
export function useSnoozeWakeNotifier(tasks: Task[]): void {
  const seen = useRef<ReadonlyMap<string, SeenSnooze>>(new Map())
  const seenUnblocks = useRef<ReadonlyMap<string, number | null> | null>(null)
  useEffect(() => {
    const { woken, seen: next } = snoozeWakeNotices(seen.current, tasks, Date.now())
    seen.current = next
    const { unblocked, seen: nextUnblocks } = unblockNotices(seenUnblocks.current, tasks)
    seenUnblocks.current = nextUnblocks
    if (typeof Notification === 'undefined') return
    const titleOf = (id: string): string | undefined => tasks.find((t) => t.id === id)?.title
    for (const { task, wokeBy } of woken) {
      try {
        new Notification('Task unsnoozed', {
          body: snoozeWakeBody(task, wokeBy, titleOf),
          tag: `snooze-wake:${task.id}`
        })
      } catch {
        /* notifications may be blocked */
      }
    }
    for (const { task, unblockedBy } of unblocked) {
      try {
        new Notification('Task unblocked', {
          body: snoozeWakeBody(task, unblockedBy, titleOf),
          tag: `unblocked:${task.id}`
        })
      } catch {
        /* notifications may be blocked */
      }
    }
  }, [tasks])
}
