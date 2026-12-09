import type { ReactNode } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@slayzone/ui'
import {
  CLASSIC_SPACE_ID,
  primaryProjectsBlock,
  shownSpace,
  useTabStore
} from '@slayzone/tabs-state'
import type { Project } from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { useSidebarSnapshot } from '../views/sidebar-snapshot'
import { ProjectsFields } from './BlockSettings'

const NO_TAGS: readonly Tag[] = []
const NO_PROJECTS: readonly Project[] = []

/**
 * The footer's View settings while spaces are off: the plain tree's settings, as a
 * Projects block's (look, which projects, conditions, grouping, order, rows).
 */
export function TreeViewSettings({
  trigger,
  projects,
  tags = NO_TAGS
}: {
  trigger: ReactNode
  /** Every project, for picking which ones the tree shows. */
  projects: readonly Project[]
  /** Every tag, for conditions on tags. */
  tags?: readonly Tag[]
}): React.JSX.Element | null {
  const block = useTabStore((s) => primaryProjectsBlock(s.classicSpace))
  if (!block) return null
  return (
    <Popover>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        data-testid="tree-view-settings"
        side="top"
        align="center"
        className="w-[580px] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto p-3 [--settings-px:0.75rem]"
      >
        <ProjectsFields
          block={block}
          update={(patch) => useTabStore.getState().updateBlock(CLASSIC_SPACE_ID, block.id, patch)}
          data={{ projects, tags }}
        />
      </PopoverContent>
    </Popover>
  )
}

/**
 * Settings › Layout's tree settings: the shown space's Projects block (the plain tree's
 * while spaces are off), the same settings as the builder's. None: nothing.
 */
export function ShownTreeSettings(): React.JSX.Element | null {
  const space = useTabStore(shownSpace)
  const block = primaryProjectsBlock(space)
  // The tree sidebar's projects and tags (it publishes them while it shows).
  const ctx = useSidebarSnapshot()
  if (!block) return null
  return (
    <div data-testid="shown-tree-settings">
      <ProjectsFields
        block={block}
        update={(patch) => useTabStore.getState().updateBlock(space.id, block.id, patch)}
        data={{ projects: ctx?.projects ?? NO_PROJECTS, tags: ctx?.tags ?? NO_TAGS }}
      />
    </div>
  )
}
