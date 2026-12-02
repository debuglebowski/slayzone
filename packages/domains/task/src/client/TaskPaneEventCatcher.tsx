import { useSubscription } from '@slayzone/transport/client'
import { useTRPC } from './trpc'
import { useAppearance, useStableCallback } from '@slayzone/ui'
import {
  holdTaskPaneEvent,
  isTaskPaneLive,
  opensArtifactPanel,
  type TaskPaneEvent
} from './taskPaneEvents'
import { useHubHasTaskLayout } from './layout/useHubHasTaskLayout'

export interface TaskPaneEventCatcherProps {
  /** Is `taskId` an open tab of this window? Events for other tasks are not ours. */
  isOpenTask: (taskId: string) => boolean
  /** Mount the tab's page now (it has an event waiting). */
  onWake: (taskId: string) => void
}

/**
 * Listens, for one hub, on behalf of open tabs whose detail page is not mounted
 * yet (see taskPaneEvents.ts). Render one per hub, inside that hub's HubScope.
 * Renders nothing.
 */
export function TaskPaneEventCatcher({ isOpenTask, onWake }: TaskPaneEventCatcherProps): null {
  const trpc = useTRPC()
  // An older hub has no task.onLayoutChanged (`task-layout`): don't subscribe there.
  const hubHasTaskLayout = useHubHasTaskLayout()
  const { chatOpenArtifactPanel } = useAppearance()

  const catchEvent = useStableCallback((event: TaskPaneEvent | null, taskId: string): void => {
    if (isTaskPaneLive(taskId) || !isOpenTask(taskId)) return
    if (event) holdTaskPaneEvent(event)
    onWake(taskId)
  })

  useSubscription(
    trpc.menu.onBrowserEnsurePanelOpen.subscriptionOptions(undefined, {
      onData: (payload) =>
        catchEvent({ kind: 'browser-ensure-panel-open', payload }, payload.taskId)
    })
  )
  useSubscription(
    trpc.menu.onBrowserCreateTab.subscriptionOptions(undefined, {
      onData: (payload) => catchEvent({ kind: 'browser-create-tab', payload }, payload.taskId)
    })
  )
  useSubscription(
    trpc.menu.onOpenArtifact.subscriptionOptions(undefined, {
      // One that won't open the panel needn't wake the tab.
      onData: (payload) => {
        if (opensArtifactPanel(payload, chatOpenArtifactPanel))
          catchEvent({ kind: 'open-artifact', payload }, payload.taskId)
      }
    })
  )
  useSubscription(
    trpc.task.onLayoutChanged.subscriptionOptions(undefined, {
      enabled: hubHasTaskLayout,
      onData: (payload) => catchEvent({ kind: 'layout-changed', payload }, payload.taskId)
    })
  )
  useSubscription(
    trpc.pty.onRespawnSuggested.subscriptionOptions(undefined, {
      onData: (payload) =>
        catchEvent(
          { kind: 'respawn-suggested', payload: { taskId: payload.taskId } },
          payload.taskId
        )
    })
  )
  // Ensure-alive (`slay pty start`, `slay tasks open --start`) is re-broadcast
  // until a page acks it, so waking the tab is enough — no need to hold it.
  useSubscription(
    trpc.pty.onEnsureAlive.subscriptionOptions(undefined, {
      onData: (payload) => catchEvent(null, payload.taskId)
    })
  )
  return null
}
