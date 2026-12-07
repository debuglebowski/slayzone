import type { ReactNode } from 'react'
import type { TerminalState } from '@slayzone/terminal-contracts'
import type { HeadingBlock, Space, SpaceBlock } from '@slayzone/tabs-state'
import type { SidebarViewContext } from '../types'
import { BlockFrame, type BlockHost } from './BlockFrame'
import { ProjectsBlock } from './ProjectsBlock'
import { ReviewsBlock } from './ReviewsBlock'
import { TriageBlock } from './TriageBlock'
import { TasksBlock } from './TasksBlock'
import { ViewsBlock } from './ViewsBlock'
import type { SpaceData } from './space-data'

/** A label that starts a section. */
function HeadingBlockView({ block }: { block: HeadingBlock }): React.JSX.Element {
  return (
    <section data-testid="space-block" data-block-id={block.id} data-block-type="heading">
      <h3 className="truncate px-2 pt-3 pb-1 text-xs font-semibold text-foreground">
        {block.config.text}
      </h3>
    </section>
  )
}

/**
 * A space's blocks, top to bottom. `wrap` lets the space builder put each block in a
 * selectable, draggable frame of its own (`index` = its place in the space).
 */
export function SpaceBlocks({
  space,
  ctx,
  data,
  preview,
  agentStates,
  wrap
}: {
  space: Space
  ctx: SidebarViewContext
  data: SpaceData
  preview: boolean
  agentStates?: Record<string, TerminalState>
  wrap?: (block: SpaceBlock, index: number, content: ReactNode) => ReactNode
}): React.JSX.Element {
  const host: BlockHost = { spaceId: space.id, preview }
  return (
    <>
      {space.blocks.map((block, index) => {
        let content: ReactNode
        switch (block.type) {
          case 'projects':
            content = <ProjectsBlock ctx={ctx} block={block} host={host} data={data} />
            break
          case 'tasks':
            content = (
              <TasksBlock
                ctx={ctx}
                block={block}
                host={host}
                data={data}
                agentStates={agentStates}
              />
            )
            break
          case 'views':
            content = <ViewsBlock block={block} host={host} ctx={ctx} agentStates={agentStates} />
            break
          case 'reviews':
            content = <ReviewsBlock block={block} host={host} ctx={ctx} />
            break
          case 'triage':
            content = <TriageBlock block={block} host={host} ctx={ctx} />
            break
          case 'heading':
            content = <HeadingBlockView block={block} />
            break
          case 'divider':
            content = (
              <BlockFrame block={block} host={host} empty={false}>
                <div role="separator" className="mx-2 my-2 h-px bg-border" />
              </BlockFrame>
            )
            break
        }
        return wrap ? (
          <div key={block.id}>{wrap(block, index, content)}</div>
        ) : (
          <div key={block.id}>{content}</div>
        )
      })}
    </>
  )
}
