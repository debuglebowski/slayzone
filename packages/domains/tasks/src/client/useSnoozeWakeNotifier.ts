import { useEffect, useRef } from 'react'
import type { Task } from '@slayzone/task-contracts'
import { snoozeWakeNotices } from './snooze-wake-notice'

/**
 * Display only: a desktop notification for each task the hub woke from its snooze
 * (`snoozeWakeNotices`). Waking itself — clearing the snooze, making the task unread and
 * unacknowledged — is the hub's (`snooze-wake.ts` in @slayzone/task), whether or not any
 * window is open; this window only says so. One tag per task, so several windows show
 * one notification.
 */
export function useSnoozeWakeNotifier(tasks: Task[]): void {
  const seen = useRef<ReadonlyMap<string, string>>(new Map())
  useEffect(() => {
    const { woken, seen: next } = snoozeWakeNotices(seen.current, tasks, Date.now())
    seen.current = next
    if (typeof Notification === 'undefined') return
    for (const task of woken) {
      try {
        new Notification('Task unsnoozed', {
          body: task.title,
          tag: `snooze-wake:${task.id}`
        })
      } catch {
        /* notifications may be blocked */
      }
    }
  }, [tasks])
}
