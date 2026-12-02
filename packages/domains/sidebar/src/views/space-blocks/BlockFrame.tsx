import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@slayzone/ui'
import { blockTitle, BLOCK_NAMES, useTabStore, type SpaceBlock } from '@slayzone/tabs-state'

/**
 * Where a block renders and whether it may change anything: the live sidebar, or a
 * read-only preview (the space builder's artboards).
 */
export interface BlockHost {
  spaceId: string
  preview: boolean
}

/**
 * One block's frame: its title row (title, count, the block's own actions; a click
 * folds it when collapsible) and its body. Nothing to show: the block is left out when
 * it hides when empty — except in a preview, where it stays selectable.
 */
export function BlockFrame({
  block,
  host,
  count,
  empty,
  emptyText,
  tone,
  actions,
  className,
  children
}: {
  block: SpaceBlock
  host: BlockHost
  /** Shown after the title (`· 3`). */
  count?: number
  empty: boolean
  emptyText?: string
  tone?: 'warning'
  /** Buttons at the end of the title row (Views: ＋). */
  actions?: ReactNode
  className?: string
  children: ReactNode
}): React.JSX.Element | null {
  if (empty && block.hideWhenEmpty && !host.preview) return null
  const collapsible = block.collapsible && block.showTitle
  const collapsed = collapsible && block.collapsed
  const title = blockTitle(block)
  const toggle = (): void => {
    if (host.preview) return
    useTabStore.getState().updateBlock(host.spaceId, block.id, { collapsed: !block.collapsed })
  }
  const label = (
    <>
      {collapsible && (
        <ChevronDown className={cn('size-3 transition-transform', collapsed && '-rotate-90')} />
      )}
      <span className="truncate">
        {title}
        {count != null && count > 0 && ` · ${count}`}
      </span>
    </>
  )
  const labelClass = cn(
    'flex min-w-0 flex-1 items-center gap-1.5 px-2 pt-2 pb-1 text-left text-[11px] font-medium uppercase tracking-wider transition-colors',
    tone === 'warning' ? 'text-warning-foreground' : 'text-muted-foreground/60',
    collapsible && 'hover:text-foreground'
  )
  return (
    <section
      data-testid="space-block"
      data-block-id={block.id}
      data-block-type={block.type}
      data-collapsed={collapsed ? 'true' : undefined}
      className={className}
    >
      {block.showTitle && (
        <div className="flex items-center pr-2">
          {collapsible ? (
            <button
              type="button"
              onClick={toggle}
              aria-expanded={!collapsed}
              data-testid="space-block-title"
              className={labelClass}
            >
              {label}
            </button>
          ) : (
            <div data-testid="space-block-title" className={labelClass}>
              {label}
            </div>
          )}
          {actions}
        </div>
      )}
      {!collapsed &&
        (empty ? (
          <p
            data-testid="space-block-empty"
            className="px-3 py-3 text-center text-xs italic text-muted-foreground/60"
          >
            {emptyText ?? `${BLOCK_NAMES[block.type]}: nothing to show`}
          </p>
        ) : (
          children
        ))}
    </section>
  )
}
