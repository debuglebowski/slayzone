import type { Dispatch, SetStateAction } from 'react'
import { LayoutGrid, Monitor, Bot, Bell, RotateCw } from 'lucide-react'
import { getClientHost } from '@slayzone/transport/client'
import { useDialogStore } from '@slayzone/dialogs'
import type { SidebarMenuEntry } from '@slayzone/sidebar'
import {
  type AgentStatusState,
  type IdleTask,
  type GlobalAgentPanelState
} from '@slayzone/agent-panels'

interface TreeToolbarMoreItemsInput {
  explodeMode: boolean
  setExplodeMode: Dispatch<SetStateAction<boolean>>
  openTaskIds: string[]
  activePtyCount: number
  globalAgentPanelState: GlobalAgentPanelState
  setGlobalAgentPanelState: (updates: Partial<GlobalAgentPanelState>) => void
  selectedProjectId: string | null
  agentStatusState: AgentStatusState
  setAgentStatusState: (updates: Partial<AgentStatusState>) => void
  idleTasks: IdleTask[]
  updateVersion: string | null
}

/**
 * The app's own entries in the tree toolbar's More menu. In the tree view there is no
 * tab bar, so explode mode, the agent panels and active terminals live here. Each can
 * be pinned to the footer row, except the one-off "Restart to install".
 */
export function treeToolbarMoreItems({
  explodeMode,
  setExplodeMode,
  openTaskIds,
  activePtyCount,
  globalAgentPanelState,
  setGlobalAgentPanelState,
  selectedProjectId,
  agentStatusState,
  setAgentStatusState,
  idleTasks,
  updateVersion
}: TreeToolbarMoreItemsInput): SidebarMenuEntry[] {
  const entries: SidebarMenuEntry[] = [
    {
      id: 'explode-mode',
      section: 'panels',
      label: 'Explode mode',
      icon: LayoutGrid,
      checked: explodeMode,
      disabled: openTaskIds.length < 2,
      onSelect: () => setExplodeMode((p) => !p)
    },
    {
      id: 'active-terminals',
      section: 'panels',
      label: 'Active terminals',
      icon: Monitor,
      count: activePtyCount,
      onSelect: () => useDialogStore.getState().openTerminals()
    },
    {
      id: 'global-agent-panel',
      section: 'panels',
      label: 'Global Agent panel',
      icon: Bot,
      checked: globalAgentPanelState.isOpen,
      disabled: !selectedProjectId,
      onSelect: () => setGlobalAgentPanelState({ isOpen: !globalAgentPanelState.isOpen })
    },
    {
      id: 'agent-status-panel',
      section: 'panels',
      label: 'Agent status panel',
      icon: Bell,
      checked: agentStatusState.isLocked,
      count: idleTasks.length,
      onSelect: () => setAgentStatusState({ isLocked: !agentStatusState.isLocked })
    }
  ]
  if (updateVersion) {
    entries.push({
      id: 'restart-to-update',
      section: 'update',
      label: `Restart to install v${updateVersion}`,
      icon: RotateCw,
      className: 'text-green-500',
      pinnable: false,
      onSelect: () => void getClientHost().call('update.restart')
    })
  }
  return entries
}
