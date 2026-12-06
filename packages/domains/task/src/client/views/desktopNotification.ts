/**
 * The app's desktop notification for views' Notify me (task reports in `ViewNotifier`,
 * review requests in the review inbox's `ReviewNotifier`): the renderer's
 * `Notification`, the same path as a snoozed task waking. A click focuses the window and
 * runs `onClick` (raise the window, open what it is about).
 *
 * @module task/client/views/desktopNotification
 */

export interface DesktopNotice {
  title: string
  body: string
  /** One notification per tag: the same tag again replaces it. */
  tag: string
}

export function showDesktopNotification(notice: DesktopNotice, onClick: () => void): void {
  if (typeof Notification === 'undefined') return
  try {
    const n = new Notification(notice.title, { body: notice.body, tag: notice.tag })
    n.onclick = () => {
      window.focus()
      onClick()
    }
  } catch {
    /* notifications may be blocked */
  }
}
