import { Component, createRef, type ReactNode } from 'react'
import { isOwnElement } from './layoutRoot'

/**
 * How the panels settle into a new arrangement: the prototype's FLIP
 * (slayzone-layout.html). A panel that stays glides from its old box to its new
 * one; a newly shown panel fades and grows in; a hidden one just goes.
 */
export const LAYOUT_SETTLE_MS = 220
/** A drop settles a little faster (the prototype's timing while dragging). */
export const DROP_SETTLE_MS = 170
export const SETTLE_EASING = 'cubic-bezier(.2,.9,.25,1)'
/** A panel that appears glows in the accent colour, fading out: the prototype's `.flash`. */
export const FLASH_MS = 1600

const PANELS = '[data-panel-id], [data-panel-tab]'
const keyOf = (el: HTMLElement): string =>
  el.dataset.panelTab ? `tab:${el.dataset.panelTab}` : `panel:${el.dataset.panelId}`

/**
 * The panels and tabs of `root`'s own layout: a layout nested in it (a Portal's task
 * page) moves with the panel holding it, and settles itself.
 */
function ownPanels(root: Element): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(PANELS)).filter((el) =>
    isOwnElement(el, root)
  )
}

/** Client rects of the panels and tabs in `root`, keyed by panel / tab id. */
export function measurePanels(root: Element): Map<string, DOMRect> {
  const rects = new Map<string, DOMRect>()
  for (const el of ownPanels(root)) {
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) continue
    rects.set(keyOf(el), r)
  }
  return rects
}

/**
 * Animate every panel and tab in `root` from where it was (`first`) to where it is
 * now. Tabs only slide (a tab strip does not stretch its tabs). Returns the panels
 * that appeared.
 */
export function settlePanels(
  root: Element,
  first: Map<string, DOMRect>,
  duration: number
): HTMLElement[] {
  const options = { duration, easing: SETTLE_EASING }
  const appeared: HTMLElement[] = []
  for (const el of ownPanels(root)) {
    const last = el.getBoundingClientRect()
    if (last.width === 0 || last.height === 0) continue
    const was = first.get(keyOf(el))
    if (!was) {
      el.animate(
        [
          { opacity: 0, transform: 'scale(.97)' },
          { opacity: 1, transform: 'none' }
        ],
        options
      )
      if (!el.dataset.panelTab) appeared.push(el)
      continue
    }
    const dx = was.left - last.left
    const dy = was.top - last.top
    const sx = el.dataset.panelTab ? 1 : was.width / last.width
    const sy = el.dataset.panelTab ? 1 : was.height / last.height
    if (
      Math.abs(dx) < 1 &&
      Math.abs(dy) < 1 &&
      Math.abs(sx - 1) < 0.005 &&
      Math.abs(sy - 1) < 0.005
    )
      continue
    el.animate(
      [
        { transformOrigin: '0 0', transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
        { transformOrigin: '0 0', transform: 'none' }
      ],
      options
    )
  }
  return appeared
}

/** The accent ring and glow fading off a panel that just appeared. */
export function flashPanel(el: HTMLElement): void {
  const ring = getComputedStyle(el).getPropertyValue('--ring').trim() || 'currentColor'
  el.animate(
    [
      { boxShadow: `0 0 0 2px ${ring}, 0 0 30px color-mix(in srgb, ${ring} 60%, transparent)` },
      { boxShadow: '0 0 0 0 transparent' }
    ],
    { duration: FLASH_MS, easing: 'ease-out' }
  )
}

const prefersReducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

interface LayoutFlipProps {
  /** What the panels show (`arrangementKey`): a change animates. */
  flipKey: string
  /** False: this change settles some other way (a drop settles itself). */
  animate: boolean
  /** A change of mode (explode mode in or out) never animates: it is not a move. */
  mode?: string
  /**
   * The layout definition shown (`layoutId`). A switch to another one moves the
   * panels but flashes none: they did not come one by one (the prototype's
   * `applyLayout` does not flash either).
   */
  scene?: string
  children: ReactNode
}

/**
 * Plays the FLIP when `flipKey` changes. A class for `getSnapshotBeforeUpdate`: the
 * "before" boxes are read in the commit, just before React changes the DOM — the
 * one moment the old arrangement is still on screen, whatever changed the layout
 * (a toggle, the ⋯ menu, a layout switch, another client). Its root is its parent
 * element (the layout's root: `#task-panels`, a view's strip), found through a hidden anchor: the panels it measures
 * are adopted into the column tree there.
 *
 * Unlike a drop, nothing pauses meanwhile: the page stays live and clickable (the
 * resize state would black out the agent and block clicks). A native view (a
 * browser) cannot animate: it is already at its new place.
 */
export class LayoutFlip extends Component<LayoutFlipProps> {
  private readonly anchor = createRef<HTMLSpanElement>()

  getSnapshotBeforeUpdate(prev: LayoutFlipProps): Map<string, DOMRect> | null {
    if (
      prev.flipKey === this.props.flipKey ||
      prev.mode !== this.props.mode ||
      !this.props.animate ||
      prefersReducedMotion()
    )
      return null
    const root = this.anchor.current?.parentElement
    return root ? measurePanels(root) : null
  }

  componentDidUpdate(
    prev: LayoutFlipProps,
    _state: unknown,
    first: Map<string, DOMRect> | null
  ): void {
    const root = this.anchor.current?.parentElement
    if (!first || !root) return
    const appeared = settlePanels(root, first, LAYOUT_SETTLE_MS)
    if (prev.scene === this.props.scene) for (const el of appeared) flashPanel(el)
  }

  render(): ReactNode {
    return (
      <>
        <span ref={this.anchor} hidden />
        {this.props.children}
      </>
    )
  }
}
