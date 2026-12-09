import type { ReactNode } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@slayzone/ui'
import { CLASSIC_SPACE_ID, primaryProjectsBlock, useTabStore } from '@slayzone/tabs-state'
import type { Project } from '@slayzone/projects-contracts'
import { ProjectsFields } from './BlockSettings'

/**
 * The footer's View settings while spaces are off: the plain tree's look, which
 * projects, grouping, order, filters and row fields (the settings the sidebar header
 * held before spaces).
 */
export function TreeViewSettings({
  trigger,
  projects
}: {
  trigger: ReactNode
  /** Every project, for picking which ones the tree shows. */
  projects: readonly Project[]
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
        className="w-[460px] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto p-3 [--settings-px:0.75rem]"
      >
        <ProjectsFields
          block={block}
          update={(patch) => useTabStore.getState().updateBlock(CLASSIC_SPACE_ID, block.id, patch)}
          projects={projects}
        />
      </PopoverContent>
    </Popover>
  )
}
