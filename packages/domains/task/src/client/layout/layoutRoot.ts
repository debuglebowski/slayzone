/**
 * The element that holds a layout's panels: a task page's `#task-panels`, a view's
 * strip. Drags, hit tests and the settle animation work inside it. Layouts nest — a
 * view's Portal panel holds a task's whole page, its own layout — so each reads only
 * what is its own: what sits in a nested layout belongs, for the outer one, to the
 * panel that holds that layout.
 */
export const LAYOUT_ROOT_ATTR = 'data-layout-root'

/** The layout an element is in (the nearest root above it), or null. */
export function layoutRootOf(el: Element): HTMLElement | null {
  return el.closest<HTMLElement>(`[${LAYOUT_ROOT_ATTR}]`)
}

/**
 * `el` as `root`'s layout sees it: `el` itself when it is `root`'s own, else the nested
 * layout's root that holds it (inside the panel of `root` that holds that layout). Null
 * when `el` is not in `root`.
 */
export function ownElementOf(el: Element, root: Element): Element | null {
  if (!root.contains(el)) return null
  let e: Element = el
  for (;;) {
    const at = layoutRootOf(e)
    // Not in a layout nested in `root` (`root` itself need not be marked).
    if (!at || at === root || !root.contains(at)) return e
    // In a nested layout: step out of it, to the outer layout's element holding it.
    const outer = at.parentElement
    if (!outer) return null
    e = outer
  }
}

/** Whether `el` is in `root`'s own layout (not a layout nested in it). */
export function isOwnElement(el: Element, root: Element): boolean {
  return ownElementOf(el, root) === el
}
