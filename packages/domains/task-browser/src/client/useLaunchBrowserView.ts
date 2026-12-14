import { useMemo } from 'react'
import { callBrowserHost } from './browser-host'
import { useBrowserViewBounds } from './useBrowserViewBounds'
import { useBrowserViewEvents } from './useBrowserViewEvents'
import { useBrowserViewLifecycle } from './useBrowserViewLifecycle'

/** Primary-window browser controls. The launch host exposes navigation and layout only. */
export function useLaunchBrowserView(tabId: string, url: string, visible: boolean) {
  const { viewId } = useBrowserViewLifecycle({ scope: 'launch', taskId: '', tabId, url })
  const { placeholderRef } = useBrowserViewBounds(viewId, { scope: 'launch', visible })
  const state = useBrowserViewEvents(viewId, 'launch')
  const actions = useMemo(
    () => ({
      navigate: (target: string) => {
        if (viewId) callBrowserHost('launch.navigate', viewId, target)
      },
      goBack: () => {
        if (viewId) callBrowserHost('launch.goBack', viewId)
      },
      goForward: () => {
        if (viewId) callBrowserHost('launch.goForward', viewId)
      },
      reload: () => {
        if (viewId) callBrowserHost('launch.reload', viewId)
      }
    }),
    [viewId]
  )

  return { viewId, state, actions, placeholderRef }
}
