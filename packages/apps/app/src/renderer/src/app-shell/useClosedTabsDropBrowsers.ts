import { useEffect } from 'react'
import { useTabStore } from '@slayzone/tabs-state'
import { browserViewKeeper } from '@slayzone/task-browser/client'

const openTaskIds = (s: ReturnType<typeof useTabStore.getState>): string =>
  s.tabs.flatMap((t) => (t.type === 'task' ? [t.taskId] : [])).join('\n')

/**
 * Closing a task's tab ends its browser: the web views the browser-view keeper holds
 * for it are destroyed (now if parked, else as its page unmounts), never kept live.
 */
export function useClosedTabsDropBrowsers(): void {
  useEffect(
    () =>
      useTabStore.subscribe(openTaskIds, (now, before) => {
        const open = new Set(now.split('\n'))
        for (const taskId of before.split('\n'))
          if (taskId && !open.has(taskId)) browserViewKeeper.discard(taskId)
      }),
    []
  )
}
