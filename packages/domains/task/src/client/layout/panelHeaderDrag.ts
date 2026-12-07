/**
 * A panel moves by dragging its header (the decided design: the whole header is the
 * handle, no grip). Each panel kind marks its header row with `data-panel-header`;
 * a press there starts a drag unless it lands on a control inside the header
 * (a button, a tab, a field), which keeps its own click.
 */
export const PANEL_HEADER_ATTR = 'data-panel-header'

const CONTROL_SELECTOR = [
  'button',
  'a[href]',
  'input',
  'textarea',
  'select',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="combobox"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[data-no-panel-drag]'
].join(',')

/**
 * Whether a press on `target` inside `frame` grabs the panel: it is in a header of
 * this frame — not of a panel inside it (a Portal holds a task page of panels, each
 * with its own header) — and not on a control of that header.
 */
export function isPanelHeaderGrab(target: EventTarget | null, frame: Element): boolean {
  if (!(target instanceof Element)) return false
  const header = target.closest(`[${PANEL_HEADER_ATTR}]`)
  if (!header || !frame.contains(header)) return false
  // The header of a panel inside this one.
  const owner = header.closest('[data-panel-id]')
  if (owner && owner !== frame && frame.contains(owner)) return false
  const control = target.closest(CONTROL_SELECTOR)
  return !control || !header.contains(control)
}
