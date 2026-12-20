import { useEffect, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { electronBootstrap } from '@slayzone/transport/client'
import {
  appBadgeProjectKey,
  computeAppBadge,
  parseAppBadgeSettings,
  type AppBadgeTask
} from '@slayzone/settings'
import {
  boardNeedsYouContext,
  mainAgentSessionId,
  isTaskSnoozed,
  statusStage,
  taskAgentGroup,
  taskNeedsYouScope,
  type Task
} from '@slayzone/task-contracts'
import { useNeedsYouRules } from '@slayzone/task/client'
import { useBlockedTaskIds, useTerminalStateStore } from '@slayzone/terminal'
import { useShallow } from 'zustand/react/shallow'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import type { IdleTask } from '@slayzone/agent-panels'
import { useTRPC } from '../trpc'

const IS_WINDOWS = typeof navigator !== 'undefined' && /Windows/.test(navigator.userAgent)
// Badge fill — a notification red, deliberately not a theme token: it sits on the
// OS taskbar icon, outside the app's themed surfaces.
const OVERLAY_FILL = '#e5484d'

/** Windows overlay icons are images: draw the badge text on a red disc. */
function drawOverlay(text: string): string | null {
  const size = 32
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = OVERLAY_FILL
  ctx.beginPath()
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
  ctx.fill()
  if (text !== '•') {
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const fontSize = text.length <= 1 ? 22 : text.length === 2 ? 18 : 12
    ctx.font = `bold ${fontSize}px system-ui, sans-serif`
    ctx.fillText(text, size / 2, size / 2 + 1, size - 4)
  }
  return canvas.toDataURL('image/png')
}

/**
 * Drives the app icon badge (dock / taskbar) from the "App icon badge" settings:
 * tasks that need you (the Needs-you agent group by the Needs you rules — `agentGroup`,
 * the sidebar's rule)
 * and idle agents (the bell's list, after dismissals). Archived and done/canceled
 * tasks never count: their stopped agents would otherwise pile up in the badge.
 * Main window only — App.tsx is its sole caller.
 */
export function useAppBadge({
  tasks,
  idleTasks,
  hubIdByProject,
  defaultHubId,
  columnsByProjectId,
  taskTags,
  openTaskIds
}: {
  tasks: Task[]
  idleTasks: IdleTask[]
  hubIdByProject: Map<string, string>
  defaultHubId: string
  columnsByProjectId: Map<string, ColumnConfig[] | null>
  /** Each task's tag ids (a Needs you rule on tags reads them). */
  taskTags: ReadonlyMap<string, string[]>
  /** Task ids open as tabs — for the "Only tasks open in tabs" setting. */
  openTaskIds: string[]
}): void {
  const trpc = useTRPC()
  const all = useQuery(trpc.settings.getAll.queryOptions()).data
  const blockedTaskIds = useBlockedTaskIds()
  const needsYouCtx = boardNeedsYouContext(
    useNeedsYouRules(),
    (projectId) => columnsByProjectId.get(projectId),
    (taskId) => taskTags.get(taskId) ?? []
  )
  // Selected from the store (not the whole state map): App re-renders only when the
  // set of tasks that need you changes.
  const needsYouIds = useTerminalStateStore(
    useShallow((s) =>
      tasks
        .filter(
          (task) =>
            !task.archived_at &&
            taskAgentGroup(
              task,
              s.byId[mainAgentSessionId(task)],
              blockedTaskIds.has(task.id),
              statusStage(task.status, columnsByProjectId.get(task.project_id)),
              taskNeedsYouScope(task, needsYouCtx)
            ) === 'needs-you'
        )
        .map((task) => task.id)
    )
  )

  const badge = useMemo(() => {
    const settings = parseAppBadgeSettings(all ?? {})
    if (settings.sources.length === 0) return { text: '', count: 0 }
    const toBadgeTask = (task: Task): AppBadgeTask => ({
      taskId: task.id,
      projectKey: appBadgeProjectKey(
        hubIdByProject.get(task.project_id) ?? defaultHubId,
        task.project_id
      )
    })
    const needsYou = new Set(needsYouIds)
    return computeAppBadge(
      settings,
      {
        'needs-you': tasks.filter((t) => needsYou.has(t.id)).map(toBadgeTask),
        // Snoozed tasks never count (snooze.ts): they are just snoozed until they wake.
        idle: idleTasks.filter((t) => !isTaskSnoozed(t.task)).map((t) => toBadgeTask(t.task))
      },
      new Set(openTaskIds)
    )
  }, [all, tasks, idleTasks, hubIdByProject, defaultHubId, openTaskIds, needsYouIds])

  const { text, count } = badge
  useEffect(() => {
    const overlayPng = IS_WINDOWS && text ? drawOverlay(text) : null
    void electronBootstrap.setAppBadge({ text, count, overlayPng })
  }, [text, count])
}
