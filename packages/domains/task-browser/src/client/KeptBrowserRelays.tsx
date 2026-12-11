import { useEffect, useSyncExternalStore } from 'react'
import { HubScope } from '@slayzone/transport/client'
import { browserViewKeeper, type KeptTask } from './browser-view-keeper'
import { getBrowserHost } from './browser-host'
import { useBrowserRelayHost } from './useBrowserRelayHost'

/**
 * `slay tasks browser` for tabs no panel shows: the ones the browser-view keeper holds
 * parked (`browser-view-keeper.ts`). One relay host per such task, on its hub, the
 * way a mounted browser panel serves its own tabs — so a task's agent keeps driving
 * its browser (navigate, read, click, screenshot) while SuperSlay shows another task,
 * or after SuperSlay closed. Once a panel shows the task again, its own relay takes
 * over and this one goes. Mount once per window; renders nothing.
 */
export function KeptBrowserRelays(): React.JSX.Element | null {
  const tasks = useSyncExternalStore(browserViewKeeper.subscribe, browserViewKeeper.keptTasks)
  if (!getBrowserHost()) return null
  return (
    <>
      {tasks.map((task) =>
        task.hubId ? (
          <HubScope key={task.taskId} hubId={task.hubId}>
            <KeptTaskRelay task={task} />
          </HubScope>
        ) : null
      )}
    </>
  )
}

const touch = (taskId: string) => (): void => browserViewKeeper.touch(taskId)

function KeptTaskRelay({ task }: { task: KeptTask }): null {
  const { taskId, tabs, activeTabId } = task
  const relay = useBrowserRelayHost(taskId, true, touch(taskId))
  // Every parked tab is live for the hub (`--tab` reaches each); without `--tab`, the
  // task's active one.
  const tabsKey = tabs.map((t) => `${t.tabId}:${t.isolated ? 1 : 0}`).join('|')
  useEffect(() => {
    const live = tabsKey ? tabsKey.split('|').map((s) => s.split(':')) : []
    for (const [tabId, isolated] of live) relay.tabLive(tabId, isolated === '1')
    return () => {
      for (const [tabId] of live) relay.tabGone(tabId)
    }
  }, [relay, tabsKey])
  useEffect(() => relay.setActiveTab(activeTabId), [relay, activeTabId])
  return null
}
