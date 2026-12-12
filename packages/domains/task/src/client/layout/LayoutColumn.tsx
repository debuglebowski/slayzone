import { Fragment, use } from 'react'
import type { LayoutColumn as LayoutColumnModel, TaskLayout } from '@slayzone/task-contracts'
import { isSlotVisible } from '@slayzone/task-contracts'
import { ResizeHandle } from '../ResizeHandle'
import { LayoutActionsContext } from './LayoutContext'
import { TabGroup } from './TabGroup'
import { isBareColumn, shownTabOf, slotShares } from './strip'
import { useLayoutHost } from './LayoutHostContext'

/** A slot never shrinks below this while dragging a divider. */
export const MIN_SLOT_HEIGHT_PX = 80

interface LayoutColumnProps {
  layout: TaskLayout
  column: LayoutColumnModel
  /** Resolved px width and flex order of this column in the strip. */
  width: number | undefined
  order: number
  compact?: boolean
}

/**
 * One strip column: its visible groups stacked top to bottom by weight, a
 * divider between neighbours that moves weight from one to the other (persisted
 * in the layout; double-click evens the pair out).
 *
 * A column showing just the panel it is named after (every Classic column) renders
 * that panel bare — the panel's frame takes the column's width and order itself
 * (they are keyed by the same id) — so Classic adds no wrapper to the DOM.
 */
export function LayoutColumn({
  layout,
  column,
  width,
  order,
  compact = false
}: LayoutColumnProps): React.JSX.Element | null {
  const actions = use(LayoutActionsContext)
  const slots = column.slots.filter(isSlotVisible)
  const { registry } = useLayoutHost()
  if (slots.length === 0) return null
  const active = shownTabOf(layout, slots[0])
  const sharedHeader = active && registry.groupHeaderFor?.(layout.instances[active])
  if (compact || (isBareColumn(column) && !sharedHeader))
    return <TabGroup layout={layout} slot={slots[0]} compact={compact} />
  const shares = slotShares(slots)

  return (
    <div
      data-column-id={column.id}
      className="shrink-0 min-h-0 min-w-0 flex flex-col"
      style={{ width, order }}
    >
      {slots.map((slot, i) => {
        const above = slots[i - 1]
        return (
          <Fragment key={slot.id}>
            {above && actions && (
              <ResizeHandle
                axis="y"
                measureSiblings
                leftWidth={0}
                rightWidth={0}
                leftMinWidth={MIN_SLOT_HEIGHT_PX}
                rightMinWidth={MIN_SLOT_HEIGHT_PX}
                onResize={(top, bottom) => {
                  const pair = above.weight + slot.weight
                  const sum = top + bottom
                  if (sum <= 0) return
                  actions.resizeSlots(
                    column.id,
                    { [above.id]: (pair * top) / sum, [slot.id]: (pair * bottom) / sum },
                    false
                  )
                }}
                onDragStart={actions.onResizeStart}
                onDragEnd={actions.onResizeEnd}
                onReset={() => {
                  const even = (above.weight + slot.weight) / 2
                  actions.resizeSlots(column.id, { [above.id]: even, [slot.id]: even }, true)
                }}
              />
            )}
            <div
              data-slot-id={slot.id}
              className="min-h-0 min-w-0 flex"
              style={{ flex: `${shares[slot.id]} 1 0` }}
            >
              <TabGroup layout={layout} slot={slot} />
            </div>
          </Fragment>
        )
      })}
    </div>
  )
}
