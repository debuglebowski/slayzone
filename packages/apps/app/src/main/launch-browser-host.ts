import type { OnePasswordAction, OnePasswordStatus } from '@slayzone/task-browser/shared'
import { isBrowserLaunchUrl } from '../shared/launch-browser'
import type { BrowserHostImpl } from './browser-host-ipc'
import type { BrowserViewManager } from './browser-view-manager'

type LaunchHost = Pick<BrowserHostImpl, Extract<keyof BrowserHostImpl, `launch.${string}`>>

/** Dispatches the narrow set of commands browser-host IPC accepts from the primary renderer. */
export function createLaunchBrowserHost({
  views,
  ready,
  takeUrls,
  onePassword
}: {
  views: BrowserViewManager
  ready: () => boolean
  takeUrls: () => string[]
  onePassword?: {
    status(): OnePasswordStatus
    run(
      action: OnePasswordAction,
      window: Electron.BrowserWindow | null,
      tab: Electron.WebContents | null,
      anchorY: number
    ): Promise<OnePasswordStatus>
  }
}): LaunchHost {
  return {
    'launch.takeUrls': () => (ready() ? takeUrls() : []),
    'launch.create': (_sender, tabId, url) => {
      if (
        !ready() ||
        typeof tabId !== 'string' ||
        typeof url !== 'string' ||
        !isBrowserLaunchUrl(url)
      ) {
        return null
      }
      return views.createView({
        taskId: '',
        tabId,
        url,
        bounds: { x: 0, y: 0, width: 1, height: 1 }
      })
    },
    'launch.destroy': (_sender, id) => views.destroyView(id),
    'launch.setBounds': (_sender, id, bounds) => views.setBounds(id, bounds),
    'launch.setVisible': (_sender, id, visible) => views.setVisible(id, visible),
    'launch.focus': (_sender, id) => views.focus(id),
    'launch.navigate': (_sender, id, url) => {
      if (typeof url === 'string' && isBrowserLaunchUrl(url)) views.navigate(id, url)
    },
    'launch.goBack': (_sender, id) => views.goBack(id),
    'launch.goForward': (_sender, id) => views.goForward(id),
    'launch.reload': (_sender, id) => views.reload(id),
    'launch.stateSnapshots': () => views.getAllStateSnapshots(),
    'launch.onePasswordStatus': () => onePassword?.status() ?? null,
    'launch.onePassword': (_sender, action, viewId, anchorY) => {
      if (!onePassword) return null
      if (action !== 'install' && action !== 'open' && action !== 'manage') {
        throw new Error('Unknown 1Password action.')
      }
      if ((viewId !== null && typeof viewId !== 'string') || !Number.isFinite(anchorY)) {
        throw new Error('Invalid 1Password toolbar request.')
      }
      const target = viewId === null ? null : views.getVisibleExtensionTab(viewId)
      if (action === 'open' && viewId !== null && !target) {
        throw new Error('The browser tab has closed. Open a tab and try again.')
      }
      return onePassword.run(action, target?.window ?? null, target?.tab ?? null, anchorY)
    }
  }
}
