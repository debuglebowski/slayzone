import { Activity, Suspense, createContext, use } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { cn } from '@slayzone/ui'
import { PanelOwnerStub } from '../PanelOwnerStub'
import { PanelLoadingSkeleton } from '../PanelLoadingSkeleton'
import { GroupTabsContext, HeaderGroupTabsContext, PanelHeaderDragContext } from './LayoutContext'
import { panelKindDef, useLayoutHost } from './LayoutHostContext'
import { isPanelHeaderGrab } from './panelHeaderDrag'
import type { DragItem } from './layoutDnd'

/**
 * True inside a layout cell — a group stacked in a column with others, or a tab
 * group with a strip: the frame fills its cell instead of taking the width and
 * flex order the strip resolved for the column named like the panel.
 */
export const PanelCellContext = createContext(false)

/**
 * True when the panel's group shows a tab strip: its tab carries the kind's
 * accessory (an agent's provider picker), so the panel's own header leaves it out.
 */
export const PanelStripContext = createContext(false)

/**
 * One of the tabs of a shown split (side by side, one pill): its place among them.
 * Its group draws the frame around them all (TabGroup); a pane draws only the line
 * between it and the one before.
 */
export const PanelSplitContext = createContext<number | null>(null)

export interface PanelFrameProps {
  /** A kind of the layout host's registry. */
  kind: string
  panelId: string
  /** Owner-stub label; defaults to the kind's (a web panel passes its own name). */
  label?: string
  /** The kind's body layout (overflow, flex, padding): on the wrapper the body renders in. */
  className?: string
  /** Rounded border + surface + focus glow. Off for the compact agent pane. */
  chrome?: boolean
  /**
   * More classes on the frame's own box while it stands alone (its rounded border; not
   * a pane of a split): SuperSlay's task draws a thicker one.
   */
  frameClassName?: string
  /** Width + flex order; defaults to the strip's resolved width and order for `panelId`. */
  style?: CSSProperties
  testId?: string
  /** Shown instead of everything else (the agent pane of a task you may only view). */
  replacement?: ReactNode
  /** Inside the Suspense boundary but outside <Activity> (dialogs the panel opens). */
  suspendedSiblings?: ReactNode
  children: ReactNode
}

/**
 * The frame every panel renders in: the bordered surface, the focus glow, the
 * `data-panel-id` the focus tracker and e2e read, the stub shown while another
 * window owns the panel, and the kind's Suspense and keep-alive wrappers (the layout
 * host's `registry.defs[kind].suspense` / `.keepAlive`).
 *
 * As the shown tab of a group, it also holds the group's tabs: in its header when
 * that holds just its name (`groupTabsInHeader`), else on a row of their own at its
 * top. The kind's body always renders in the same wrapper below that row, so the
 * panel never remounts when it joins, leaves or switches in a group.
 */
export function PanelFrame({
  kind,
  panelId,
  label,
  className,
  chrome = true,
  frameClassName,
  style,
  testId,
  replacement,
  suspendedSiblings,
  children
}: PanelFrameProps): React.JSX.Element {
  const { isActive, panels, registry } = useLayoutHost()
  const { ownership, focusedPanel, multipleVisiblePanels, resolvedWidths, panelOrderIdx } = panels
  const def = panelKindDef(registry, kind)
  const inCell = use(PanelCellContext)
  const groupTabs = use(GroupTabsContext)
  const splitIndex = use(PanelSplitContext)
  const stub = !replacement && ownership.hasOtherOwner(panelId)
  // A stub or replacement has no header of its own: the tabs keep their row.
  const tabsInHeader = !!groupTabs && def.groupTabsInHeader === true && !replacement && !stub
  // The focused panel (⌘W and the panel shortcuts act on it). Not drawn: no ring,
  // glow or accent border marks it.
  const focused = chrome && multipleVisiblePanels && focusedPanel === panelId
  // The header is the panel's drag handle: moving it is moving its tab (a lone
  // panel has no tab strip to grab). Not for a chrome-less pane or a frame that
  // may not change the layout.
  const headerDrag = use(PanelHeaderDragContext) && chrome && panels.canAddPanels
  const dragItem: DragItem = { type: 'tab', instanceId: panelId }
  const { setNodeRef, listeners } = useDraggable({
    id: `panel:${panelId}`,
    data: { item: dragItem },
    disabled: !headerDrag
  })

  let body: ReactNode = children
  if (def.keepAlive === 'activity') {
    body = <Activity mode={isActive ? 'visible' : 'hidden'}>{body}</Activity>
  }
  if (def.suspense) {
    body = (
      <Suspense fallback={<PanelLoadingSkeleton />}>
        {body}
        {suspendedSiblings}
      </Suspense>
    )
  } else if (suspendedSiblings) {
    body = (
      <>
        {body}
        {suspendedSiblings}
      </>
    )
  }

  const content =
    replacement ??
    (stub ? (
      <PanelOwnerStub
        panelLabel={label ?? def.label}
        icon={def.icon}
        activeElsewhere
        onActivate={() => ownership.claim(panelId)}
        onActivateAndClose={() => ownership.claimAndCloseOther(panelId)}
      />
    ) : (
      body
    ))
  // The host's wrapper of every body (the task's panel ⋯ menu): same tree either way.
  const Body = registry.PanelBody

  return (
    <div
      ref={setNodeRef}
      data-panel-id={panelId}
      data-panel-focused={focused ? '' : undefined}
      data-testid={testId}
      onPointerDown={
        headerDrag
          ? (e) => {
              if (isPanelHeaderGrab(e.target, e.currentTarget)) listeners?.onPointerDown?.(e)
            }
          : undefined
      }
      className={cn(
        'shrink-0 flex flex-col overflow-hidden',
        chrome &&
          (splitIndex === null
            ? cn('rounded-lg bg-surface-1 border border-border', frameClassName)
            : cn('bg-surface-1', splitIndex > 0 && 'border-l border-border')),
        headerDrag && '[&_[data-panel-header]]:cursor-grab [&_[data-panel-header]]:select-none',
        inCell && 'flex-1 min-w-0 min-h-0'
      )}
      style={
        inCell
          ? undefined
          : (style ?? { width: resolvedWidths[panelId], order: panelOrderIdx[panelId] ?? 0 })
      }
    >
      {groupTabs && !tabsInHeader ? groupTabs.row : null}
      <div data-panel-body className={cn('flex-1 min-h-0 min-w-0', className)}>
        <HeaderGroupTabsContext value={tabsInHeader ? groupTabs?.inline : null}>
          {Body ? (
            <Body panelId={panelId} enabled={chrome}>
              {content}
            </Body>
          ) : (
            content
          )}
        </HeaderGroupTabsContext>
      </div>
    </div>
  )
}
