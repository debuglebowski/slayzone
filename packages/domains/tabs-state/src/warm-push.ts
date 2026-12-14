/**
 * The window's warm-pool report to each hub: its open-task-tab counts per project and
 * the project it is focused on (`pty.warmSetProjectTabCounts`). The hub keeps a
 * pre-booted agent for the projects with open tabs, as many as each computer's warm
 * pool allows, most recently focused first (terminal `warm-process-manager`).
 *
 * A hub is pushed only what changed for it. The report is a full snapshot, so one
 * a hub already has is never resent: a push on every task-list refetch cost a remote
 * hub ~2,100 refused warm spawns a day (2026-12-14). What makes a hub forget a
 * snapshot is covered instead: a failed push is resent on the next one, and a hub
 * whose socket reconnects (it may have restarted, or cleared the window after its
 * grace) is pushed again (`onReconnect`).
 *
 * @module tabs-state/warm-push
 */
import { hubAllows } from '@slayzone/transport/client'
import type { ActiveView, Tab, TaskLookup } from './useTabStore'
import type { TabsStateTrpcClient } from './trpc'

const WARM_PATH = 'pty.warmSetProjectTabCounts'

/**
 * This window's open-task-tab counts per project, grouped by the hub that owns
 * each project — or `null` when they cannot be computed yet.
 *
 * Multi-hub: a project's warm shell must be pre-spawned on the hub that OWNS it,
 * so counts are grouped by owning hub and each hub is pushed its own slice. The
 * project→hub map rides `_taskLookup.projects[].hubId` (App fills it); absent →
 * default hub, so single-hub pushes exactly one snapshot = byte-identical.
 *
 * `null` while restored task tabs exist but the task lookup has not loaded yet
 * (renderer boot or reload): counts computed then are all zero, and the hub would
 * tear down every warm agent only to boot them all again a moment later, when
 * the lookup lands and re-fires the push.
 */
export function computeWarmTabCounts(
  tabs: Tab[],
  lookup: TaskLookup
): Map<string | undefined, Record<string, number>> | null {
  if (lookup.tasks.length === 0 && tabs.some((tab) => tab.type === 'task')) return null
  const hubOfProject = new Map(lookup.projects.map((p) => [p.id, p.hubId]))
  const countsByHub = new Map<string | undefined, Record<string, number>>()
  for (const tab of tabs) {
    if (tab.type !== 'task') continue
    const projectId = lookup.tasks.find((t) => t.id === tab.taskId)?.project_id
    if (!projectId) continue
    const hubId = hubOfProject.get(projectId)
    const counts = countsByHub.get(hubId) ?? {}
    counts[projectId] = (counts[projectId] ?? 0) + 1
    countsByHub.set(hubId, counts)
  }
  return countsByHub
}

/** The project of the window's active task tab, with its owning hub; null when the
 *  window shows no task (Home, a full page) or the task is not in the lookup yet. */
export interface WarmFocus {
  hubId: string | undefined
  projectId: string
}

export function computeWarmFocus(
  tabs: Tab[],
  activeTabIndex: number,
  activeView: ActiveView,
  lookup: TaskLookup
): WarmFocus | null {
  if (activeView !== 'tabs') return null
  const tab = tabs[activeTabIndex]
  if (tab?.type !== 'task') return null
  const projectId = lookup.tasks.find((t) => t.id === tab.taskId)?.project_id
  if (!projectId) return null
  return { hubId: lookup.projects.find((p) => p.id === projectId)?.hubId, projectId }
}

/** The part of a hub socket this follows: its state stream (`pending` = open). */
interface WarmSocket {
  connectionState: {
    subscribe(observer: { next: (state: { state: string }) => void }): unknown
  }
}

export interface WarmPusher {
  /** Push each hub what changed for it (see the module doc). */
  push(
    countsByHub: Map<string | undefined, Record<string, number>>,
    focus: WarmFocus | null
  ): Promise<void>
}

export function createWarmPusher(opts: {
  /** The default hub's client. */
  defaultClient: () => TabsStateTrpcClient
  hubClientOf: (hubId: string) => TabsStateTrpcClient | null
  /** The socket behind a client, to hear it reconnect; null = not followed. */
  socketOf: (client: TabsStateTrpcClient) => WarmSocket | null
  /** A hub reconnected and should be pushed again: push the current snapshot. */
  onReconnect: () => void
}): WarmPusher {
  /** What each hub last accepted (a key of counts + focus). */
  const sent = new Map<TabsStateTrpcClient, string>()
  /** The focus each hub last heard: a window not showing a task keeps it. */
  const lastFocus = new Map<TabsStateTrpcClient, string>()
  const followed = new WeakSet<object>()

  function follow(client: TabsStateTrpcClient): void {
    const socket = opts.socketOf(client)
    if (!socket || followed.has(socket)) return
    followed.add(socket)
    let dropped = false
    socket.connectionState.subscribe({
      next: ({ state }) => {
        if (state !== 'pending') {
          dropped = true
          return
        }
        if (!dropped) return
        dropped = false
        sent.delete(client)
        opts.onReconnect()
      }
    })
  }

  async function pushOne(
    client: TabsStateTrpcClient,
    counts: Record<string, number>,
    focus: string | null
  ): Promise<void> {
    const focusedProjectId = focus ?? lastFocus.get(client) ?? null
    const key = JSON.stringify([
      Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      focusedProjectId
    ])
    if (sent.get(client) === key) return
    if (!(await hubAllows(client, WARM_PATH))) return
    follow(client)
    // Recorded before the reply, so the same snapshot pushed meanwhile is not doubled.
    sent.set(client, key)
    if (focusedProjectId) lastFocus.set(client, focusedProjectId)
    await client.pty.warmSetProjectTabCounts
      .mutate({ counts, ...(focusedProjectId ? { focusedProjectId } : {}) })
      .catch(() => {
        // A hub that is down missed this snapshot: send it again next time.
        if (sent.get(client) === key) sent.delete(client)
      })
  }

  return {
    async push(countsByHub, focus) {
      const defaultClient = opts.defaultClient()
      const clientOf = (hubId: string | undefined) =>
        (hubId && opts.hubClientOf(hubId)) || defaultClient
      const snapshots = new Map<TabsStateTrpcClient, Record<string, number>>()
      for (const [hubId, counts] of countsByHub) {
        const client = clientOf(hubId)
        snapshots.set(client, { ...snapshots.get(client), ...counts })
      }
      // No open task tabs at all → clear the default hub's counts.
      if (countsByHub.size === 0) snapshots.set(defaultClient, {})
      // A hub told about tabs before, with none now: clear it too.
      for (const client of sent.keys()) if (!snapshots.has(client)) snapshots.set(client, {})
      const focusClient = focus ? clientOf(focus.hubId) : null
      await Promise.all(
        [...snapshots].map(([client, counts]) =>
          pushOne(client, counts, client === focusClient ? focus!.projectId : null)
        )
      )
    }
  }
}
