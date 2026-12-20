import { useEffect, useRef } from 'react'
import { useBlockedTaskIds, useTerminalStateStore } from '@slayzone/terminal'
import {
  needsYouNotifyingView,
  notifyingView,
  useTabStore,
  viewTaskFacts,
  type NotifiableReport,
  type ViewTaskSource
} from '@slayzone/tabs-state'
import { isTaskSnoozed, needsYouNoticeKind } from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { useStableCallback } from '@slayzone/ui'
import { useTRPCClient } from '../trpc'
import { showDesktopNotification } from './desktopNotification'
import { useHubReports, type HubReport } from './hubReports'
import { useNeedsYouRules } from '../needs-you/useNeedsYouRules'

/**
 * Notify me (docs/plans/spaces-and-views.md, "Views"): a desktop notification when a
 * task of a view enters Needs you (Needs you: its agent finished its turn, stopped on an
 * error, or waits for an answer or a permission, as the Needs you rules say — never a
 * report), or
 * when an agent reports anything (Everything), for a task in the view's projects and
 * task filters. One notification per event, through the first view (sidebar order) that
 * wants it; what people write themselves never notifies.
 *
 * Nothing already there notifies: each hub's reports are first read as history, then
 * only reports newer than that history do; a task already in Needs you when first seen
 * (the app starting, a hub connecting, its agent not known yet) is no entry, nor is a
 * snoozed task waking (its wake notifies already: `useSnoozeWakeNotifier`). A task on
 * screen in a focused window stays quiet: the person is looking at it.
 *
 * Same path as the app's other desktop notifications (`showDesktopNotification`: a
 * snoozed task waking, a new review request). A click raises the window and opens the
 * task.
 */

interface Seen {
  ids: Set<string>
  /** The newest report of the first read: anything not newer is history. */
  since: string
}

/** What the last check knew of a task, to tell an entry into Needs you. */
interface Was {
  needsYou: boolean
  /** Its main agent was known (a state), and it was not snoozed. */
  live: boolean
}

type Candidate = {
  key: string
  taskId: string
  title: string
  body: string
}

const NO_STATES: Record<string, TerminalState> = {}

const NOTICE_BODY = {
  asks: 'Waits for your answer',
  error: 'Stopped on an error',
  ready: 'Finished its turn'
} as const

function reportBody(r: HubReport): string {
  return r.text ?? (r.item ? `${r.item}` : r.type)
}

export function ViewNotifier({ board }: { board: ViewTaskSource | null }): null {
  const views = useTabStore((s) => s.views)
  const wantsReports = views.some((v) => v.notify === 'all')
  const wantsNeeds = views.some((v) => v.notify === 'needs')
  const reports = useHubReports({ recent: wantsReports })
  // Agent states matter only to Needs you notifications; otherwise a stable empty map.
  const states = useTerminalStateStore((s) => (wantsNeeds ? s.byId : NO_STATES))
  const blocked = useBlockedTaskIds()
  const needsYou = useNeedsYouRules()
  const trpcClient = useTRPCClient()
  const seen = useRef(new Map<string, Seen>())
  const notified = useRef(new Set<string>())
  const was = useRef<Map<string, Was> | null>(null)

  const check = useStableCallback(() => {
    const tabs = useTabStore.getState()
    const now = Date.now()
    const stateOf = (taskId: string, tabId = taskId): TerminalState | undefined =>
      states[`${taskId}:${tabId}`]
    const facts = board
      ? viewTaskFacts({ ...board, needsYou }, stateOf, (taskId) => blocked.has(taskId), now)
      : new Map<string, never>()
    const fresh: Candidate[] = []

    // Everything: each hub's new reports.
    for (const hub of reports.byHub) {
      const key = `${hub.hubId}:recent`
      const list = hub.recent
      // Not read (not wanted, or not yet): when it is again, it starts from history.
      if (!list) {
        seen.current.delete(key)
        continue
      }
      const known = seen.current.get(key)
      if (!known) {
        const since = list.reduce((max, x) => (x.createdAt > max ? x.createdAt : max), '')
        seen.current.set(key, { ids: new Set(list.map((x) => x.id)), since })
        continue
      }
      for (const r of list) {
        if (known.ids.has(r.id)) continue
        known.ids.add(r.id)
        // An old one coming back into a capped list is not news.
        if (r.createdAt < known.since) continue
        const report: NotifiableReport = {
          id: r.id,
          taskId: r.taskId,
          type: r.type,
          author: r.author,
          projectId: r.projectId
        }
        if (notifyingView(tabs.views, report, facts.get(r.taskId)))
          fresh.push({
            key: `${hub.hubId}:${r.id}`,
            taskId: r.taskId,
            title: r.taskTitle || 'A task',
            body: reportBody(r)
          })
      }
    }

    // Needs you: a known, live task of a view entering it.
    if (!wantsNeeds || !board) was.current = null
    else {
      const before = was.current
      const next = new Map<string, Was>()
      for (const row of board.tasks) {
        const f = facts.get(row.id)
        if (!f) continue
        const state = stateOf(row.id)
        next.set(row.id, {
          needsYou: f.needsYou,
          live: state !== undefined && !isTaskSnoozed(row, now)
        })
        const prev = before?.get(row.id)
        if (!f.needsYou || !prev || prev.needsYou || !prev.live) continue
        if (!needsYouNotifyingView(tabs.views, f)) continue
        const kind = needsYouNoticeKind(state, blocked.has(row.id))
        fresh.push({
          key: `needs:${row.id}:${now}`,
          taskId: row.id,
          title: row.title || 'A task',
          body: NOTICE_BODY[kind]
        })
      }
      was.current = next
    }
    if (fresh.length === 0) return

    const tab = tabs.tabs[tabs.activeTabIndex]
    const onScreen =
      typeof document !== 'undefined' && document.hasFocus() && tab?.type === 'task'
        ? tab.taskId
        : null
    for (const c of fresh) {
      if (notified.current.has(c.key)) continue
      notified.current.add(c.key)
      if (c.taskId === onScreen) continue
      const notice = { title: c.title, body: c.body, tag: c.key }
      showDesktopNotification(notice, () => {
        void trpcClient.app.window.raise.mutate().catch(() => undefined)
        useTabStore.getState().openTask(c.taskId)
      })
    }
  })
  // After every render: a render is new data (or new views, agent states); a check of
  // nothing new is a few set lookups.
  useEffect(() => check())
  return null
}
