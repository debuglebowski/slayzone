import { Plus } from 'lucide-react'
import { PanelMenuButton } from '@slayzone/ui'
import {
  DndContext,
  closestCenter,
  type DragEndEvent,
  type SensorDescriptor,
  type SensorOptions
} from '@dnd-kit/core'
import { SortableContext, horizontalListSortingStrategy } from '@dnd-kit/sortable'
import type { BrowserTabsState } from '../shared'
import { SortableBrowserTab } from './SortableBrowserTab'
import { BROWSER_MENU_CONTENT_CLASS, BrowserMenuRows, type BrowserMenuItem } from './browser-menu'

interface BrowserTabBarProps {
  tabs: BrowserTabsState
  isPickingElement: boolean
  tabSensors: SensorDescriptor<SensorOptions>[]
  onDragEnd: (event: DragEndEvent) => void
  onSwitch: (id: string) => void
  onClose: (id: string) => void
  onRename: (id: string, name: string) => void
  onNewTab: () => void
  /** The browser items, as the ⋯ menu's first rows. */
  menuItems: BrowserMenuItem[]
}

export function BrowserTabBar({
  tabs,
  isPickingElement,
  tabSensors,
  onDragEnd,
  onSwitch,
  onClose,
  onRename,
  onNewTab,
  menuItems
}: BrowserTabBarProps) {
  return (
    <div
      data-panel-header
      className="shrink-0 flex items-center h-10 px-2 gap-1 border-b border-border bg-surface-1"
    >
      {/* The tabs scroll; the panel's ⋯ stays at the far right. */}
      <div
        data-testid="browser-tab-strip"
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto scrollbar-hide"
      >
        <DndContext sensors={tabSensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext
            items={tabs.tabs.map((t) => t.id)}
            strategy={horizontalListSortingStrategy}
          >
            {tabs.tabs.map((tab) => (
              <SortableBrowserTab
                key={tab.id}
                tab={tab}
                isActive={tab.id === tabs.activeTabId}
                isPickingElement={isPickingElement}
                isLocked={!!tab.locked}
                onSwitch={onSwitch}
                onClose={onClose}
                onRename={onRename}
              />
            ))}
          </SortableContext>
        </DndContext>
        <button
          type="button"
          aria-label="New tab"
          title="New tab"
          onClick={onNewTab}
          className="h-7 px-2 rounded-md hover:bg-accent/80 dark:hover:bg-accent/50 text-muted-foreground dark:text-muted-foreground flex items-center"
        >
          <Plus className="size-4" />
        </button>
      </div>
      <PanelMenuButton contentClassName={BROWSER_MENU_CONTENT_CLASS}>
        {menuItems.length > 0 && <BrowserMenuRows items={menuItems} />}
      </PanelMenuButton>
    </div>
  )
}
