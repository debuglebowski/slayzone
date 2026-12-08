import { $prose } from '@milkdown/utils'
import { keymap } from '@milkdown/prose/keymap'
import { Fragment } from '@milkdown/prose/model'
import { type Command, TextSelection } from '@milkdown/prose/state'

type Direction = 'up' | 'down'

/**
 * Swap the list item holding the selection with its previous/next sibling.
 * The item carries its nested content along; the caret keeps its offset
 * inside the item. Returns false (key not consumed) at either end of the list
 * or outside a list.
 */
function shiftListItem(direction: Direction): Command {
  return (state, dispatch) => {
    const { selection } = state
    const { $from } = selection

    // Innermost list_item around the caret.
    let depth = $from.depth
    while (depth > 0 && $from.node(depth).type.name !== 'list_item') depth--
    if (depth === 0) return false

    const item = $from.node(depth)
    const list = $from.node(depth - 1)
    const index = $from.index(depth - 1)
    const neighbourIndex = direction === 'up' ? index - 1 : index + 1
    if (neighbourIndex < 0 || neighbourIndex >= list.childCount) return false

    // Everything selected must stay inside the item we move.
    const itemFrom = $from.before(depth)
    const itemTo = itemFrom + item.nodeSize
    if (selection.to > itemTo) return false
    if (!dispatch) return true

    const neighbour = list.child(neighbourIndex)
    // [rangeFrom, rangeTo) spans both items; the new order replaces it.
    const rangeFrom = direction === 'up' ? itemFrom - neighbour.nodeSize : itemFrom
    const rangeTo = direction === 'up' ? itemTo : itemTo + neighbour.nodeSize
    const reordered =
      direction === 'up' ? Fragment.from([item, neighbour]) : Fragment.from([neighbour, item])
    const shift = direction === 'up' ? -neighbour.nodeSize : neighbour.nodeSize

    const tr = state.tr.replaceWith(rangeFrom, rangeTo, reordered)
    const anchor = selection.anchor + shift
    const head = selection.head + shift
    tr.setSelection(
      selection instanceof TextSelection
        ? TextSelection.create(tr.doc, anchor, head)
        : TextSelection.near(tr.doc.resolve(Math.min(anchor, head)))
    )
    dispatch(tr.scrollIntoView())
    return true
  }
}

/** Alt+ArrowUp / Alt+ArrowDown reorder the list item under the caret. */
export const listItemMovePlugin = $prose(() =>
  keymap({
    'Alt-ArrowUp': shiftListItem('up'),
    'Alt-ArrowDown': shiftListItem('down')
  })
)
