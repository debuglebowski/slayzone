import type { LayoutSlot, TaskLayout } from '@slayzone/task-contracts'
import { cn } from '@slayzone/ui'
import { PanelTarget } from './PanelHosts'
import { hasPanelKind, useLayoutHost } from './LayoutHostContext'
import { TabStrip } from './TabStrip'
import { groupTabsOf, renderedTabs, shownRunOf, shownTabOf, showsTabStrip } from './strip'

interface TabGroupProps {
  layout: TaskLayout
  slot: LayoutSlot
  /** No strip and no drag (the explode-mode cell). */
  compact?: boolean
}

/**
 * A group of tabs showing its active instance. An unnamed group with one shown tab
 * (every Classic group) renders the bare panel: no strip, no box of its own, so the
 * panel stays a direct item of the strip exactly as before. Otherwise each tab's
 * panel fills the cell: every shown tab stays mounted, the inactive ones out of view
 * (display: none), and the shown one holds the group's TabStrip in its frame
 * (PanelFrame). A shown split (tabs side by side, one pill) shows all its tabs; the
 * group is then drawn as one frame with the strip across them — as it is over a
 * panel this app cannot render. The wrapper never changes element type, so
 * switching tabs moves no DOM.
 *
 * Panels render where their `PanelTarget` is (see PanelHosts): this tree only says
 * where each one goes.
 */
export function TabGroup({
  layout,
  slot,
  compact = false
}: TabGroupProps): React.JSX.Element | null {
  const { registry, panels } = useLayoutHost()
  const active = shownTabOf(layout, slot)
  if (!active) return null
  const run = shownRunOf(layout, slot)
  const focused = panels.focusedPanel
  const controlsId =
    focused && run.includes(focused) && registry.groupHeaderFor?.(layout.instances[focused])
      ? focused
      : run.find((id) => registry.groupHeaderFor?.(layout.instances[id]))
  const HostHeader = !compact && controlsId ? registry.GroupHeader : undefined
  if (compact || (!HostHeader && !showsTabStrip(slot))) return <PanelTarget instanceId={active} />
  const tabs = renderedTabs(layout, slot)
  const group = groupTabsOf(layout, slot, !!HostHeader)
  const ownRow =
    !!group &&
    (HostHeader || run.length > 1 || !hasPanelKind(registry, layout.instances[active]?.kind ?? ''))

  return (
    <div
      data-slot-id={slot.id}
      className={cn(
        'flex-1 min-h-0 min-w-0 flex flex-col',
        ownRow && 'rounded-lg border border-border bg-surface-1 overflow-hidden'
      )}
    >
      {ownRow && group ? (
        HostHeader && controlsId ? (
          <HostHeader group={group} controlsId={controlsId} />
        ) : (
          <TabStrip group={group} variant="row" />
        )
      ) : null}
      <div className="flex-1 min-h-0 min-w-0 flex">
        {tabs.map((t) => (
          <div
            key={t.instanceId}
            className={run.includes(t.instanceId) ? 'contents' : 'hidden'}
            data-tab-panel={t.instanceId}
          >
            <PanelTarget instanceId={t.instanceId} />
          </div>
        ))}
      </div>
    </div>
  )
}
