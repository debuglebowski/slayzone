import { $prose } from '@milkdown/utils'
import { Plugin, PluginKey } from '@milkdown/prose/state'
import { DOMSerializer, type Node as PMNode } from '@milkdown/prose/model'
import type { EditorView, NodeView, ViewMutationRecord } from '@milkdown/prose/view'

/** GFM marks a task item with a boolean `checked`; `null` = ordinary list item. */
const isTaskItem = (node: PMNode): boolean => node.attrs.checked != null

/** Ordinary list item: the schema's own `toDOM`, rebuilt whenever its markup changes. */
function plainItemView(node: PMNode): NodeView {
  const spec = node.type.spec.toDOM?.(node)
  const { dom, contentDOM } = spec
    ? DOMSerializer.renderSpec(document, spec)
    : { dom: document.createElement('li'), contentDOM: undefined }
  return {
    dom,
    contentDOM: contentDOM ?? (dom as HTMLElement),
    // Any attr change (incl. becoming a task item) re-creates the view.
    update: (next) => next.sameMarkup(node)
  }
}

/** Mirror a boolean-ish/string node attr onto a data attribute (absent when unset). */
function mirrorAttr(el: HTMLElement, name: string, value: unknown) {
  if (value == null) el.removeAttribute(name)
  else el.setAttribute(name, String(value))
}

/**
 * Task item: `<li data-item-type="task"> <input type=checkbox> <span>content</span> </li>`.
 * Toggling the box writes `checked` back into the doc as one transaction, so it
 * is undoable and serialises to `[ ]` / `[x]`.
 */
function taskItemView(
  initial: PMNode,
  view: EditorView,
  getPos: () => number | undefined
): NodeView {
  let current = initial

  const item = document.createElement('li')
  const box = document.createElement('input')
  box.type = 'checkbox'
  box.contentEditable = 'false'
  const body = document.createElement('span')
  item.append(box, body)

  const render = () => {
    const checked = current.attrs.checked === true
    item.setAttribute('data-item-type', 'task')
    item.setAttribute('data-list-type', 'bullet')
    item.setAttribute('data-checked', String(checked))
    mirrorAttr(item, 'data-spread', current.attrs.spread)
    mirrorAttr(item, 'data-label', current.attrs.label)
    box.checked = checked
  }
  render()

  // Keep the caret where it is — a press on the box must not move the selection.
  const onPointerDown = (e: Event) => e.preventDefault()
  // The browser has already flipped `box.checked`; persist that into the doc.
  const onChange = () => {
    const pos = getPos()
    if (pos === undefined || !view.editable) {
      box.checked = current.attrs.checked === true
      return
    }
    const nextAttrs = { ...current.attrs, checked: box.checked }
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, nextAttrs))
  }
  box.addEventListener('mousedown', onPointerDown)
  box.addEventListener('change', onChange)

  return {
    dom: item,
    contentDOM: body,
    update(next) {
      if (next.type !== current.type || !isTaskItem(next)) return false
      current = next
      render()
      return true
    },
    // Events on the checkbox are ours; ProseMirror must not treat them as edits.
    stopEvent: (e) => e.target === box,
    ignoreMutation(m: ViewMutationRecord) {
      if (m.type === 'selection') return false
      if (m.target === box) return true
      return m.type === 'attributes' && m.target === item
    },
    destroy() {
      box.removeEventListener('mousedown', onPointerDown)
      box.removeEventListener('change', onChange)
    }
  }
}

/** Renders GFM task items (`- [ ]` / `- [x]`) with a real, clickable checkbox. */
export const taskListPlugin = $prose(
  () =>
    new Plugin({
      key: new PluginKey('slzTaskListCheckbox'),
      props: {
        nodeViews: {
          list_item: (node, view, getPos) =>
            isTaskItem(node) ? taskItemView(node, view, getPos) : plainItemView(node)
        }
      }
    })
)
