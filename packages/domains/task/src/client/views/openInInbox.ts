import { useStableCallback } from '@slayzone/ui'
import { useViewContext } from './ViewContext'

/**
 * Show one open question in an Inbox, from another panel of a view (the Tasks panel's
 * Asks, a Map dot with questions): the view's `showInbox` — this view's own Inbox when
 * it shows one, else a view that has one (Needs me first), else an Inbox beside the
 * asking panel.
 */
export function useOpenInInbox(panelId: string): (askId: string) => void {
  const { showInbox } = useViewContext()
  return useStableCallback((askId: string) => showInbox(askId, panelId))
}
