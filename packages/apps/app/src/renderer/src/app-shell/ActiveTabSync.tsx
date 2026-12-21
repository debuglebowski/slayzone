import { memo, useEffect, useRef } from 'react'
import { getClientForHub, useTRPCClient } from '../trpc'
import { getHubIdForTask } from '@slayzone/transport/client'
import type { Task } from '@slayzone/task-contracts'
import { takeMarkedUnread, useTabStore, type ActiveView, type Tab } from '@slayzone/tabs-state'
import { useDiagnosticsSync } from '@/hooks/useDiagnosticsSync'
import { useTabPageViews } from '@/hooks/useTabLifecycle'

interface ActiveTabSyncProps {
  tabs: Tab[]
  tasksMap: Map<string, Task>
  selectedProjectId: string
  activeView: ActiveView
  projects: { id: string; name: string }[]
  taskCount: number
  displayTaskCount: number
  /** The selected project's own path check (null while it runs) — for diagnostics. */
  selectedProjectPathMissing: boolean | null
}

/**
 * Side effects of a tab switch, isolated from App: this renders nothing and is the
 * only part of the shell subscribed to the active tab index, so a switch re-runs it
 * instead of App and every hook App calls.
 */
export const ActiveTabSync = memo(function ActiveTabSync({
  tabs,
  tasksMap,
  selectedProjectId,
  activeView,
  projects,
  taskCount,
  displayTaskCount,
  selectedProjectPathMissing
}: ActiveTabSyncProps): null {
  const trpcClient = useTRPCClient()
  const activeTabIndex = useTabStore((s) => s.activeTabIndex)
  const activeTab = tabs[activeTabIndex]
  const activeTaskId = activeTab?.type === 'task' ? activeTab.taskId : null

  useTabPageViews(tabs, activeTabIndex)
  useDiagnosticsSync({
    tabs,
    activeTabIndex,
    activeView,
    selectedProjectId,
    projects,
    taskCount,
    displayTaskCount,
    projectPathMissing: selectedProjectPathMissing
  })

  // Broadcast primary's active task ID so secondary windows in "Follow current tab" mode swap
  useEffect(() => {
    void trpcClient.app.taskWindows.setPrimaryActive.mutate({
      taskId: activeTaskId
    })
  }, [activeTaskId, trpcClient])

  // The unread dot (`needs_attention`) never stands on the task on screen. Reading
  // does not move the task out of Needs you: the Needs you rules decide that.
  //  - Opening a task (it becomes the active tab) clears it.
  //  - A rise while the task stays active (its agent finished while the user
  //    watched) clears it too — unless the user asked for it ("Mark as unread",
  //    `noteMarkedUnread`): that rise sticks.
  // lastUnreadRef: the flag as last seen during this activation (null: not seen yet,
  // so the next sight is the open). Keyed by activation so a late tasksMap update
  // (data arriving after the tab switch) still counts as the open.
  const activatedTaskRef = useRef<string | null>(null)
  const lastUnreadRef = useRef<boolean | null>(null)
  useEffect(() => {
    if (!activeTaskId) {
      activatedTaskRef.current = null
      return
    }
    if (activeTaskId !== activatedTaskRef.current) {
      activatedTaskRef.current = activeTaskId
      lastUnreadRef.current = null
    }
    const task = tasksMap.get(activeTaskId)
    if (!task) return // data not loaded yet — wait for the next tasksMap update
    const unread = !!task.needs_attention
    const before = lastUnreadRef.current
    lastUnreadRef.current = unread
    if (before === null) takeMarkedUnread(activeTaskId) // a mark made elsewhere is spent by the open
    if (!unread || before === true) return // already handled this unread
    if (before === false && takeMarkedUnread(activeTaskId)) return // the user's own mark
    // The flag lives on the hub that OWNS the task — a federated task's clear sent
    // to the default hub no-ops there and the dot never goes away.
    const client = getClientForHub(getHubIdForTask(activeTaskId), trpcClient)
    void client.task.update.mutate({ id: activeTaskId, needsAttention: false }).catch(() => {
      // A failed clear leaves the dot until the next activation, which retries.
    })
  }, [activeTaskId, tasksMap, trpcClient])

  // Auto-switch project when activating a task tab
  const activeTaskProjectId = activeTaskId ? tasksMap.get(activeTaskId)?.project_id : undefined
  useEffect(() => {
    if (activeTaskProjectId && activeTaskProjectId !== selectedProjectId)
      useTabStore.getState().setSelectedProjectId(activeTaskProjectId)
  }, [activeTaskProjectId, selectedProjectId])

  return null
})
