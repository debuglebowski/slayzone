import { terminalGroupIdsOf } from './instances'
import { tabRuns } from './ops'
import { PRIMARY_INSTANCE_IDS, type LayoutTab, type PanelInstance, type TaskLayout } from './types'

/** A runtime tab as seen by task layouts. Its id also addresses its chat or PTY. */
export interface LayoutTerminalTab {
  id: string
  groupId: string
  mode: string
  label: string | null
  isMain: boolean
}

export function isTerminalPanel(instance: PanelInstance | undefined): instance is PanelInstance {
  return instance?.kind === 'agent' || instance?.kind === 'terminal'
}

export function terminalTabIdOf(instance: PanelInstance | undefined): string | undefined {
  const id = instance?.settings.terminalTabId
  return isTerminalPanel(instance) && typeof id === 'string' ? id : undefined
}

/**
 * Expand the terminal groups in old task layouts to panel tabs. Keep the first
 * panel's id, all runtime tab ids, and the order and membership of existing splits.
 * The layout's next ordinary save persists the bindings. Reapplying this to a
 * bound panel leaves the user's panel arrangement alone.
 */
export function flattenTerminalPanels(
  layout: TaskLayout,
  terminalTabs: readonly LayoutTerminalTab[]
): TaskLayout {
  if (terminalTabs.length === 0) return layout
  const instances = { ...layout.instances }
  const claimedTabs = new Set(Object.values(instances).map(terminalTabIdOf))
  const claimedGroups = new Set(Object.values(instances).flatMap(terminalGroupIdsOf))
  const groups = new Map<string, LayoutTerminalTab[]>()
  for (const tab of terminalTabs) {
    if (claimedTabs.has(tab.id)) continue
    const group = groups.get(tab.groupId)
    if (group) group.push(tab)
    else groups.set(tab.groupId, [tab])
  }

  let changed = false
  const columns = layout.columns.map((column) => ({
    ...column,
    slots: column.slots.map((slot) => ({
      ...slot,
      tabs: tabRuns(slot.tabs).flatMap((run) => {
        const following: LayoutTab[] = []
        const joined = run.flatMap((panelTab) => {
          const panel = instances[panelTab.instanceId]
          if (!isTerminalPanel(panel) || terminalTabIdOf(panel)) return [panelTab]
          const primary = panel.id === PRIMARY_INSTANCE_IDS.agent
          const groupIds = primary
            ? [...groups.keys()].filter((id) => !claimedGroups.has(id))
            : terminalGroupIdsOf(panel)
          if (primary) {
            const main = terminalTabs.find((tab) => tab.isMain)
            const index = groupIds.indexOf(main?.groupId ?? '')
            if (index > 0) groupIds.unshift(groupIds.splice(index, 1)[0])
          }
          const first: LayoutTab[] = []
          for (const groupId of groupIds) {
            const group = groups.get(groupId)
            if (!group) continue
            groups.delete(groupId)
            const destination = first.length === 0 ? first : following
            for (const [index, tab] of group.entries()) {
              const anchor = first.length === 0
              const kind = anchor ? panel.kind : tab.mode === 'terminal' ? 'terminal' : 'agent'
              const id = anchor ? panel.id : `${kind}:tab-${tab.id}`
              instances[id] = {
                id,
                kind,
                name: (anchor ? panel.name : undefined) ?? tab.label ?? undefined,
                settings: {
                  ...(anchor ? panel.settings : undefined),
                  terminalGroupIds: [tab.groupId],
                  terminalTabId: tab.id
                }
              }
              destination.push({
                ...panelTab,
                instanceId: id,
                joined: anchor ? panelTab.joined : index > 0 ? true : undefined
              })
              changed = true
            }
          }
          return first.length > 0 ? first : [panelTab]
        })
        return [...joined, ...following]
      })
    }))
  }))
  return changed ? { ...layout, columns, instances } : layout
}
