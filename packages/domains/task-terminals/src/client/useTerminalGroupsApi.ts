import { useMemo } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useQueryClient } from '@tanstack/react-query'
import { primedQuery, useSubscription } from '@slayzone/transport/client'
import type { AgentId } from '@slayzone/terminal-contracts'
import type { TerminalTab } from '../shared/types'
import { beginModeSwitch } from './mode-switch'
import { useTRPC, useTRPCClient } from './trpc'

/**
 * A task's terminal groups as whole units, for panels that each show some of them
 * (docs/plans/panel-model.md step 7: several agent/terminal panels per task). A new
 * panel starts with a group of its own; closing the panel ends its groups.
 */
export interface TerminalGroupsApi {
  /** Create a new group with one terminal of `mode` (the + of a terminal tab bar). */
  createGroup: (taskId: string, mode: AgentId) => Promise<TerminalTab>
  /** The terminal tabs of these groups. */
  tabsOf: (taskId: string, groupIds: readonly string[]) => Promise<TerminalTab[]>
  /** Whether a session of these groups runs right now. */
  anyLive: (taskId: string, groupIds: readonly string[]) => Promise<boolean>
  /** Close every tab of these groups: rows deleted, sessions (pty, chat) ended. */
  closeGroups: (taskId: string, groupIds: readonly string[]) => Promise<void>
  closeTab: (taskId: string, tabId: string) => Promise<void>
  renameTab: (id: string, label: string | null) => Promise<void>
  /**
   * Restart a group's agent — its first terminal — in `mode` (an agent panel's
   * provider): its session ends, the row takes the new mode, and every window
   * showing it remounts the pane, which starts the new mode fresh. Resolves to the
   * mode it had (null: no such group, or already in `mode`).
   */
  setGroupMode: (taskId: string, groupId: string, mode: AgentId) => Promise<AgentId | null>
  updateTabMode: (id: string, mode: AgentId) => Promise<TerminalTab | null>
  setTabMode: (taskId: string, tabId: string, mode: AgentId) => Promise<AgentId | null>
}

/**
 * A task's tab list — ONE cache entry for every reader on the page (the layout's
 * rows, the terminal pane's tabs), so a page open or a change event reads it once.
 * An open's `task.openPage` answers the first read (task/client/taskPage.ts).
 */
export function taskTabsQuery(
  trpc: ReturnType<typeof useTRPC>,
  client: ReturnType<typeof useTRPCClient>,
  taskId: string
) {
  return primedQuery(
    client,
    'taskTerminals.list',
    { taskId },
    trpc.taskTerminals.list.queryOptions({ taskId }, { staleTime: 5_000 })
  )
}

/** Tabs for a task's layout and its provider menus. */
export function useTaskTerminalRows(taskId: string | null): readonly TerminalTab[] | undefined {
  const trpc = useTRPC()
  const client = useTRPCClient()
  const queryClient = useQueryClient()
  const options = taskTabsQuery(trpc, client, taskId ?? '')
  const { data } = useQuery({ ...options, enabled: taskId !== null })
  useSubscription(
    trpc.taskTerminals.onChanged.subscriptionOptions(undefined, {
      enabled: taskId !== null,
      onData: ({ taskId: changed }) => {
        // Never cancel a read already running for it (the terminal pane's, for the
        // same event): join it.
        if (changed === taskId)
          void queryClient.invalidateQueries(
            { queryKey: options.queryKey },
            { cancelRefetch: false }
          )
      }
    })
  )
  return data
}

/** Remove the layout tab when its runtime tab was closed outside the layout. */
export function useTerminalTabDeletion(
  taskId: string | null,
  onDelete: (tabId: string) => void
): void {
  const trpc = useTRPC()
  useSubscription(
    trpc.taskTerminals.onChanged.subscriptionOptions(undefined, {
      enabled: taskId !== null,
      onData: (event) => {
        if (event.taskId === taskId && event.deletedTabId) onDelete(event.deletedTabId)
      }
    })
  )
}

/**
 * A tab was opened outside the layout and asks to be shown (`slay pty create` /
 * `split`): its terminal starts only once its panel is on screen.
 */
export function useTerminalTabFocusRequest(
  taskId: string | null,
  onFocus: (tabId: string) => void
): void {
  const trpc = useTRPC()
  useSubscription(
    trpc.taskTerminals.onChanged.subscriptionOptions(undefined, {
      enabled: taskId !== null,
      onData: (event) => {
        if (event.taskId === taskId && event.focusTabId) onFocus(event.focusTabId)
      }
    })
  )
}

/** A group's agent: its first terminal by position. */
function agentTabOf(tabs: readonly TerminalTab[], groupId: string): TerminalTab | null {
  return (
    tabs.filter((t) => t.groupId === groupId).sort((a, b) => a.position - b.position)[0] ?? null
  )
}

export function useTerminalGroupsApi(): TerminalGroupsApi {
  const client = useTRPCClient()
  return useMemo(() => {
    const tabsOf = async (taskId: string, groupIds: readonly string[]): Promise<TerminalTab[]> => {
      if (groupIds.length === 0) return []
      const tabs = await client.taskTerminals.list.query({ taskId })
      return tabs.filter((t) => groupIds.includes(t.groupId))
    }
    const closeTab = async (taskId: string, tabId: string): Promise<void> => {
      const deleted = await client.taskTerminals.delete.mutate({ tabId })
      if (!deleted) return
      await client.pty.kill.mutate({ sessionId: `${taskId}:${tabId}` }).catch(() => undefined)
      await client.chat.remove.mutate({ tabId }).catch(() => undefined)
    }
    const changeMode = async (tab: TerminalTab | null, mode: AgentId): Promise<AgentId | null> => {
      if (!tab || tab.mode === mode) return null
      const sessionId = `${tab.taskId}:${tab.id}`
      if (await client.pty.exists.query({ sessionId })) {
        beginModeSwitch(sessionId)
        await client.pty.kill.mutate({ sessionId })
      }
      await client.chat.kill.mutate({ tabId: tab.id }).catch(() => undefined)
      await client.taskTerminals.update.mutate({ id: tab.id, mode })
      return tab.mode
    }
    return {
      createGroup: (taskId, mode) => client.taskTerminals.create.mutate({ taskId, mode }),
      tabsOf,
      anyLive: async (taskId, groupIds) => {
        const tabs = await tabsOf(taskId, groupIds)
        const live = await Promise.all(
          tabs.map((t) => client.pty.exists.query({ sessionId: `${taskId}:${t.id}` }))
        )
        return live.some(Boolean)
      },
      closeTab,
      renameTab: async (id, label) => {
        await client.taskTerminals.update.mutate({ id, label })
      },
      closeGroups: async (taskId, groupIds) => {
        for (const tab of await tabsOf(taskId, groupIds)) await closeTab(taskId, tab.id)
      },
      setGroupMode: async (taskId, groupId, mode) =>
        changeMode(agentTabOf(await client.taskTerminals.list.query({ taskId }), groupId), mode),
      updateTabMode: (id, mode) => client.taskTerminals.update.mutate({ id, mode }),
      setTabMode: async (taskId, tabId, mode) =>
        changeMode(
          (await client.taskTerminals.list.query({ taskId })).find((tab) => tab.id === tabId) ??
            null,
          mode
        )
    }
  }, [client])
}

/**
 * The mode of a group's agent (its first terminal), or null while unknown or when
 * the group has no terminal. Follows mode changes made anywhere (`tabs:changed`).
 */
export function useTerminalGroupMode(taskId: string, groupId: string | null): AgentId | null {
  const tabs = useTaskTerminalRows(groupId === null ? null : taskId)
  return tabs && groupId !== null ? (agentTabOf(tabs, groupId)?.mode ?? null) : null
}
