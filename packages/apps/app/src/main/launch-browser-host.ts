import { BrowserWindow, type WebContents } from 'electron'
import {
  isPrivateBrowserUrl,
  type OnePasswordAction,
  type OnePasswordAnchor,
  type OnePasswordStatus
} from '@slayzone/task-browser/shared'
import type { BrowserHostImpl } from './browser-host-ipc'
import type { BrowserViewManager } from './browser-view-manager'

type LaunchHost = Pick<
  BrowserHostImpl,
  Extract<keyof BrowserHostImpl, `launch.${string}` | `onePassword.${string}`>
>

/** Keep private sign-in views and their controls scoped to the window hosting the panel. */
export function createLaunchBrowserHost({
  views,
  taskViews,
  onePassword
}: {
  views: BrowserViewManager
  taskViews: BrowserViewManager
  onePassword?: {
    status(): OnePasswordStatus
    run(
      action: OnePasswordAction,
      window: Electron.BrowserWindow | null,
      tab: Electron.WebContents | null,
      anchor: OnePasswordAnchor
    ): Promise<OnePasswordStatus>
  }
}): LaunchHost {
  const watched = new WeakSet<WebContents>()
  const owns = (sender: WebContents, viewId: string): boolean =>
    views.getViewOwner(viewId) === sender
  const withOwnedView =
    <Args extends unknown[]>(run: (viewId: string, ...args: Args) => void) =>
    (sender: WebContents, viewId: string, ...args: Args): void => {
      if (owns(sender, viewId)) run(viewId, ...args)
    }

  return {
    'onePassword.available': () => Boolean(onePassword),
    'onePassword.signInUrl': (sender, viewId) => {
      if (!onePassword || typeof viewId !== 'string') return null
      const url = taskViews.getTaskTabUrl(viewId, sender)
      if (!url || !isPrivateBrowserUrl(url)) return null
      const target = new URL(url)
      return target.protocol === 'https:' && !target.username && !target.password ? url : null
    },
    'launch.create': (sender, tabId, url) => {
      if (
        !onePassword ||
        typeof tabId !== 'string' ||
        typeof url !== 'string' ||
        !isPrivateBrowserUrl(url)
      ) {
        return null
      }
      const window = BrowserWindow.fromWebContents(sender)
      if (!window || window.isDestroyed()) return null
      if (!watched.has(sender)) {
        watched.add(sender)
        const closeViews = () => views.destroyViewsForWindow(window)
        sender.on('did-start-navigation', (event) => {
          if (event.isMainFrame && !event.isSameDocument) closeViews()
        })
        sender.on('render-process-gone', closeViews)
        sender.once('destroyed', closeViews)
      }
      return views.createView(
        { taskId: '', tabId, url, bounds: { x: 0, y: 0, width: 1, height: 1 } },
        window
      )
    },
    'launch.destroy': withOwnedView((id) => views.destroyView(id)),
    'launch.setBounds': withOwnedView((id, bounds) => views.setBounds(id, bounds)),
    'launch.setVisible': withOwnedView((id, visible) => views.setVisible(id, visible)),
    'launch.focus': withOwnedView((id) => views.focus(id)),
    'launch.navigate': withOwnedView((id, url) => {
      if (typeof url === 'string' && isPrivateBrowserUrl(url)) views.navigate(id, url)
    }),
    'launch.goBack': withOwnedView((id) => views.goBack(id)),
    'launch.goForward': withOwnedView((id) => views.goForward(id)),
    'launch.reload': withOwnedView((id) => views.reload(id)),
    'launch.stateSnapshots': (sender) =>
      views.getAllStateSnapshots().filter(({ viewId }) => owns(sender, viewId)),
    'launch.onePasswordStatus': () => onePassword?.status() ?? null,
    'launch.onePassword': (sender, action, viewId, anchor) => {
      if (!onePassword) return null
      if (action !== 'install' && action !== 'open' && action !== 'manage') {
        throw new Error('Unknown 1Password action.')
      }
      if (
        (viewId !== null && (typeof viewId !== 'string' || !owns(sender, viewId))) ||
        !Number.isFinite(anchor?.x) ||
        !Number.isFinite(anchor?.y)
      ) {
        throw new Error('Invalid 1Password toolbar request.')
      }
      const target = viewId === null ? null : views.getVisibleExtensionTab(viewId)
      if (action === 'open' && !target) {
        throw new Error('Open a private browser tab to use 1Password.')
      }
      const zoom = sender.getZoomFactor()
      return onePassword.run(action, BrowserWindow.fromWebContents(sender), target?.tab ?? null, {
        x: anchor.x * zoom,
        y: anchor.y * zoom
      })
    }
  }
}
