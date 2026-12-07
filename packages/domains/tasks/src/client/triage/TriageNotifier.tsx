/**
 * Triage notifications: a desktop notification when a task lands in triage, for a view
 * whose Notify me is "Triage" and whose projects take it (`triage-notices.ts`).
 *
 * - Watches the app's board (every hub's tasks), not a query of its own. Quiet until
 *   every hub's board is in (`loaded`): the first full look is history.
 * - A task on screen in a focused window (its view shown) stays quiet.
 * - A click raises the window (`onRaise`) and opens the Triage view at that task.
 *
 * The composing app mounts it once, beside `ViewNotifier` and `ReviewNotifier`.
 *
 * @module tasks/client/triage/TriageNotifier
 */
import { useEffect, useRef } from 'react'
import type { Project } from '@slayzone/projects-contracts'
import { useTabStore } from '@slayzone/tabs-state'
import { showDesktopNotification } from '@slayzone/task/client'
import { triageTasks, type Task } from '@slayzone/task-contracts'
import { useStableCallback } from '@slayzone/ui'
import { openTriageView } from './open-view'
import { triageNoticeStep, triageNoticeText, triageNoticeViews } from './triage-notices'

export function TriageNotifier({
  tasks,
  projects,
  loaded,
  onRaise
}: {
  tasks: readonly Task[]
  projects: readonly Project[]
  /** Every hub's board is in. */
  loaded: boolean
  onRaise: () => void
}): null {
  const views = useTabStore((s) => s.views)
  const viewsEnabled = useTabStore((s) => s.viewsEnabled)
  const enabled = viewsEnabled && triageNoticeViews(views).length > 0
  // The tasks in triage at the last look; null: none yet (the next look is history).
  const before = useRef<Set<string> | null>(null)

  const check = useStableCallback(() => {
    if (!enabled) {
      before.current = null
      return
    }
    if (!loaded) return
    const columns = new Map(projects.map((p) => [p.id, p.columns_config]))
    const inTriage = triageTasks(tasks, columns, new Date())
    const { fresh, next } = triageNoticeStep(before.current, inTriage, views)
    before.current = next
    if (fresh.length === 0) return
    const tabs = useTabStore.getState()
    const tab = tabs.tabs[tabs.activeTabIndex]
    const shownView =
      typeof document !== 'undefined' && document.hasFocus() && tab?.type === 'home'
        ? tabs.activeViewId
        : null
    const nameOf = new Map(projects.map((p) => [p.id, p.name]))
    for (const { task, view } of fresh) {
      if (view.id === shownView) continue
      showDesktopNotification(
        {
          ...triageNoticeText(task, nameOf.get(task.project_id) ?? null),
          tag: `triage:${task.id}`
        },
        () => {
          onRaise()
          openTriageView(task.id)
        }
      )
    }
  })
  // After every render: a render is a new board (or new views).
  useEffect(() => check())
  return null
}
