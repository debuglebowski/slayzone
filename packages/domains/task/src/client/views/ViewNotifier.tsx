import { useEffect, useRef } from 'react'
import { useTerminalStateStore } from '@slayzone/terminal'
import {
  notifyingView,
  useTabStore,
  viewTaskFacts,
  type NotifiableReport,
  type ViewTaskSource
} from '@slayzone/tabs-state'
import { useStableCallback } from '@slayzone/ui'
import { useTRPCClient } from '../trpc'
import { useHubReports, type HubAsk, type HubReport } from './hubReports'

/**
 * Notify me (docs/plans/spaces-and-views.md, "Views"): a desktop notification when an
 * agent asks something new (New questions) or reports anything (Everything) on a task
 * in a view's project and Show. One notification per report, through the first view
 * (sidebar order) that wants it; what people write themselves never notifies.
 *
 * It does not double up with agent attention: a finished or failed turn shows as the
 * task's unread dot, the app icon's badge and a phone push — never as a desktop
 * notification — so these are the desktop's only notifications about agents. And
 * nothing already there notifies: each hub's reports are first read as history, then
 * only reports newer than that history do. A task on screen in a focused window stays
 * quiet: the person is looking at it.
 *
 * Same path as the app's other desktop notification (a snoozed task waking): the
 * renderer's `Notification`. A click raises the window and opens the task.
 */

interface Seen {
  ids: Set<string>
  /** The newest report of the first read: anything not newer is history. */
  since: string
}

type Candidate = { hubId: string; report: NotifiableReport; title: string; body: string }

function fromAsk(a: HubAsk): Candidate {
  return {
    hubId: a.hubId,
    report: { id: a.id, taskId: a.taskId, type: 'ask', author: a.author, projectId: a.projectId },
    title: a.taskTitle || 'A task',
    body: `Asks: ${a.question}`
  }
}

function fromReport(r: HubReport): Candidate {
  const text = r.text ?? (r.item ? `${r.item}` : r.type)
  return {
    hubId: r.hubId,
    report: { id: r.id, taskId: r.taskId, type: r.type, author: r.author, projectId: r.projectId },
    title: r.taskTitle || 'A task',
    body: r.type === 'ask' ? `Asks: ${text}` : text
  }
}

export function ViewNotifier({ board }: { board: ViewTaskSource | null }): null {
  const views = useTabStore((s) => s.views)
  const notifying = views.filter((v) => v.notify !== 'off')
  const reports = useHubReports({
    asks: notifying.some((v) => v.notify === 'asks' || v.taskFilters.includes('needs')),
    recent: notifying.some((v) => v.notify === 'all')
  })
  const trpcClient = useTRPCClient()
  const seen = useRef(new Map<string, Seen>())
  const notified = useRef(new Set<string>())

  const check = useStableCallback(() => {
    const fresh: Candidate[] = []
    const take = <T extends { id: string; createdAt: string }>(
      key: string,
      list: T[] | undefined,
      toCandidate: (item: T) => Candidate
    ): void => {
      // Not read (not wanted, or not yet): when it is again, it starts from history.
      if (!list) {
        seen.current.delete(key)
        return
      }
      const known = seen.current.get(key)
      if (!known) {
        const since = list.reduce((max, x) => (x.createdAt > max ? x.createdAt : max), '')
        seen.current.set(key, { ids: new Set(list.map((x) => x.id)), since })
        return
      }
      for (const item of list) {
        if (known.ids.has(item.id)) continue
        known.ids.add(item.id)
        // An old one coming back into a capped list is not news.
        if (item.createdAt >= known.since) fresh.push(toCandidate(item))
      }
    }
    for (const hub of reports.byHub) {
      take(`${hub.hubId}:asks`, hub.asks, fromAsk)
      take(`${hub.hubId}:recent`, hub.recent, fromReport)
    }
    if (fresh.length === 0) return

    const states = useTerminalStateStore.getState().byId
    const facts = board
      ? viewTaskFacts(board, (taskId) => states[`${taskId}:${taskId}`])
      : new Map<string, never>()
    const tabs = useTabStore.getState()
    const tab = tabs.tabs[tabs.activeTabIndex]
    const onScreen =
      typeof document !== 'undefined' && document.hasFocus() && tab?.type === 'task'
        ? tab.taskId
        : null
    for (const c of fresh) {
      const key = `${c.hubId}:${c.report.id}`
      if (notified.current.has(key)) continue
      notified.current.add(key)
      if (c.report.taskId === onScreen) continue
      const view = notifyingView(tabs.views, c.report, facts.get(c.report.taskId))
      if (!view) continue
      showNotification(c, () => {
        void trpcClient.app.window.raise.mutate().catch(() => undefined)
        useTabStore.getState().openTask(c.report.taskId)
      })
    }
  })
  // After every render: a render is new data (or new views); a check of nothing new is
  // a few set lookups.
  useEffect(() => check())
  return null
}

function showNotification(c: Candidate, onClick: () => void): void {
  if (typeof Notification === 'undefined') return
  try {
    const n = new Notification(c.title, { body: c.body, tag: `${c.hubId}:${c.report.id}` })
    n.onclick = () => {
      window.focus()
      onClick()
    }
  } catch {
    /* notifications may be blocked */
  }
}
